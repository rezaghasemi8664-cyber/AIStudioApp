'use strict';

const cron = require('node-cron');
const prisma = require('../config/prisma.cjs');
const brsService = require('../services/brs.service.cjs');
const marketSnapshotService = require('../services/marketSnapshot.service.cjs');
const { mapBRSAllSymbol } = require('../services/marketSnapshot.mapper.cjs');
const { calculateScalpingPriceLevels, selectCandidatesWithValidLevels } = require('../services/scalping-price-levels.service.cjs');
const { ensureMarketDailyHistory, isValidDailyCandle } = require('../services/market-daily-history.service.cjs');
const { getHistoricalScalpingProbabilities } = require('../services/scalping-historical-probability.service.cjs');
const scalpingWorkerStatus = require('../services/scalping-worker-status.service.cjs');
const centralCache = require('../services/centralMarketCache.service.cjs');
const scalpingSnapshotHistory = require('../services/scalping-snapshot-history.service.cjs');
const { updateSwingScalpingOpportunities } = require('../services/scalping-swing-engine-worker.service.cjs');
const { updateIntradayScalpingOpportunities } = require('../services/scalping-intraday-engine-worker.service.cjs');
const { loadMarketIndexSnapshots } = require('../services/scalping-relative-strength.service.cjs');
const { runExclusive } = require('../services/market-engine-scheduler-lock.service.cjs');

const {
  tehranDateKey,
  isTradingCalendarDay,
  isMarketSessionOpenNow,
  isAllSymbolsRefreshWindowNow
} = require('../services/market-session-clock.service.cjs');

