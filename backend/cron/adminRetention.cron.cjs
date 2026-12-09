'use strict';

const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule.default || prismaModule;

const RETENTION_INTERVAL_MS = 60 * 60 * 1000;
let timer = null;
let running = false;

async function cleanupAdminRetention() {
  if (running) return { skipped: true };
  running = true;
  try {
    const analysesDeleted = await prisma.$executeRawUnsafe(
      `DELETE FROM dbo.AnalysisHistory WHERE createdAt < DATEADD(day, -3, SYSDATETIME())`
    );
    const auditRows = await prisma.$queryRawUnsafe(
      `IF OBJECT_ID(N'dbo.AdminAuditLog', N'U') IS NOT NULL
         SELECT CAST(1 AS bit) AS tableExists
       ELSE SELECT CAST(0 AS bit) AS tableExists`
    );
    let auditDeleted = 0;
    if (auditRows?.[0]?.tableExists) {
      auditDeleted = await prisma.$executeRawUnsafe(
        `DELETE FROM dbo.AdminAuditLog WHERE createdAt < DATEADD(day, -7, SYSDATETIME())`
      );
    }
    console.log(`[ADMIN-RETENTION] Cleanup complete: analyses=${analysesDeleted}, auditEvents=${auditDeleted}`);
    return { analysesDeleted, auditDeleted };
  } catch (error) {
    console.error('[ADMIN-RETENTION] Cleanup failed:', error.message);
    return { error: error.message };
  } finally {
    running = false;
  }
}

function startAdminRetentionCron() {
  if (timer) return;
  void cleanupAdminRetention();
  timer = setInterval(() => { void cleanupAdminRetention(); }, RETENTION_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
  console.log('[ADMIN-RETENTION] Scheduled hourly cleanup (3-day analyses, 7-day audit log)');
}

function stopAdminRetentionCron() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { cleanupAdminRetention, startAdminRetentionCron, stopAdminRetentionCron };
