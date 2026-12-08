'use strict';

// Manual bootstrap. This script is intentionally not wired to startup or cron.
require('../config/env.cjs');

const prisma = require('../config/prisma.cjs');
const brsService = require('../services/brs.service.cjs');
const { runPortfolioAdjustedHistoryBackfill } = require('../services/portfolio-adjusted-history.service.cjs');

async function main() {
  const summary = await runPortfolioAdjustedHistoryBackfill({
    prisma,
    brsService,
    onProgress: ({ completed, total, result }) => {
      console.log('[PORTFOLIO ADJUSTED HISTORY]', completed + '/' + total, JSON.stringify(result));
    }
  });
  console.log('[PORTFOLIO ADJUSTED HISTORY SUMMARY]', JSON.stringify(summary, null, 2));
  if (summary.failed > 0 || summary.partial > 0) process.exitCode = 2;
}

main()
  .catch(error => {
    console.error('[PORTFOLIO ADJUSTED HISTORY] Fatal error:', error && error.stack ? error.stack : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