function sqlDate(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function num(v, fallback = null) {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : fallback;
}
function int(v, fallback = null) {
  const n = num(v, fallback);
  return n === null ? fallback : Math.trunc(n);
}
function unwrap(response) {
  if (!response) return null;
  if (Array.isArray(response)) return response;
  if (response.data !== undefined) return unwrap(response.data);
  if (response.result !== undefined) return unwrap(response.result);
  return response;
}
function isMarketAnalyticsEligible(item) {
  if (!item || !item.symbol) return false;
  const last = num(item.lastPrice);
  const close = num(item.closePrice);
  const yesterday = num(item.yesterday);
  const open = num(item.open);
  const high = num(item.high);
  const low = num(item.low);
  const volume = Math.max(0, num(item.volume, 0));
  const value = Math.max(0, num(item.value, 0));
  const realBuy = Math.max(0, num(item.realBuyVolume, 0));
  const realSell = Math.max(0, num(item.realSellVolume, 0));
  if (!(last > 0) || !(close > 0) || !(yesterday > 0) || !(volume > 0) || !(value > 0)) return false;
  if (open !== null && open <= 0) return false;
  if (high !== null && low !== null && (high < low || last < low || last > high || close < low || close > high)) return false;

  const pct = ((last - yesterday) / yesterday) * 100;
  const legalBuy = item.legalBuyVolume == null ? null : num(item.legalBuyVolume);
  const legalSell = item.legalSellVolume == null ? null : num(item.legalSellVolume);
  const placeholderPrice =
    last === 1 && close === 1 && pct <= -99.99 &&
    value === volume && realBuy === 0 && realSell === 0 &&
    legalBuy !== null && legalSell !== null &&
    legalBuy === volume && legalSell === volume;

  return !placeholderPrice;
}

function scoreSymbol(item) {
  const last = num(item.lastPrice, 0);
  const close = num(item.closePrice, last);
  const yesterday = num(item.yesterday, close);
  const open = num(item.open, last);
  const high = num(item.high, Math.max(last, open));
  const low = num(item.low, Math.min(last, open));
  const pct = yesterday > 0 ? ((last - yesterday) / yesterday) * 100 : num(item.changePercent, 0);
  const volume = Math.max(0, num(item.volume, 0));
  const value = Math.max(0, num(item.value, 0));
  const trades = Math.max(0, num(item.tradeCount, 0));
  const realBuy = Math.max(0, num(item.realBuyVolume, 0));
  const realSell = Math.max(0, num(item.realSellVolume, 0));
  const realTotal = realBuy + realSell;
  const realNetRatio = realTotal > 0 ? (realBuy - realSell) / realTotal : 0;
  const realParticipation = volume > 0 ? realTotal / volume : 0;
  const range = Math.max(0, high - low);
  const rangePct = yesterday > 0 ? (range / yesterday) * 100 : 0;
  const position = range > 0 ? Math.max(0, Math.min(1, (last - low) / range)) : 0.5;
  const dataQuality =
    last > 0 && close > 0 && yesterday > 0 && open > 0 && high >= low &&
    last >= low && last <= high && close >= low && close <= high;

  // All components are derived from the current BRS market snapshot.
  // No synthetic/history-free prices are introduced.
  const liquidity = Math.min(20, Math.max(0, (Math.log10(Math.max(value, 1)) - 7) * 5));
  const activity = Math.min(15, Math.max(0, Math.log10(trades + 1) * 3));
  const momentum = Math.min(30, Math.max(0, Math.abs(pct) * 5));
  const flow = Math.min(20, Math.max(0, Math.abs(realNetRatio) * 20));
  const rangePosition = Math.min(15, Math.abs(position - 0.5) * 30);

  const directionalAgreement =
    ((pct > 0 && realNetRatio > 0 && position >= 0.55) ||
     (pct < 0 && realNetRatio < 0 && position <= 0.45)) ? 10 : 0;

  const score = Math.round(Math.max(0, Math.min(100,
    liquidity + activity + momentum + flow + rangePosition + directionalAgreement
  )));

  // BUY can be a momentum continuation OR a confirmed intraday recovery
  // after a negative daily move. A red daily percentage alone is never enough:
  // reversal candidates must recover into the upper 40% of the real session
  // range and show positive real-money flow with meaningful participation.
  const bullishContinuation =
    pct >= SCALPING_MIN_CHANGE_PCT &&
    position >= SCALPING_MIN_POSITION &&
    last >= open &&
    last >= close;
  const bullishPullbackReversal =
    pct <= -SCALPING_MIN_CHANGE_PCT &&
    position >= 0.60 &&
    last > low &&
    last >= close;
  const bullish =
    dataQuality &&
    realNetRatio >= SCALPING_MIN_REAL_FLOW_RATIO &&
    realParticipation >= SCALPING_MIN_REAL_PARTICIPATION &&
    (bullishContinuation || bullishPullbackReversal);
  const bearish =
    dataQuality &&
    pct <= -SCALPING_MIN_CHANGE_PCT &&
    realNetRatio <= -SCALPING_MIN_REAL_FLOW_RATIO &&
    realParticipation >= SCALPING_MIN_REAL_PARTICIPATION &&
    position <= SCALPING_MAX_POSITION &&
    last <= open &&
    last <= close;

  const signal = bullish ? 'BUY' : bearish ? 'SELL' : 'WATCH';
  const direction = bullish ? 1 : bearish ? -1 : 0;
  const directionalPosition = direction > 0 ? position : direction < 0 ? 1 - position : 0;
  const directionalMomentum = direction !== 0 && pct * direction > 0 ? Math.abs(pct) : 0;
  const directionalFlow = direction !== 0 && realNetRatio * direction > 0 ? Math.abs(realNetRatio) : 0;
  // Confidence measures directional evidence quality, independently of the composite analysis score.
  const confidence = Math.round(Math.max(0, Math.min(100,
    (dataQuality ? 15 : 0) +
    Math.min(directionalMomentum / (SCALPING_MIN_CHANGE_PCT * 2), 1) * 20 +
    Math.min(directionalFlow / 0.5, 1) * 25 +
    Math.min(realParticipation / 0.5, 1) * 15 +
    Math.max(0, Math.min(1, (directionalPosition - 0.5) / 0.5)) * 15 +
    ((direction > 0 && last >= open && last >= close) ||
     (direction < 0 && last <= open && last <= close) ? 10 : 0)
  )));

  return {
    score,
    confidence,
    signal,
    pct,
    last,
    close,
    open,
    high,
    low,
    position,
    realNetRatio,
    value,
    volume,
    trades,
    realParticipation,
    rangePct,
    dataQuality
  };
}

async function updateSymbolsAndMovers(io = null, allowClosedBootstrap = false, allowAfterHoursRefresh = false) {
  const response = await brsService.getAllSymbols({ forceFresh: true });
  const rows = unwrap(response);
  if (!Array.isArray(rows) || !rows.length) throw new Error('BRS AllSymbols returned no symbols');

  const symbols = rows.map(mapBRSAllSymbol).filter(item => item.symbol);


  // A fetch that began before the 12:30 Tehran close must not publish after
  // the session ends. Empty-database bootstrap remains allowed as a recovery path.
  if (!allowClosedBootstrap && !(allowAfterHoursRefresh ? isAllSymbolsRefreshWindowNow() : isMarketSessionOpenNow())) return symbols;

  // Build a variable-size, versioned full snapshot. The previous active
  // snapshot remains untouched until the new snapshot is stored, verified,
  // derived, and atomically activated.
  const published = await marketSnapshotService.publishMarketSnapshot(symbols);
  console.log('[MARKET SNAPSHOT] activated', JSON.stringify({ snapshotId: published.snapshotId, symbolCount: published.symbolCount }));
  if (isMarketSessionOpenNow()) {
    try {
      const historyResult = await scalpingSnapshotHistory.recordMarketSnapshot(symbols, Date.now(), new Date(), prisma);
      console.log('[SCALPING SNAPSHOT HISTORY] recorded', JSON.stringify(historyResult));
    } catch (error) {
      // Fail closed: do not create in-memory-only confirmations when SQL persistence fails.
      console.error('[SCALPING SNAPSHOT HISTORY] persistence failed; snapshots were not accepted:', error?.message || error);
    }
  }
  if (io) io.emit('market-snapshot:updated', { snapshotId: published.snapshotId, symbolCount: published.symbolCount, updatedAt: new Date().toISOString() });
  return symbols;

  for (const item of symbols) {
    const { open, high, low, yesterday, ...dbItem } = item;
    await prisma.marketSymbolCurrent.upsert({
      where: { symbol: item.symbol },
      create: { ...dbItem, source: 'brs-central-worker', isStale: false, dataJson: JSON.stringify(item) },
      update: { ...dbItem, updatedAt: new Date(), source: 'brs-central-worker', isStale: false, dataJson: JSON.stringify(item) }
    });
  }

  // Keep raw rows in MarketSymbolCurrent, but exclude structurally malformed
  // price records from movers and other derived market analytics.
  const analyticsSymbols = symbols.filter(isMarketAnalyticsEligible);
  const gainers = analyticsSymbols.filter(x => num(x.changePercent, 0) > 0).sort((a, b) => num(b.changePercent, 0) - num(a.changePercent, 0)).slice(0, 10);
  const losers = analyticsSymbols.filter(x => num(x.changePercent, 0) < 0).sort((a, b) => num(a.changePercent, 0) - num(b.changePercent, 0)).slice(0, 10);
  const volumes = analyticsSymbols.slice().sort((a, b) => num(b.volume, 0) - num(a.volume, 0)).slice(0, 10);

  for (const [category, rowsForCategory] of [['GAINERS', gainers], ['LOSERS', losers], ['VOLUME', volumes]]) {
    await prisma.marketMoverCurrent.deleteMany({ where: { category } });
    for (let i = 0; i < rowsForCategory.length; i += 1) {
      const row = rowsForCategory[i];
      await prisma.marketMoverCurrent.create({
        data: {
          category,
          symbol: row.symbol,
          price: row.lastPrice,
          changePercent: row.changePercent,
          volume: row.volume,
          value: row.value,
          rank: i + 1,
          updatedAt: new Date()
        }
      });
    }
  }

  console.log('[MARKET ANALYTICS FILTER]', JSON.stringify({
    rawSymbols: symbols.length,
    eligibleSymbols: analyticsSymbols.length,
    excludedSymbols: symbols.length - analyticsSymbols.length
  }));

  return symbols;
}

async function updateMarketDaily(symbols) {
  const marketDate = sqlDate(tehranDateKey());
  let written = 0;
  for (const item of symbols) {
    const open = num(item.open);
    const high = num(item.high);
    const low = num(item.low);
    const close = num(item.closePrice ?? item.lastPrice);
    // Do not let a malformed live snapshot overwrite a valid daily candle.
    if (!isValidDailyCandle({ open, high, low, close })) continue;
    await prisma.marketDaily.upsert({
      where: { symbol_date: { symbol: item.symbol, date: marketDate } },
      create: {
        symbol: item.symbol,
        date: marketDate,
        open,
        high,
        low,
        close,
        volume: BigInt(Math.max(0, int(item.volume, 0))),
        value: BigInt(Math.max(0, Math.trunc(num(item.value, 0)))),
        trades: Math.max(0, int(item.tradeCount, 0))
      },
      update: {
        open,
        high,
        low,
        close,
        volume: BigInt(Math.max(0, int(item.volume, 0))),
        value: BigInt(Math.max(0, Math.trunc(num(item.value, 0)))),
        trades: Math.max(0, int(item.tradeCount, 0))
      }
    });
    written += 1;
  }
  return written;
}

async function updateIndustries(symbols) {
  const groups = new Map();
  const analyticsSymbols = symbols.filter(isMarketAnalyticsEligible);
  for (const item of analyticsSymbols) {
    const name = String(item.sector || '').trim();
    if (!name) continue;
    const current = groups.get(name) || { industryName: name, symbolCount: 0, value: 0, changeSum: 0, changeCount: 0 };
    current.symbolCount += 1;
    current.value += num(item.value, 0);
    const change = num(item.changePercent);
    if (change !== null) { current.changeSum += change; current.changeCount += 1; }
    groups.set(name, current);
  }
  const rows = Array.from(groups.values()).map(x => ({
    industryName: x.industryName,
    symbolCount: x.symbolCount,
    value: x.value,
    changePercent: x.changeCount ? x.changeSum / x.changeCount : 0
  })).sort((a, b) => b.value - a.value);
  await prisma.marketIndustryCurrent.deleteMany({});
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    await prisma.marketIndustryCurrent.create({
      data: {
        industryName: row.industryName,
        symbolCount: row.symbolCount,
        value: row.value,
        changePercent: row.changePercent,
        rank: i + 1,
        updatedAt: new Date(),
        source: 'brs-central-worker',
        isStale: false
      }
    });
  }
  return rows.length;
}

