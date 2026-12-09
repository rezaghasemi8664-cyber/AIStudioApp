'use strict';

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const auth = require('../middlewares/auth.middleware.cjs');
const { recordVisit, heartbeat, getTodayStats } = require('../services/siteAnalytics.service.cjs');

function ensureLoginSessionId(req, res) {
  const existing = req.cookies?.roniyaLoginSessionId;
  if (existing) return existing;
  const sessionId = crypto.randomBytes(24).toString('hex');
  const host = String(req.headers.host || '').toLowerCase();
  const local = host.includes('localhost') || host.startsWith('127.0.0.1');
  const https = req.secure === true || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const secure = !local && https;
  res.cookie('roniyaLoginSessionId', sessionId, { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', maxAge: 7 * 24 * 60 * 60 * 1000, path: '/' });
  return sessionId;
}


router.post('/visit', auth, (req, res) => {
  try {
    const sessionId = ensureLoginSessionId(req, res);
    const result = recordVisit({ visitorId: req.cookies?.roniyaVisitorId, sessionId, user: req.user });
    res.cookie('roniyaVisitorId', result.visitorId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 365 * 24 * 60 * 60 * 1000,
      path: '/',
    });
    res.cookie('roniyaLoginSessionId', result.sessionId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 7 * 24 * 60 * 60 * 1000, path: '/', });
    res.json({ success: true, data: result });
  } catch (error) {
    console.error('[SITE_ANALYTICS] visit failed:', error.message);
    res.status(500).json({ success: false, message: 'ثبت بازدید ناموفق بود.' });
  }
});

router.post('/heartbeat', auth, (req, res) => {
  try {
    const sessionId = ensureLoginSessionId(req, res);
    const result = heartbeat({ visitorId: req.cookies?.roniyaVisitorId, sessionId, user: req.user });
    res.cookie('roniyaVisitorId', result.visitorId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 365 * 24 * 60 * 60 * 1000,
      path: '/',
    });
    res.json({ success: true, data: result });
  } catch (error) {
    console.error('[SITE_ANALYTICS] heartbeat failed:', error.message);
    res.status(500).json({ success: false, message: 'ثبت وضعیت آنلاین ناموفق بود.' });
  }
});

router.get('/today', auth, auth.requireAdmin, (req, res) => {
  try {
    res.json({
      success: true,
      data: getTodayStats(),
      meta: {
        status: 'LIVE',
        source: 'Roniya Site Analytics',
        fetchedAt: new Date().toISOString(),
        stale: false,
      },
    });
  } catch (error) {
    console.error('[SITE_ANALYTICS] stats failed:', error.message);
    res.status(500).json({ success: false, message: 'دریافت آمار بازدید ناموفق بود.' });
  }
});

module.exports = router;