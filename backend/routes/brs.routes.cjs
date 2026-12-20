// backend/routes/brs.routes.cjs
'use strict';

const express = require('express');
const router = express.Router();
const sharedBrsService = require('../services/brs.service.cjs');
const sharedMarketService = require('../services/sharedMarket.service.cjs');
const authMiddleware = require('../middlewares/auth.middleware.cjs');

function userAuth(req, res, next) {
  return typeof authMiddleware === 'function'
    ? authMiddleware(req, res, next)
    : next();
}

function getFirstValue(record, keys) {
  for (const key of keys) {
    const value = record && record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function parseFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[,٬\s]/g, '')
    .trim();
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function getOptionKind(record) {
  const raw = getFirstValue(record, ['type', 'Type', 'optionType', 'OptionType', 'callPut', 'CallPut', 'نوع']);
  if (raw == null) return null;
  const value = String(raw).trim().toLowerCase();
  if (value === 'call' || value === 'c' || value.includes('اختیار خرید') || value === 'خرید') return 'call';
  if (value === 'put' || value === 'p' || value.includes('اختیار فروش') || value === 'فروش') return 'put';
  return null;
}

function getBestOrderLevel(record, pricePrefix, quantityPrefix, countPrefix) {
  // BRS exposes five levels. Use the first level with a positive price,
  // keeping its own quantity/count aligned with that price.
  for (let level = 1; level <= 5; level += 1) {
    const price = parseFiniteNumber(record && record[pricePrefix + level]);
    if (price !== null && price > 0) {
      return {
        price,
        quantity: parseFiniteNumber(record && record[quantityPrefix + level]),
        count: parseFiniteNumber(record && record[countPrefix + level]),
        level
      };
    }
  }
  return { price: null, quantity: null, count: null, level: null };
}

function enrichOptionContracts(contracts, symbols) {
  const spotBySymbol = new Map();
  for (const symbol of symbols) {
    const name = String(symbol && symbol.symbol || '').trim().toLocaleLowerCase();
    const price = parseFiniteNumber(symbol && symbol.lastPrice);
    if (name && price !== null && price > 0) spotBySymbol.set(name, price);
  }

  return contracts.map((contract) => {
    const baseRaw = getFirstValue(contract, ['base_l18', 'baseL18', 'baseSymbol', 'BaseSymbol', 'underlyingSymbol', 'UnderlyingSymbol', 'symbolBase', 'نماد پایه']);
    const baseSymbol = baseRaw == null ? '' : String(baseRaw).trim();
    const underlyingLastPrice = spotBySymbol.get(baseSymbol.toLocaleLowerCase()) ?? null;
    const strike = parseFiniteNumber(getFirstValue(contract, ['price_strike', 'priceStrike', 'strikePrice', 'StrikePrice', 'strike', 'Strike', 'قیمت اعمال']));
    const contractSize = parseFiniteNumber(getFirstValue(contract, ['size_contract', 'sizeContract', 'contractSize', 'contract_size']));
    const kind = getOptionKind(contract);
    const optionLastPrice = parseFiniteNumber(getFirstValue(contract, ['pl', 'lastPrice', 'LastPrice', 'pClosing', 'PClosing', 'last', 'Last']));
    const rawBestAskPrice = parseFiniteNumber(getFirstValue(contract, ['bestAskPrice', 'po1', 'pMeOf', 'bestAsk', 'askPrice', 'sellPrice', 'priceSell', 'قیمت فروش']));
    const rawBestBidPrice = parseFiniteNumber(getFirstValue(contract, ['bestBidPrice', 'pd1', 'pMeDem', 'bestBid', 'bidPrice', 'buyPrice', 'priceBuy', 'قیمت خرید']));
    const askLevel = getBestOrderLevel(contract, 'po', 'qo', 'zo');
    const bidLevel = getBestOrderLevel(contract, 'pd', 'qd', 'zd');
    const bestAskPrice = rawBestAskPrice !== null && rawBestAskPrice > 0 ? rawBestAskPrice : askLevel.price;
    const bestBidPrice = rawBestBidPrice !== null && rawBestBidPrice > 0 ? rawBestBidPrice : bidLevel.price;
    const tradedVolume = parseFiniteNumber(getFirstValue(contract, ['tvol', 'volume', 'Volume', 'qTotTran5J', 'QTotTran5J']));
    const openInterest = parseFiniteNumber(getFirstValue(contract, ['interest_open', 'interestOpen', 'openInterest', 'OpenInterest', 'open_interest', 'OI']));
    const breakEvenPriceLastTrade = strike !== null && optionLastPrice !== null && kind ? (kind === 'call' ? strike + optionLastPrice : strike - optionLastPrice) : null;
    // Actionable break-even uses the executable ask, never the stale/last-traded premium.
    const breakEvenPrice = strike !== null && bestAskPrice !== null && kind ? (kind === 'call' ? strike + bestAskPrice : strike - bestAskPrice) : null;
    const intrinsicValue = underlyingLastPrice !== null && strike !== null && kind
      ? Math.max(0, kind === 'call' ? underlyingLastPrice - strike : strike - underlyingLastPrice)
      : null;

    return Object.assign({}, contract, {
      underlyingLastPrice,
      optionKind: kind,
      strikePrice: strike,
      contractSize: contractSize !== null && contractSize > 0 ? contractSize : null,
      optionLastPrice,
      bestAskPrice: bestAskPrice !== null && bestAskPrice > 0 ? bestAskPrice : null,
      bestBidPrice: bestBidPrice !== null && bestBidPrice > 0 ? bestBidPrice : null,
      bestAskQuantity: rawBestAskPrice !== null && rawBestAskPrice > 0
        ? parseFiniteNumber(getFirstValue(contract, ['qo1', 'bestAskQuantity', 'bestAskVolume', 'askQuantity']))
        : askLevel.quantity,
      bestAskLevel: rawBestAskPrice !== null && rawBestAskPrice > 0 ? 1 : askLevel.level,
      bestBidQuantity: rawBestBidPrice !== null && rawBestBidPrice > 0
        ? parseFiniteNumber(getFirstValue(contract, ['qd1', 'bestBidQuantity', 'bestBidVolume', 'bidQuantity']))
        : bidLevel.quantity,
      bestBidLevel: rawBestBidPrice !== null && rawBestBidPrice > 0 ? 1 : bidLevel.level,
      tradedVolume,
      openInterest,
      breakEvenPrice,
      breakEvenPriceSource: breakEvenPrice === null ? 'unavailable' : 'best-ask',
      breakEvenPriceLastTrade,
      intrinsicValue,
      intrinsicValueStatus: intrinsicValue === null ? 'insufficient-data' : 'calculated'
    });
  });
}

router.get('/options', userAuth, async function getOptionContracts(_req, res) {
  try {
    const snapshot = await require('../services/optionsMarketSnapshot.service.cjs').getCurrentOptionsMarket();
    if (!snapshot) {
      return res.status(503).json({
        success: false,
        code: 'OPTIONS_SNAPSHOT_NOT_READY',
        message: 'هنوز اولین نسخه معتبر بازار آپشن در دیتابیس آماده نشده است.'
      });
    }
    return res.json({
      success: true,
      data: snapshot.contracts,
      total: snapshot.contractCount,
      source: snapshot.source,
      cached: true,
      fetchedAt: snapshot.fetchedAt,
      analyzedAt: snapshot.analyzedAt,
      updatedAt: snapshot.updatedAt,
      analysis: snapshot.analysis
    });
  } catch (error) {
    console.error('[BRS] GET /options database snapshot error:', error.message);
    return res.status(500).json({
      success: false,
      code: 'OPTIONS_SNAPSHOT_READ_FAILED',
      message: 'خواندن اطلاعات ذخیره‌شده بازار آپشن ناموفق بود.'
    });
  }
});

router.get('/status', userAuth, async function (req, res) {
  try {
    const available = !!process.env.BRS_API_KEY;
    return res.json({ success: true, data: { service: 'BRS', available, status: available ? 'configured' : 'disconnected', hasApiKey: available, timestamp: new Date().toISOString() } });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'خطا در بررسی وضعیت سرویس BRS', error: error.message });
  }
});

