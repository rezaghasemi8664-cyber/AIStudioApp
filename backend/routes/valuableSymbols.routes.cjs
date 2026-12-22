'use strict';

const express = require('express');
const authenticate = require('../middlewares/auth.middleware.cjs');
const market = require('../services/sharedMarket.service.cjs');
const { refreshValuableSymbolPrices } = require('../services/valuableSymbols.priceRefresh.cjs');
const { getStoredValuableSymbols } = require('../services/valuableSymbols.engine.cjs');
const { getValuableSymbolsMarketSession } = require('../services/valuableSymbols.marketSession.cjs');

const router = express.Router();
let running = false;

function cacheIsStale(evaluatedAt) {
  const timestamp = evaluatedAt ? new Date(evaluatedAt).getTime() : NaN;
  return !Number.isFinite(timestamp) || Date.now() - timestamp > 60 * 60 * 1000;
}

router.get('/status', authenticate, async (_req, res) => {
  try {
    const [cached, session] = await Promise.all([
      getStoredValuableSymbols(),
      getValuableSymbolsMarketSession()
    ]);
    return res.json({
      success: true,
      data: {
        running,
        lastEvaluatedAt: cached.evaluatedAt,
        count: cached.results.length,
        engine: 'valuable-symbols-independent',
        marketStatus: session.status,
        marketStatusSource: session.source,
        marketStatusUpdatedAt: session.updatedAt,
        stale: cacheIsStale(cached.evaluatedAt),
        evaluationStatus: cached.evaluationStatus || 'unknown',
        noQualifiedSymbols: cached.evaluationStatus === 'completed_no_qualified_symbols',
        diagnostics: cached.diagnostics || null,
        maxPriceAgeHours: Number(process.env.VALUABLE_SYMBOLS_MAX_PRICE_AGE_HOURS) || 72
      }
    });
  } catch (error) {
    console.error('[ValuableSymbols] Status endpoint failed:', error.message);
    return res.status(503).json({
      success: false,
      data: { marketStatus: 'UNKNOWN', marketStatusSource: 'central-market-current' },
      message: 'وضعیت مرکزی بازار در دسترس نیست.'
    });
  }
});

router.get('/signals', authenticate, async (_req, res) => {
  const session = await getValuableSymbolsMarketSession();
  let cached = { results: [], evaluatedAt: null };
  try {
    cached = await getStoredValuableSymbols();
    const stale = cacheIsStale(cached.evaluatedAt);
    if (cached.evaluationStatus === 'completed_no_qualified_symbols') {
      return res.json({
        success: true,
        data: [],
        meta: {
          stale, source: 'shared-market-db+codal', lastEvaluatedAt: cached.evaluatedAt,
          marketStatus: session.status, marketStatusSource: session.source,
          marketStatusUpdatedAt: session.updatedAt,
          cachedCount: 0, displayedCount: 0, filteredCount: 0,
          available: false, noQualifiedSymbols: true, evaluationStatus: cached.evaluationStatus,
          diagnostics: cached.diagnostics || null, pricesRefreshedFromSharedMarket: true
        },
        message: 'در آخرین ارزیابی معتبر، هیچ نمادی تمام شرایط ورود را نداشته است.'
      });
    }
    // Recommendation fundamentals may be cached, but the displayed price and
    // derived entry/target levels must come from the latest shared market row.
    // Refresh only the symbols in this persisted recommendation snapshot.
    // A global alphabetic row limit can silently omit valid candidates near the
    // end of the market universe.
    const marketRows = await market.getSymbols({
      symbols: cached.results.map(item => item && item.symbol).filter(Boolean)
    });
    const filteredReasons = {};
    const refreshedResults = refreshValuableSymbolPrices(
      cached.results,
      marketRows,
      new Date(),
      session.isOpen,
      reason => { filteredReasons[reason] = (filteredReasons[reason] || 0) + 1; }
    );
    return res.json({
      success: true,
      data: refreshedResults,
      meta: {
        stale,
        source: 'shared-market-db+codal',
        lastEvaluatedAt: cached.evaluatedAt,
        marketStatus: session.status,
        marketStatusSource: session.source,
        marketStatusUpdatedAt: session.updatedAt,
        maxPriceAgeHours: Number(process.env.VALUABLE_SYMBOLS_MAX_PRICE_AGE_HOURS) || 72,
        cachedCount: cached.results.length,
        displayedCount: refreshedResults.length,
        filteredCount: Math.max(0, cached.results.length - refreshedResults.length),
        filteredReasons,
        available: refreshedResults.length > 0,
        noQualifiedSymbols: false,
        evaluationStatus: cached.evaluationStatus || 'unknown',
        diagnostics: cached.diagnostics || null,
        pricesRefreshedFromSharedMarket: true
      }
    });
  } catch (error) {
    // Do not fall back to old cached prices when the shared market cannot be read.
    return res.status(503).json({
      success: false,
      data: [],
      meta: {
        stale: true,
        source: 'shared-market-db+codal',
        lastEvaluatedAt: cached.evaluatedAt,
        marketStatus: session.status,
        marketStatusSource: session.source,
        marketStatusUpdatedAt: session.updatedAt,
        available: false,
        pricesRefreshedFromSharedMarket: false
      },
      message: 'قیمت به‌روز بازار در دسترس نیست؛ پیشنهادها موقتاً نمایش داده نمی‌شوند.'
    });
  }
});

module.exports = router;
