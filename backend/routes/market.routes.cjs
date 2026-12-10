'use strict';

var express = require('express');
var router = express.Router();

var marketHistoryController = require('../controllers/marketHistory.controller.cjs');
var marketSummaryController = require('../controllers/marketSummary.controller.cjs');
var marketRadarHistoryController = require('../controllers/marketRadarHistory.controller.cjs');
var marketSummaryService = require('../services/marketSummary.service.cjs');
var compactMarketSummaryService = require('../services/marketSummaryCompact.service.cjs');
var allSymbolsSnapshotService = require('../services/allSymbolsSnapshot.service.cjs');
var hiddenOpportunitiesRadarService = require('../services/hidden-opportunities-radar.service.cjs');

// شاخص بازار
router.get('/index', marketHistoryController.getMarketIndex);

// خلاصه سبک بازار برای پنل مدیریت؛ فقط ستون‌های موردنیاز از دیتابیس خوانده می‌شوند.
router.get('/summary/compact', async function getCompactMarketSummary(_req, res, next) {
  try {
    const data = await compactMarketSummaryService.getLatestCompactMarketSummary();
    if (!data) {
      return res.status(404).json({ success: false, data: null, code: 'MARKET_SUMMARY_NOT_FOUND' });
    }
    return res.json({ success: true, data, source: 'market-summary-db' });
  } catch (error) {
    return next(error);
  }
});

// خلاصه بازار
router.get('/summary', marketSummaryController.getLatestMarketSummary);

// تاریخچه واقعی رادار بازار از MarketSummary - بدون داده ساختگی و بدون هوش مصنوعی
router.get('/history/radar', marketRadarHistoryController.getHistory);

// داده‌های رشد/افت/حجم و breadth فقط از دیتابیس مشترک خوانده می‌شوند.
// درخواست کاربر نباید مستقیماً به BRS/TSETMC متصل شود.
var sharedMarketService = require('../services/sharedMarket.service.cjs');

function toDashboardMover(row) {
  return {
    symbol: row.symbol,
    name: row.name,
    lastPrice: row.lastPrice,
    changePercent: row.changePercent,
    volume: row.volume
  };
}