async function getScalpingPriceLevels(symbol, signal, currentPrice, marketDate, marketData, onReject) {
  // Prefer the shared DB. If its history is too short, backfill validated
  // historical candles through the central BRS queue before calculating levels.
  const rows = await ensureMarketDailyHistory({
    prisma,
    brsService,
    symbol,
    marketDate
  });
  const candles = rows.reverse();
  return calculateScalpingPriceLevels(candles, signal, currentPrice, {
    allowedMin: marketData && marketData.allowedMin,
    allowedMax: marketData && marketData.allowedMax,
    orderBook: marketData && marketData.orderBook
  }, onReject);
}

async function updateScalpingOpportunities(symbols, marketIsOpen = true) {
  const marketDate = sqlDate(tehranDateKey());

  // A heartbeat records calculation execution, not signal availability.
  // This lets the status endpoint distinguish a healthy zero-signal run.
  if (!marketIsOpen || !isMarketSessionOpenNow()) {
    scalpingWorkerStatus.markSkipped('market-closed');
    return 0;
  }
  scalpingWorkerStatus.markStarted();

  const eligibleSymbols = symbols.filter(isMarketAnalyticsEligible);
  const scoredSymbols = eligibleSymbols.map(item => ({ item, scored: scoreSymbol(item) }));
  const validPrice = scoredSymbols.filter(({ scored }) => scored.last > 0);
  const liquid = validPrice.filter(({ scored }) => scored.value >= SCALPING_MIN_VALUE);
  const moving = liquid.filter(({ scored }) =>
    scored.dataQuality &&
    Math.abs(scored.pct) >= SCALPING_MIN_CHANGE_PCT &&
    scored.trades >= SCALPING_MIN_TRADES &&
    Math.abs(scored.realNetRatio) >= SCALPING_MIN_REAL_FLOW_RATIO &&
    scored.realParticipation >= SCALPING_MIN_REAL_PARTICIPATION &&
    scored.rangePct >= SCALPING_MIN_RANGE_PCT
  );
  const threshold = moving.filter(({ scored }) => scored.score >= SCALPING_THRESHOLD);
  const directional = threshold.filter(({ scored }) =>
    (scored.signal === 'BUY' &&
      scored.realNetRatio >= SCALPING_MIN_REAL_FLOW_RATIO &&
      scored.realParticipation >= SCALPING_MIN_REAL_PARTICIPATION &&
      (scored.pct > 0
        ? scored.position >= SCALPING_MIN_POSITION
        : scored.position >= 0.60)) ||
    (scored.signal === 'SELL' &&
      scored.realNetRatio <= -SCALPING_MIN_REAL_FLOW_RATIO &&
      scored.position <= SCALPING_MAX_POSITION)
  );

  const rankedCandidates = directional
    .sort((a, b) => b.scored.score - a.scored.score);
  // Evaluate the full ranked list until the display limit is filled. The
  // highest-scoring symbols often sit at daily price limits and cannot be
  // entered safely; truncating this list early starves the UI of valid setups.
  const candidatesToEvaluate = rankedCandidates;

  // Keep safety checks intact, but count exactly why each ranked candidate is rejected.
  const technicalLevelRejections = {};
  const selection = await selectCandidatesWithValidLevels(
    candidatesToEvaluate,
    SCALPING_LIMIT,
    async (candidate) => {
      return getScalpingPriceLevels(
        candidate.item.symbol,
        candidate.scored.signal,
        candidate.scored.last,
        marketDate,
        candidate.item,
        (reason, details) => {
          const entry = technicalLevelRejections[reason] || { count: 0, samples: [] };
          entry.count += 1;
          if (entry.samples.length < 3) entry.samples.push({
            symbol: candidate.item.symbol,
            signal: candidate.scored.signal,
            ...details
          });
          technicalLevelRejections[reason] = entry;
        }
      ).catch((error) => {
        const entry = technicalLevelRejections.technical_history_or_calculation_error || { count: 0, samples: [] };
        entry.count += 1;
        if (entry.samples.length < 3) entry.samples.push({
          symbol: candidate.item.symbol,
          signal: candidate.scored.signal,
          message: error.message
        });
        technicalLevelRejections.technical_history_or_calculation_error = entry;
        console.warn('[SCALPING] Technical levels unavailable for ' + candidate.item.symbol + ': ' + error.message);
        return null;
      });
    }
  );
  const candidates = selection.candidates;
  const symbolsWithValidPriceBands = symbols.filter(item =>
    Number.isFinite(Number(item.allowedMin)) &&
    Number(item.allowedMin) > 0 &&
    Number.isFinite(Number(item.allowedMax)) &&
    Number(item.allowedMax) > Number(item.allowedMin)
  ).length;
  const symbolsWithOrderBook = symbols.filter(item =>
    item.orderBook && (Array.isArray(item.orderBook.buy) || Array.isArray(item.orderBook.sell))
  ).length;

  const diagnosticTop = scoredSymbols
    .filter(({ scored }) => scored.last > 0 && scored.value >= SCALPING_MIN_VALUE)
    .sort((a, b) => b.scored.score - a.scored.score)
    .slice(0, 10)
    .map(({ item, scored }) => ({
      symbol: item.symbol,
      score: scored.score,
      signal: scored.signal,
      pct: Number(scored.pct.toFixed(2)),
      value: Math.trunc(scored.value),
      position: Number(scored.position.toFixed(2)),
      realNetRatio: Number(scored.realNetRatio.toFixed(3)),
      realParticipation: Number(scored.realParticipation.toFixed(3)),
      rangePct: Number(scored.rangePct.toFixed(2))
    }));

  console.log('[SCALPING DIAGNOSTIC]', JSON.stringify({
    total: symbols.length,
    eligible: eligibleSymbols.length,
    excluded: symbols.length - eligibleSymbols.length,
    validPrice: validPrice.length,
    liquid: liquid.length,
    moving: moving.length,
    threshold: threshold.length,
    directional: directional.length,
    rankedCandidates: rankedCandidates.length,
    candidatesEvaluated: selection.evaluatedCount,
    candidatesWithTechnicalLevels: candidates.length,
    symbolsWithValidPriceBands,
    symbolsMissingOrInvalidPriceBands: symbols.length - symbolsWithValidPriceBands,
    symbolsWithOrderBook,
    technicalLevelRejections,
    thresholdValue: SCALPING_THRESHOLD,
    minChangePct: SCALPING_MIN_CHANGE_PCT,
    minValue: SCALPING_MIN_VALUE,
    minTrades: SCALPING_MIN_TRADES,
    minRealFlowRatio: SCALPING_MIN_REAL_FLOW_RATIO,
    minPosition: SCALPING_MIN_POSITION,
    maxPosition: SCALPING_MAX_POSITION,
    minRangePct: SCALPING_MIN_RANGE_PCT,
    minRealParticipation: SCALPING_MIN_REAL_PARTICIPATION,
    top: diagnosticTop
  }));

  await prisma.marketScalpingOpportunity.updateMany({
    where: { marketDate, status: 'ACTIVE', strategyName: { not: { startsWith: 'scalping:' } } },
    data: { status: 'EXPIRED' }
  });

  for (const { item, scored, levels } of candidates) {
    const entry = levels.entryPrice;
    const strategyName = levels.method === 'support-rebound-atr-v1'
      ? 'technical-support-rebound-atr-v1'
      : levels.method === 'support-pullback-atr-v2'
        ? 'technical-support-pullback-atr-v2'
        : levels.method === 'swing-resistance-atr-v2'
          ? 'technical-breakout-atr-v2'
          : levels.method === 'at-market-continuation-atr-v2'
            ? 'technical-market-entry-atr-v2'
            : levels.method === 'resistance-rejection-exit-atr-v1'
              ? 'technical-resistance-rejection-exit-atr-v1'
              : levels.method === 'sell-exit-reference-atr-v2'
                ? 'technical-sell-exit-reference-atr-v2'
                : 'technical-breakout-atr-v1';
    const stopLoss = levels.stopLossPrice;
    const takeProfit = levels.targetPrice;
    const recommendationText = levels.entryType === 'PENDING_PULLBACK'
      ? 'سناریوی خرید در اصلاح تا محدوده حمایت؛ سفارش فقط در قیمت ورود پیشنهادی و پس از حفظ ساختار حمایت بررسی شود، نه در قیمت فعلی.'
      : levels.entryType === 'BREAKOUT_TRIGGER'
        ? 'ورود خرید فقط پس از شکست و تثبیت بالای مقاومت و فعال‌شدن قیمت ماشه؛ تعقیب قیمت پیش از شکست توصیه نمی‌شود.'
        : levels.entryType === 'MARKET_ENTRY'
          ? 'ورود نزدیک قیمت فعلی بر پایه کندل صعودی و نسبت سود به زیان معتبر؛ رعایت حد ضرر الزامی است.'
          : levels.method === 'support-rebound-atr-v1'
            ? 'بازگشت قیمت از محدوده حمایت با کندل صعودی؛ ورود نزدیک قیمت فعلی و فقط با رعایت حد ضرر.'
            : levels.method === 'resistance-rejection-exit-atr-v1'
              ? 'رد قیمت از مقاومت با کندل نزولی؛ مرجع بررسی کاهش ریسک یا خروج از سهم موجود، نه فروش استقراضی.'
              : levels.method === 'sell-exit-reference-atr-v2'
                ? 'مرجع خروج یا کاهش ریسک برای دارنده سهم؛ این سیگنال فروش استقراضی نیست.'
                : scored.signal === 'BUY'
                  ? 'مومنتوم و جریان خرید حقیقی هم‌جهت هستند؛ ورود فقط طبق سطح تکنیکال و نوع ورود مشخص‌شده بررسی شود.'
                  : 'مومنتوم و جریان فروش حقیقی هم‌جهت هستند؛ سناریوی تکنیکال برای بررسی خروج از سهم موجود است.';

    let historicalProbabilities = {
      status: 'INSUFFICIENT_DATA',
      minimumSamples: 30,
      samples: 0,
      entryHitProbability: null,
      reversalAfterEntryProbability: null,
      targetBeforeStopProbability: null,
      method: 'walk-forward-ohlc-atr-v1'
    };
    try {
      historicalProbabilities = await getHistoricalScalpingProbabilities(
        prisma, item.symbol, marketDate, levels, scored.last
      );
    } catch (error) {
      console.warn('[SCALPING] Historical probability unavailable for ' + item.symbol + ': ' + error.message);
    }

    const meta = {
      pct: scored.pct,
      position: scored.position,
      realNetRatio: scored.realNetRatio,
      liquidity: scored.value,
      volume: scored.volume,
      trades: scored.trades,
      source: 'brs-central-worker',
      technicalLevels: levels,
      historicalProbabilities
    };

    await prisma.marketScalpingOpportunity.upsert({
      where: {
        symbol_marketDate_strategyName: {
          symbol: item.symbol,
          marketDate,
          strategyName
        }
      },
      create: {
        symbol: item.symbol,
        score: scored.score,
        signal: scored.signal,
        entryPrice: entry,
        stopLoss,
        takeProfit,
        currentPrice: scored.last,
        confidence: scored.confidence,
        strategyName,
        recommendationText,
        marketDate,
        status: 'ACTIVE',
        meta: JSON.stringify(meta),
        source: 'brs-central-worker'
      },
      update: {
        score: scored.score,
        signal: scored.signal,
        entryPrice: entry,
        stopLoss,
        takeProfit,
        currentPrice: scored.last,
        confidence: scored.confidence,
        status: 'ACTIVE',
        recommendationText,
        meta: JSON.stringify(meta),
        source: 'brs-central-worker',
        updatedAt: new Date()
      }
    });
  }

  scalpingWorkerStatus.markCompleted(candidates.length);
  return candidates.length;
}

