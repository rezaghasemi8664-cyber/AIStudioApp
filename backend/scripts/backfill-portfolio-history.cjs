'use strict';

// Manual, one-time bootstrap. This script is intentionally not wired to server startup or cron.
require('../config/env.cjs');

const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule;
const brsService = require('../services/brs.service.cjs');
const { runPortfolioHistoryBackfill } = require('../services/portfolio-history-backfill.service.cjs');

async function main() {
  const summary = await runPortfolioHistoryBackfill({
    prisma,
    brsService,
    onProgress: ({ completed, total, result }) => {
      console.log('[PORTFOLIO HISTORY BACKFILL]', completed + '/' + total, JSON.stringify(result));
    }
  });
  console.log('[PORTFOLIO HISTORY BACKFILL SUMMARY]', JSON.stringify(summary, null, 2));
  if (summary.failed > 0 || summary.partial > 0) process.exitCode = 2;
}

main()
  .catch(error => {
    console.error('[PORTFOLIO HISTORY BACKFILL] Fatal error:', error && error.stack ? error.stack : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
