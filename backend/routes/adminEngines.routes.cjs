'use strict';

const express = require('express');
const router = express.Router();
const authenticate = require('../middlewares/authenticate.middleware.cjs');
const requireAdmin = require('../middlewares/requireAdmin.middleware.cjs');

const locks = new Map();
const messages = {
  options: 'اجرای موتور بازار آپشن ناموفق بود.',
  valuable: 'اجرای موتور نمادهای ارزنده ناموفق بود.',
  summary: 'تولید خلاصه بازار ناموفق بود.',
  radar: 'اجرای رادار فرصت‌های پنهان ناموفق بود.',
  scalping: 'دریافت نتایج موتور نوسانگیری ناموفق بود.'
};

function fail(res, status, message, code) {
  return res.status(status).json({ success: false, message, code });
}

router.post('/:engine/run', authenticate, requireAdmin, async (req, res) => {
  const engine = String(req.params.engine || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(messages, engine)) {
    return fail(res, 404, 'موتور درخواستی شناخته نشد.', 'ENGINE_NOT_FOUND');
  }
  if (locks.get(engine)) return fail(res, 409, 'این موتور هم‌اکنون در حال اجرا است؛ لطفاً منتظر پایان اجرای فعلی بمانید.', 'ENGINE_ALREADY_RUNNING');

  locks.set(engine, true);
  const startedAt = new Date();
  try {
    let data;
    if (engine === 'options') {
      const service = require('../services/optionsMarketSnapshot.service.cjs');
      const result = await service.refreshOptionsMarketSnapshot(global.io);
      if (!result || result.updated !== true) throw new Error(result?.error || 'داده معتبر قراردادهای اختیار معامله دریافت یا ذخیره نشد.');
      data = { ...result, count: Number(result.contractCount || 0), updatedAt: new Date().toISOString() };
    } else if (engine === 'valuable') {
      const service = require('../services/valuableSymbols.engine.cjs');
      await service.evaluateValuableSymbols({ allowClosedRecovery: true });
      const stored = await service.getStoredValuableSymbols({ force: true });
      if (!stored || !['completed_with_results', 'completed_no_qualified_symbols'].includes(stored.evaluationStatus)) {
        throw new Error('ارزیابی کامل نشد؛ داده‌های بازار یا تاریخچه معتبر کافی نیست. نتیجه قبلی حفظ شد.');
      }
      data = { count: stored.results.length, results: stored.results, evaluatedAt: stored.evaluatedAt, evaluationStatus: stored.evaluationStatus, diagnostics: stored.diagnostics };
    } else if (engine === 'summary') {
      const service = require('../services/marketSummary.service.cjs');
      const candidate = await service.findLatestUsableMarketHistoryRow();
      if (!candidate?.marketData) throw new Error('داده معتبر بازار برای تولید خلاصه در دسترس نیست.');
      const result = await service.generateMarketSummary({ marketData: candidate.marketData, fallbackDate: candidate.row?.createdAt || new Date() });
      if (!result?.data) throw new Error('خلاصه بازار تولید یا در دیتابیس ثبت نشد.');
      data = { ...result.data, count: 1, generatedAt: result.data.createdAt || new Date().toISOString(), sourceType: result.sourceType };
    } else if (engine === 'scalping') {
      const userId = Number(req.user?.userId || req.user?.id);
      if (!Number.isInteger(userId) || userId <= 0) throw new Error('شناسه کاربر مدیر برای دریافت نتایج موتور نوسانگیری معتبر نیست.');
      const service = require('../services/scalping.service.cjs');
      const results = await service.getOpportunities(userId, {});
      const rows = Array.isArray(results) ? results : (Array.isArray(results?.signals) ? results.signals : []);
      data = { count: rows.length, results: rows, source: 'central-market-worker', evaluatedAt: rows[0]?.updatedAt || rows[0]?.createdAt || new Date().toISOString() };
    } else {
      const service = require('../services/hidden-opportunities-radar.service.cjs');
      const result = await service.runHiddenOpportunitiesRadarScan({ now: new Date(), onUpdated: payload => {
        if (global.io && typeof global.io.emit === 'function') global.io.emit('hidden-opportunities-radar:updated', payload);
      }});
      if (!result || result.updated !== true) {
        const reasonMap = {
          MARKET_SESSION_CLOSED: 'بازار در حال حاضر باز نیست؛ اجرای رادار فقط در زمان مجاز بازار امکان‌پذیر است.',
          MARKET_SESSION_NOT_CONFIRMED: 'وضعیت جلسه معاملاتی امروز در داده‌های بازار تأیید نشده است.',
          NO_MARKET_SNAPSHOT: 'تصویر معتبر و کامل بازار در دسترس نیست.',
          STALE_MARKET_SNAPSHOT: 'تصویر بازار قدیمی است؛ پس از بروزرسانی داده بازار دوباره تلاش کنید.',
          EMPTY_MARKET_SNAPSHOT: 'فهرست نمادهای بازار خالی است.'
        };
        throw new Error(reasonMap[result?.status] || 'اسکن رادار کامل نشد و نتیجه جدیدی ثبت نگردید.');
      }
      const latest = await service.getLatestRadarSnapshot();
      const counts = result.counts || latest?.counts || {};
      data = { ...result, counts, count: Number(counts.early || 0) + Number(counts.confirmed || 0), calculatedAt: latest?.calculatedAt || new Date().toISOString() };
    }
    return res.json({ success: true, message: 'موتور با موفقیت فعال و نتایج ثبت گردید', data: { ...data, engine, startedAt: startedAt.toISOString(), completedAt: new Date().toISOString() } });
  } catch (error) {
    const rawMessage = String(error?.message || '').trim();
    console.error('[ADMIN ENGINES] Manual run failed:', engine, error?.stack || error);
    const message = /[\u0600-\u06FF]/.test(rawMessage) ? rawMessage : messages[engine] + ' جزئیات فنی در گزارش سرور ثبت شد.';
    return fail(res, 500, message, 'ENGINE_RUN_FAILED');
  } finally {
    locks.delete(engine);
  }
});

module.exports = router;
