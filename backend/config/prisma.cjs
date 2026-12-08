// backend/config/prisma.cjs
'use strict';

const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development'
    ? ['query', 'info', 'warn', 'error']
    : ['error'],
});

// Deliver every persisted bell notification to mobile subscriptions when the
// account-wide mobile-push preference is enabled. The delayed lookup also
// ensures transaction-created notifications are committed before dispatch.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Notification' && params.action === 'create' && result?.id) {
    const notificationId = result.id;
    const dispatch = (attempt = 0) => {
      const delay = Math.min(1000 * (attempt + 1), 5000);
      const timer = setTimeout(async () => {
        try {
          const notification = await prisma.notification.findUnique({ where: { id: notificationId } });
          if (notification) {
            const pushService = require('../services/webPush.service.cjs');
            await pushService.sendPushNotifications([notification]);
          } else if (attempt < 8) {
            dispatch(attempt + 1);
          }
        } catch (error) {
          console.warn('[WEB PUSH] Notification dispatch hook failed:', error.message);
        }
      }, delay);
      if (typeof timer.unref === 'function') timer.unref();
    };
    dispatch();
  }
  return result;
});

module.exports = prisma;
module.exports.prisma = prisma;