router.get('/movers', async function getMarketMovers(req, res, next) {
  try {
    const breadth = await sharedMarketService.getBreadth();
    if (!breadth) {
      return res.status(503).json({
        success: false,
        message: 'هنوز داده مشترک بازار ثبت نشده است',
        code: 'NO_SHARED_MARKET_DATA'
      });
    }

    // The dashboard only renders symbol, name, price, percent change and volume.
    // Keep the legacy full response as the default for API compatibility, while
    // allowing the dashboard to avoid sending the same large objects four times.
    if (String(req.query.compact || '') === '1') {
      return res.json({
        success: true,
        data: {
          gainers: breadth.topGainers.map(toDashboardMover),
          losers: breadth.topLosers.map(toDashboardMover),
          highVolume: breadth.topVolumes.map(toDashboardMover)
        },
        source: 'shared-db',
        stale: breadth.stale
      });
    }

    return res.json({
      success: true,
      data: {
        items: [...breadth.topGainers, ...breadth.topLosers, ...breadth.topVolumes],
        gainers: breadth.topGainers,
        losers: breadth.topLosers,
        highVolume: breadth.topVolumes
      },
      source: 'shared-db',
      stale: breadth.stale
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/breadth', async function getMarketBreadth(_req, res, next) {
  try {
    const breadth = await sharedMarketService.getBreadth();
    if (!breadth) {
      return res.status(503).json({
        success: false,
        message: 'هنوز داده مشترک بازار ثبت نشده است',
        code: 'NO_SHARED_MARKET_DATA'
      });
    }

    return res.json({
      success: true,
      data: breadth,
      source: 'shared-db',
      stale: breadth.stale
    });
  } catch (error) {
    return next(error);
  }
});

// صنایع در گام بعدی به MarketIndustryCurrent متصل می‌شوند.
router.get('/industries', async function getMarketIndustries(_req, res, next) {
  try {
    const rows = await sharedMarketService.getIndustries();
    return res.json({
      success: true,
      data: rows,
      source: 'shared-db'
    });
  } catch (error) {
    return next(error);
  }
});

// شاخص BRS
// تا وقتی handler مجزا وجود ندارد، این route alias رسمی همان market index است.
router.get('/brs-index', marketHistoryController.getMarketIndex);

// کل نمادهای آخرین AllSymbols snapshot از کش مرکزی؛ بدون درخواست جداگانه به BRS یا SQL برای هر نماد.
router.get('/all-symbols', async function getAllSymbolsSnapshot(_req, res, next) {
  try {
    const result = await allSymbolsSnapshotService.getSnapshot();
    if (result.status === 'NO_SNAPSHOT') {
      return res.status(503).json({ success: false, code: 'ALL_SYMBOLS_SNAPSHOT_UNAVAILABLE', message: 'هنوز اسنپ‌شات AllSymbols در دسترس نیست.' });
    }
    return res.json({ success: true, data: result, source: 'all-symbols-central-cache' });
  } catch (error) { return next(error); }
});

// جستجوی نماد فقط از آخرین اسنپ‌شات AllSymbols ذخیره‌شده در دیتابیس؛ بدون فراخوانی مستقیم BRS در درخواست کاربر.
router.get('/all-symbols/search', async function searchAllSymbolsSnapshot(req, res, next) {
  try {
    const symbol = String(req.query.symbol || '').trim();
    if (!symbol) return res.status(400).json({ success: false, code: 'SYMBOL_REQUIRED', message: 'نماد را وارد کنید.' });
    const result = await allSymbolsSnapshotService.searchSymbol(symbol);
    if (result.status === 'NO_SNAPSHOT') return res.status(503).json({ success: false, code: 'ALL_SYMBOLS_SNAPSHOT_UNAVAILABLE', message: 'هنوز اسنپ‌شات AllSymbols در دیتابیس ثبت نشده است.' });
    if (result.status === 'NOT_FOUND') return res.status(404).json({ success: false, code: 'SYMBOL_NOT_FOUND', message: 'نماد در آخرین اسنپ‌شات بازار پیدا نشد.', snapshotId: result.snapshotId, snapshotUpdatedAt: result.snapshotUpdatedAt, snapshotDate: result.snapshotDate });
    return res.json({ success: true, data: result.symbol, snapshot: { id: result.snapshotId, updatedAt: result.snapshotUpdatedAt, date: result.snapshotDate, symbolCount: result.symbolCount, source: result.source } });
  } catch (error) { return next(error); }
});

// خروجی آخرین محاسبه رادار؛ درخواست کاربر فقط داده ذخیره‌شده را می‌خواند و اسکن یا فراخوانی BRS انجام نمی‌دهد.
router.get('/radar/opportunities', async function getHiddenOpportunitiesRadar(_req, res, next) {
  try {
    const data = await hiddenOpportunitiesRadarService.getLatestRadarSnapshot();
    if (!data) {
      return res.status(503).json({
        success: false,
        code: 'RADAR_SNAPSHOT_NOT_READY',
        message: 'هنوز خروجی معتبر رادار تولید نشده است.'
      });
    }
    const calculatedAt = new Date(data.calculatedAt).getTime();
    const stale = !Number.isFinite(calculatedAt) || Date.now() - calculatedAt > 10 * 60 * 1000;
    return res.json({ success: true, data, source: data.source, stale });
  } catch (error) {
    return next(error);
  }
});

// اطلاعات نماد
router.get('/symbol/:name', marketHistoryController.getSymbolData);

// تاریخچه نماد
router.get('/history/:name', marketHistoryController.getSymbolHistory);

// تاریخچه کلی بازار
router.get('/history', marketHistoryController.getMarketHistory);

// لیست نمادها
router.get('/symbols', marketHistoryController.getAllSymbols);

// جستجوی نماد
router.get('/search', marketHistoryController.searchSymbols);

// دیباگ داده بازار
router.get('/debug', marketHistoryController.debugMarketData);

// پاک کردن کش
router.post('/cache/clear', marketHistoryController.clearCache);

module.exports = router;