async function runMarketHistoryBackfill() {
  if (!isTradingCalendarDay()) {
    return { status: 'skipped', reason: 'non-trading-weekday' };
  }

  const marketDateKey = tehranDateKey();
  const marketDate = sqlDate(marketDateKey);
  const marketCurrent = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketStatus: true, isStale: true }
  }).catch(() => null);

  // The canonical market status is also the holiday/session confirmation.
  // Weekday alone is insufficient because official exchange holidays vary.
  if (!marketCurrent || marketCurrent.marketStatus !== 'OPEN' || marketCurrent.isStale === true) {
    return { status: 'skipped', reason: 'no-confirmed-trading-session' };
  }

  const activeSnapshot = await marketSnapshotService.getActiveSnapshot();
  if (!activeSnapshot) {
    return { status: 'skipped', reason: 'active-market-snapshot-unavailable' };
  }

  const snapshotAt = activeSnapshot.activatedAt || activeSnapshot.createdAt;
  if (!snapshotAt || tehranDateKey(new Date(snapshotAt)) !== marketDateKey ||
      Date.now() - new Date(snapshotAt).getTime() > 3 * 60 * 60 * 1000) {
    return { status: 'skipped', reason: 'active-market-snapshot-not-current' };
  }

  let symbols;
  try {
    symbols = JSON.parse(activeSnapshot.symbolsJson);
  } catch {
    throw new Error('Active market snapshot contains invalid symbols JSON');
  }
  if (!Array.isArray(symbols) || !symbols.length) {
    throw new Error('Active market snapshot contains no symbols');
  }

  const usableSymbols = symbols.filter(item =>
    item && typeof item.symbol === 'string' && item.symbol.trim()
  );
  if (!usableSymbols.length) {
    throw new Error('Active market snapshot has no usable symbols');
  }

  // Fill historical gaps only where the shared MarketDaily history is below
  // the existing 50-candle minimum. Symbols with sufficient history do not
  // trigger another BRS history request.
  let checkedSymbols = 0;
  let historyErrors = 0;
  for (const item of usableSymbols) {
    let symbolHistoryError = false;
    try {
      await ensureMarketDailyHistory({
        prisma,
        brsService,
        symbol: item.symbol,
        marketDate,
        onHistoryError: () => { symbolHistoryError = true; }
      });
    } catch (error) {
      symbolHistoryError = true;
      console.warn('[MARKET HISTORY 19:00] Historical backfill failed for ' +
        item.symbol + ': ' + (error?.message || error));
    }
    if (symbolHistoryError) historyErrors += 1;
    checkedSymbols += 1;
  }

  // The verified 18:30 AllSymbols snapshot supplies today's OHLCV in one
  // shared read; this closes gaps that the live-session-only writer missed.
  const todayCandlesWritten = await updateMarketDaily(usableSymbols);

  const result = {
    status: 'success',
    marketDate: marketDateKey,
    symbols: usableSymbols.length,
    historySymbolsChecked: checkedSymbols,
    historyErrors,
    todayCandlesWritten
  };
  console.log('[MARKET HISTORY 19:00] completed', JSON.stringify(result));
  return result;
}

