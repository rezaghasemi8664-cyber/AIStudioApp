'use strict';

const express = require('express');
const router = express.Router();
const auth = require('../middlewares/auth.middleware.cjs');
const verifyToken = auth.verifyToken || auth;
const pushService = require('../services/webPush.service.cjs');

function userId(req) {
  const raw = req.user?.id ?? req.user?.userId;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function sendError(res, error) {
  const status = Number(error.statusCode) || 500;
  if (status >= 500) console.error('[PUSH ROUTE]', error);
  return res.status(status).json({ success: false, message: error.message || 'خطا در سرویس اعلان موبایل' });
}

router.use(verifyToken);

router.get('/state', async (req, res) => {
  try {
    const id = userId(req);
    if (!id) return res.status(401).json({ success: false, message: 'احراز هویت الزامی است.' });
    return res.json({ success: true, data: await pushService.getPushState(id, String(req.query.endpoint || '')) });
  } catch (error) { return sendError(res, error); }
});

router.post('/subscribe', async (req, res) => {
  try {
    const id = userId(req);
    if (!id) return res.status(401).json({ success: false, message: 'احراز هویت الزامی است.' });
    const result = await pushService.saveSubscription(id, req.body?.subscription, req.get('user-agent'));
    return res.status(201).json({ success: true, data: result });
  } catch (error) { return sendError(res, error); }
});

router.post('/unsubscribe', async (req, res) => {
  try {
    const id = userId(req);
    if (!id) return res.status(401).json({ success: false, message: 'احراز هویت الزامی است.' });
    const result = await pushService.removeSubscription(id, req.body?.endpoint);
    return res.json({ success: true, data: result });
  } catch (error) { return sendError(res, error); }
});

router.put('/enabled', async (req, res) => {
  try {
    const id = userId(req);
    if (!id) return res.status(401).json({ success: false, message: 'احراز هویت الزامی است.' });
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'مقدار enabled باید بولی باشد.' });
    }
    return res.json({ success: true, data: await pushService.setEnabled(id, req.body.enabled) });
  } catch (error) { return sendError(res, error); }
});

module.exports = router;
