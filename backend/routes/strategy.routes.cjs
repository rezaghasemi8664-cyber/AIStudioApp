'use strict';

const express = require('express');
const router = express.Router();
const auth = require('../middlewares/auth.middleware.cjs');
const service = require('../services/strategyLab.service.cjs');

router.use(auth);

function userIdFromRequest(req) {
  const id = Number(req.user?.id ?? req.user?.userId);
  return Number.isInteger(id) && id > 0 ? id : null;
}
function sendError(res, error, fallback) {
  return res.status(Number(error.statusCode) >= 400 ? Number(error.statusCode) : 500).json({
    success: false,
    message: error.message || fallback,
    code: error.code || 'STRATEGY_LAB_ERROR',
    dataQuality: error.dataQuality,
  });
}
function requireUser(req, res) {
  const userId = userIdFromRequest(req);
  if (!userId) res.status(401).json({ success: false, message: 'احراز هویت لازم است.' });
  return userId;
}

router.get('/strategies', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, data: { strategies: await service.listUserStrategies(userId) } }); }
  catch (error) { return sendError(res, error, 'دریافت استراتژی‌ها ناموفق بود.'); }
});

router.post('/strategies', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, data: await service.saveUserStrategy(userId, req.body || {}) }); }
  catch (error) { return sendError(res, error, 'ذخیره استراتژی ناموفق بود.'); }
});

router.put('/strategies/:id', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, data: await service.saveUserStrategy(userId, req.body || {}, req.params.id) }); }
  catch (error) { return sendError(res, error, 'ویرایش استراتژی ناموفق بود.'); }
});

router.post('/strategies/:id/apply', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, data: await service.setUserStrategyActive(userId, req.params.id, true) }); }
  catch (error) { return sendError(res, error, 'اعمال استراتژی ناموفق بود.'); }
});

router.post('/strategies/:id/cancel', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, data: await service.setUserStrategyActive(userId, req.params.id, false) }); }
  catch (error) { return sendError(res, error, 'لغو استراتژی ناموفق بود.'); }
});

router.delete('/strategies/:id', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, data: await service.deleteUserStrategy(userId, req.params.id) }); }
  catch (error) { return sendError(res, error, 'حذف استراتژی ناموفق بود.'); }
});

router.post('/compare', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try { return res.json({ success: true, deterministic: true, data: await service.compareActiveStrategies(userId, req.body || {}) }); }
  catch (error) { return sendError(res, error, 'مقایسه استراتژی‌ها ناموفق بود.'); }
});

router.post('/backtest', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try {
    const result = await service.backtestStrategy(req.body || {});
    return res.json({ success: true, data: result, deterministic: true, engine: result.engine });
  } catch (error) { return sendError(res, error, 'اجرای بک‌تست ناموفق بود.'); }
});

router.post('/optimize', async (req, res) => {
  const userId = requireUser(req, res); if (!userId) return;
  try {
    const result = await service.optimizeSmaCrossover(req.body || {});
    return res.json({ success: true, data: result, deterministic: true, engine: result.engine });
  } catch (error) { return sendError(res, error, 'بهینه‌سازی استراتژی ناموفق بود.'); }
});

module.exports = router;