async function runJob(name, fn) {
  try { await fn(); console.log('[MARKET WORKER] ' + name + ' completed'); return true; }
  catch (error) {
    if (name.startsWith('scalping')) scalpingWorkerStatus.markFailed(error);
    console.error('[MARKET WORKER] ' + name + ' failed:', error.message);
    return false;
  }
}

async function runScheduledScalpingEngine(engine, io = null, now = new Date()) {
  if (!['INTRADAY', 'SWING'].includes(engine)) throw new TypeError('Unknown scalping engine');
  return runExclusive('scalping:' + engine, async () => {
    if (!isTradingCalendarDay(now) || !isMarketSessionOpenNow(now)) {
      return { status: 'skipped', reason: 'market-session-closed' };
    }

    const marketDate = sqlDate(tehranDateKey(now));
    const marketCurrent = await prisma.marketCurrent.findUnique({
      where: { marketDate },
      select: { marketStatus: true, isStale: true }
    }).catch(() => null);
    if (!marketCurrent || marketCurrent.marketStatus !== 'OPEN' || marketCurrent.isStale === true) {
      return { status: 'skipped', reason: 'no-confirmed-open-market-status' };
    }

    const activeSnapshot = await marketSnapshotService.getActiveSnapshot();
    if (!activeSnapshot) return { status: 'skipped', reason: 'active-snapshot-unavailable' };
    const snapshotAt = activeSnapshot.activatedAt || activeSnapshot.createdAt;
    if (!snapshotAt || tehranDateKey(new Date(snapshotAt)) !== tehranDateKey(now) ||
        Date.now() - new Date(snapshotAt).getTime() > 5 * 60 * 1000) {
      return { status: 'skipped', reason: 'active-snapshot-not-current' };
    }

    let symbols;
    try { symbols = JSON.parse(activeSnapshot.symbolsJson); }
    catch { throw new Error('Active market snapshot contains invalid symbols JSON'); }
    if (!Array.isArray(symbols) || !symbols.length) {
      return { status: 'skipped', reason: 'active-snapshot-empty' };
    }

    scalpingWorkerStatus.markStarted();
    const updated = engine === 'INTRADAY'
      ? await runJob('scalping-intraday-engine', async () => {
          const marketIndexSnapshots = await loadMarketIndexSnapshots(prisma, marketDate);
          return updateIntradayScalpingOpportunities({
            prisma, brsService, symbols, marketDate,
            snapshotHistory: scalpingSnapshotHistory, marketIndexSnapshots
          });
        })
      : await runJob('scalping-swing-engine', async () => {
          const marketIndexSnapshots = await loadMarketIndexSnapshots(prisma, marketDate);
          return updateSwingScalpingOpportunities({
            prisma, brsService, symbols, marketDate, marketIndexSnapshots
          });
        });
    if (updated) {
      scalpingWorkerStatus.markCompleted(0);
      centralCache.invalidatePrefix('market:scalping:');
      if (io) io.emit('scalping-opportunities:updated', {
        updatedAt: new Date().toISOString(), marketDate, engine
      });
    }
    return { status: updated ? 'success' : 'failed', engine, symbols: symbols.length };
  });
}

