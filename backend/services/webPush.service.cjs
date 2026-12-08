'use strict';

const crypto = require('crypto');
const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule;
const webpush = require('web-push');

const ENABLED_KEY = 'mobilePushEnabled';
const SUBSCRIPTIONS_KEY = 'mobilePushSubscriptions';
let configured = false;

function configureWebPush() {
  const publicKey = String(process.env.WEB_PUSH_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.WEB_PUSH_VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.WEB_PUSH_SUBJECT || 'mailto:support@roniya-analyzer.ir').trim();
  if (!publicKey || !privateKey) return false;
  if (!configured) {
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      configured = true;
    } catch (error) {
      console.error('[WEB PUSH] Invalid VAPID configuration:', error.message);
      return false;
    }
  }
  return true;
}

function parseSubscriptions(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed)
      ? parsed.filter(item => item && typeof item.endpoint === 'string' && item.keys?.p256dh && item.keys?.auth)
      : [];
  } catch (_) {
    return [];
  }
}

async function getPreference(userId, key) {
  return prisma.userPreference.findUnique({ where: { userId_key: { userId: Number(userId), key } } });
}

async function savePreference(userId, key, value) {
  return prisma.userPreference.upsert({
    where: { userId_key: { userId: Number(userId), key } },
    update: { value: String(value), updatedAt: new Date() },
    create: { userId: Number(userId), key, value: String(value) },
  });
}

async function getPushState(userId, currentEndpoint = '') {
  const rows = await prisma.userPreference.findMany({
    where: { userId: Number(userId), key: { in: [ENABLED_KEY, SUBSCRIPTIONS_KEY] } },
    select: { key: true, value: true },
  });
  const values = Object.fromEntries(rows.map(row => [row.key, row.value]));
  const subscriptions = parseSubscriptions(values[SUBSCRIPTIONS_KEY]);
  const configured = configureWebPush();
  return {
    enabled: values[ENABLED_KEY] === 'true',
    subscriptionsCount: subscriptions.length,
    currentDeviceRegistered: Boolean(currentEndpoint) && subscriptions.some(item => item.endpoint === currentEndpoint),
    configured,
    publicKey: configured ? process.env.WEB_PUSH_VAPID_PUBLIC_KEY : null,
  };
}

async function setEnabled(userId, enabled) {
  if (enabled && !configureWebPush()) {
    const error = new Error('سرویس اعلان موبایل هنوز روی سرور پیکربندی نشده است.');
    error.statusCode = 503;
    throw error;
  }
  if (enabled) {
    const row = await getPreference(userId, SUBSCRIPTIONS_KEY);
    if (!parseSubscriptions(row?.value).length) {
      const error = new Error('ابتدا باید این دستگاه را برای دریافت اعلان ثبت کنید.');
      error.statusCode = 400;
      throw error;
    }
  }
  await savePreference(userId, ENABLED_KEY, enabled ? 'true' : 'false');
  return getPushState(userId);
}

async function saveSubscription(userId, subscription, userAgent) {
  if (!configureWebPush()) {
    const error = new Error('سرویس اعلان موبایل هنوز روی سرور پیکربندی نشده است.');
    error.statusCode = 503;
    throw error;
  }
  if (!subscription || typeof subscription.endpoint !== 'string' || !subscription.endpoint.startsWith('https://') ||
      !subscription.keys || typeof subscription.keys.p256dh !== 'string' || typeof subscription.keys.auth !== 'string') {
    const error = new Error('اطلاعات اشتراک اعلان معتبر نیست.');
    error.statusCode = 400;
    throw error;
  }

  const row = await getPreference(userId, SUBSCRIPTIONS_KEY);
  const subscriptions = parseSubscriptions(row?.value);
  const next = {
    endpoint: subscription.endpoint,
    expirationTime: subscription.expirationTime || null,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
    userAgent: String(userAgent || '').slice(0, 300),
    updatedAt: new Date().toISOString(),
  };
  const existingIndex = subscriptions.findIndex(item => item.endpoint === next.endpoint);
  if (existingIndex >= 0) subscriptions[existingIndex] = next;
  else subscriptions.push(next);

  const limited = subscriptions.slice(-10);
  await savePreference(userId, SUBSCRIPTIONS_KEY, JSON.stringify(limited));
  return { subscriptionsCount: limited.length };
}

async function removeSubscription(userId, endpoint) {
  const row = await getPreference(userId, SUBSCRIPTIONS_KEY);
  const subscriptions = parseSubscriptions(row?.value).filter(item => item.endpoint !== String(endpoint || ''));
  await savePreference(userId, SUBSCRIPTIONS_KEY, JSON.stringify(subscriptions));
  return { subscriptionsCount: subscriptions.length };
}

async function sendPushNotifications(rows) {
  if (!configureWebPush() || !Array.isArray(rows) || !rows.length) {
    return { sent: 0, skipped: rows?.length || 0 };
  }

  const grouped = new Map();
  for (const row of rows) {
    const userId = Number(row?.userId);
    if (!Number.isInteger(userId) || userId <= 0) continue;
    if (!grouped.has(userId)) grouped.set(userId, []);
    grouped.get(userId).push(row);
  }
  if (!grouped.size) return { sent: 0, skipped: rows.length };

  const userIds = [...grouped.keys()];
  const preferenceRows = [];
  // Keep SQL Server IN lists comfortably below its parameter limit.
  for (let offset = 0; offset < userIds.length; offset += 500) {
    const chunk = userIds.slice(offset, offset + 500);
    const found = await prisma.userPreference.findMany({
      where: { userId: { in: chunk }, key: { in: [ENABLED_KEY, SUBSCRIPTIONS_KEY] } },
      select: { userId: true, key: true, value: true },
    });
    preferenceRows.push(...found);
  }

  const byUser = new Map();
  for (const row of preferenceRows) {
    if (!byUser.has(row.userId)) byUser.set(row.userId, {});
    byUser.get(row.userId)[row.key] = row.value;
  }

  let sent = 0;
  for (const [userId, notifications] of grouped.entries()) {
    const values = byUser.get(userId) || {};
    if (values[ENABLED_KEY] !== 'true') continue;
    const subscriptions = parseSubscriptions(values[SUBSCRIPTIONS_KEY]);
    if (!subscriptions.length) continue;

    for (const notification of notifications) {
      const payload = JSON.stringify({
        title: String(notification.title || 'اعلان جدید رونیا').slice(0, 120),
        body: String(notification.message || '').slice(0, 1000),
        type: String(notification.type || 'info').slice(0, 50),
        notificationId: notification.id ? String(notification.id) : crypto.randomUUID(),
        url: '/',
      });
      for (const subscription of subscriptions) {
        try {
          await webpush.sendNotification(subscription, payload, { TTL: 120, urgency: 'high' });
          sent += 1;
        } catch (error) {
          if (error.statusCode === 404 || error.statusCode === 410) {
            try {
              await removeSubscription(userId, subscription.endpoint);
            } catch (removeError) {
              console.warn('[WEB PUSH] Could not remove expired subscription:', removeError.message);
            }
          } else {
            console.warn('[WEB PUSH] Delivery failed for user', userId, error.statusCode || error.message);
          }
        }
      }
    }
  }
  return { sent };
}

module.exports = {
  configureWebPush,
  getPushState,
  setEnabled,
  saveSubscription,
  removeSubscription,
  sendPushNotifications,
};