router.get('/symbol/:symbol', userAuth, async function (req, res) {
  try {
    const symbol = String(req.params.symbol || '').trim();
    if (!symbol) return res.status(400).json({ success: false, message: 'نام نماد الزامی است.' });
    const result = await sharedBrsService.getSymbolData(symbol);
    const data = result && Object.prototype.hasOwnProperty.call(result, 'data') ? result.data : result;
    return res.json({ success: true, data: data || { symbol, available: false }, source: 'brs-service', cached: !!(result && result._cached) });
  } catch (error) {
    console.error('[BRS] GET /symbol/:symbol error:', error.message);
    return res.status(502).json({ success: false, message: `خطا در دریافت اطلاعات نماد «${req.params.symbol || ''}».` });
  }
});

router.get('/symbol/:symbol/history', userAuth, async function (req, res) {
  try {
    const symbol = String(req.params.symbol || '').trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 10), 5000);
    if (!symbol) return res.status(400).json({ success: false, message: 'نام نماد الزامی است.' });
    // Daily history is centrally maintained in MarketDaily by the history/cache jobs.
    // Tab entry is read-only and must not trigger an individual BRS history request.
    const data = await sharedMarketService.getSymbolHistory(symbol, limit);
    return res.json({
      success: true,
      data,
      total: data.length,
      meta: { source: 'MarketDaily', stored: true },
      cached: true,
      source: 'MarketDaily'
    });
  } catch (error) {
    console.error('[BRS] GET /symbol/:symbol/history error:', error.message);
    return res.status(502).json({ success: false, message: `خطا در دریافت تاریخچه نماد «${req.params.symbol || ''}».` });
  }
});

router.get('/symbol/:symbol/candles', userAuth, async function (req, res) {
  try {
    const symbol = String(req.params.symbol || '').trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 10), 5000);
    if (!symbol) return res.status(400).json({ success: false, message: 'نام نماد الزامی است.' });
    // Adjusted candles are served only from the dedicated adjusted-history table.
    // No raw-history fallback and no per-symbol BRS request are allowed here.
    const data = await sharedMarketService.getAdjustedSymbolHistory(symbol, limit);
    return res.json({
      success: true,
      data,
      meta: { source: 'MarketDailyAdjusted', stored: true },
      cached: true,
      source: 'MarketDailyAdjusted'
    });
  } catch (error) {
    console.error('[BRS] GET /symbol/:symbol/candles error:', error.message);
    return res.status(502).json({ success: false, message: `خطا در دریافت کندل نماد «${req.params.symbol || ''}».` });
  }
});

router.enrichOptionContracts = enrichOptionContracts;
module.exports = router;