async function runMarketWorker(io = null) {
  const calendarOpen = isTradingCalendarDay();
  const todayMarketDate = sqlDate(tehranDateKey());

  // The canonical market index snapshot is written only by market.cron.cjs.
  // This worker must never call BRS for the index/status path.
  const marketCurrent = await prisma.marketCurrent.findUnique({
    where: { marketDate: todayMarketDate },
    select: { marketStatus: true, updatedAt: true, isStale: true }
  }).catch(() => null);

  const effectiveOpen =
    calendarOpen &&
    isMarketSessionOpenNow() &&
    marketCurrent?.marketStatus === 'OPEN' &&
    marketCurrent?.isStale !== true &&
    Date.now() - new Date(marketCurrent.updatedAt).getTime() <= 5 * 60 * 1000;
  // Refresh AllSymbols from 09:00 through the 18:30 Tehran cron tick on
  // trading days. Market-open analytics and scalping remain restricted to
  // the 09:00-12:30 session. If no snapshot exists, bootstrap from BRS even
  // outside this window as a recovery path.
  const activeSnapshot = await marketSnapshotService.getActiveSnapshot();
  // Bootstrap is not a holiday/recovery bypass: only a confirmed OPEN session
  // may trigger an AllSymbols fetch or create a new market snapshot.
  const needsBootstrap = !activeSnapshot && effectiveOpen;
  if (!effectiveOpen && !needsBootstrap) {
    // Continue refreshing the canonical AllSymbols snapshot after the trading
    // session, but do not run market-open analytics or create scalping signals.
    if (marketCurrent?.marketStatus === 'OPEN' && marketCurrent?.isStale !== true && isAllSymbolsRefreshWindowNow()) {
      const symbols = await updateSymbolsAndMovers(io, false, true);
      return { status: 'success', symbols: symbols.length, snapshotOnly: true };
    }
    return { status: 'skipped', reason: 'market-closed' };
  }
  if (needsBootstrap) {
    console.log('[MARKET WORKER] No active market snapshot; bootstrapping latest BRS data.');
  }

  // MarketCurrent is written only by market.cron.cjs after a successful BRS index snapshot.
  const symbols = await updateSymbolsAndMovers(io, needsBootstrap);
  // The market may close while the BRS request is in flight. In that case,
  // keep the previously published snapshot and scalping rows untouched.
  if (!needsBootstrap && !isMarketSessionOpenNow()) {
    return { status: 'skipped', reason: 'market-closed-during-fetch' };
  }
  await runJob('market-daily', () => updateMarketDaily(symbols));
  // Industries are already computed once from the same verified snapshot.
  // Scalping engines run on independent staggered schedules using the latest
  // verified shared snapshot. The market worker only refreshes shared market data.
  if (!effectiveOpen) scalpingWorkerStatus.markSkipped('market-closed');
  return { status: 'success', symbols: symbols.length, scalpingScheduledSeparately: true };
}

function startMarketWorker(io = null) {
  if (process.env.MARKET_WORKER_ENABLED === 'false') {
    console.log('[MARKET WORKER] Disabled by MARKET_WORKER_ENABLED=false');
    return;
  }
  const instance = process.env.NODE_APP_INSTANCE;
  if (instance !== undefined && instance !== '0') {
    console.log('[MARKET WORKER] Skipped on PM2 instance ' + String(instance));
    return;
  }

  // Restore fresh intraday confirmations before the first worker scan. The history
  // service remains fail-closed if SQL Server is unavailable and retries on writes.
  const startAnalyticsWorker = async () => {
    try {
      const historyStatus = await scalpingSnapshotHistory.initializeSnapshotHistory(prisma);
      console.log('[SCALPING SNAPSHOT HISTORY] restored on startup', JSON.stringify(historyStatus));
    } catch (error) {
      console.error('[SCALPING SNAPSHOT HISTORY] startup restore failed:', error?.message || error);
    }

    runMarketWorker(io).catch((error) => {
      console.error('[MARKET WORKER] Initial market snapshot refresh failed:', error?.message || error);
    });

    cron.schedule('*/2 * * * *', () => {
      runMarketWorker(io).catch((error) => {
        console.error('[MARKET WORKER] Scheduled market snapshot refresh failed:', error?.message || error);
      });
    });

    cron.schedule('*/10 9-12 * * 6,0-3', () => {
      runScheduledScalpingEngine('INTRADAY', io).catch(error => {
        console.error('[SCALPING INTRADAY] Scheduled run failed:', error?.message || error);
      });
    }, { timezone: 'Asia/Tehran' });

    cron.schedule('5-59/15 9-12 * * 6,0-3', () => {
      runScheduledScalpingEngine('SWING', io).catch(error => {
        console.error('[SCALPING SWING] Scheduled run failed:', error?.message || error);
      });
    }, { timezone: 'Asia/Tehran' });
  };
  startAnalyticsWorker().catch((error) => {
    console.error('[MARKET WORKER] Startup failed:', error?.message || error);
  });

  // Start the shared historical-data backfill at 19:00 Tehran on Iran
  // exchange weekdays. The database market status gate excludes official
  // exchange holidays; the active snapshot must also be from the same day.
  cron.schedule('0 19 * * 6,0-3', () => {
    runMarketHistoryBackfill().catch((error) => {
      console.error('[MARKET HISTORY 19:00] Scheduled backfill failed:', error?.message || error);
    });
  }, { timezone: 'Asia/Tehran' });

  console.log('[MARKET WORKER] Shared market snapshot refresh started every 2 minutes; scalping engines scheduled independently (intraday 10m from 09:00, swing 15m from 09:05 Tehran).');
  console.log('[MARKET HISTORY 19:00] Scheduled for 19:00 Asia/Tehran on confirmed trading days');
}

module.exports = { runMarketWorker, startMarketWorker, runMarketHistoryBackfill, updateSymbolsAndMovers, updateIndustries, updateMarketDaily, updateScalpingOpportunities, isMarketSessionOpenNow, isAllSymbolsRefreshWindowNow };
