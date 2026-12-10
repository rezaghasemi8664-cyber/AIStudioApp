'use strict';

const { startMarketWorker } = require('../workers/market.worker.cjs');
const { registerMarketCron } = require('./market.cron.cjs');
const { registerAllSymbolsSnapshotCron } = require('./allSymbolsSnapshot.cron.cjs');
const { registerUsageCron } = require('./usage.cron.cjs');
const { registerMarketTechnicalDailyCron } = require('./marketTechnicalDaily.cron.cjs');
const { registerValuableSymbolsCron } = require('./valuableSymbols.cron.cjs');
const { registerCentralTechnicalCacheCron } = require('./centralTechnicalCache.cron.cjs');
const { registerPortfolioAdjustedHistoryCron } = require('./portfolioAdjustedHistory.cron.cjs');
const { registerHiddenOpportunitiesRadarCron } = require('./hiddenOpportunitiesRadar.cron.cjs');
const { registerOptionsMarketCron } = require('./optionsMarket.cron.cjs');
const { registerTelegramPublisherCron } = require('./telegramPublisher.cron.cjs');
const { startCodalSnapshotCron } = require('../services/codalSnapshot.service.cjs');
const { startFinancialDocumentCacheCron } = require('../services/codal-document.service.cjs');
const { startAdminRetentionCron, stopAdminRetentionCron } = require('./adminRetention.cron.cjs');
const { startCommoditySnapshotCron } = require('../services/commoditySnapshot.service.cjs');
const { startNerkhPriceCron } = require('../services/nerkhPrice.service.cjs');

let cronStarted = false;

function safeStart(name, fn) {
  try {
    if (typeof fn !== 'function') {
      console.warn('[CRON] Skipped ' + name + ': start function unavailable');
      return false;
    }
    fn();
    console.log('[CRON] ' + name + ' started');
    return true;
  } catch (error) {
    console.error('[CRON] Failed to start ' + name + ':', error.message);
    return false;
  }
}

function safeRegister(name, fn) {
  try {
    if (typeof fn !== 'function') return false;
    fn();
    console.log('[CRON] ' + name + ' registered');
    return true;
  } catch (error) {
    console.error('[CRON] Failed to register ' + name + ':', error.message);
    return false;
  }
}

function startCronJobs(io) {
  if (cronStarted) {
    console.log('[CRON] Cron jobs already started, skipping duplicate registration');
    return;
  }

  console.log('[CRON] Starting centralized cron jobs...');

  const results = [
    safeStart('market-worker', () => startMarketWorker(io)),
    safeStart('commodity-snapshot-5-minute', () => startCommoditySnapshotCron(io)),
    safeStart('nerkh-price-snapshot-5-minute', () => startNerkhPriceCron(io)),
    safeRegister('market-history', () => registerMarketCron(io)),
    safeRegister('all-symbols-one-minute-snapshot', () => registerAllSymbolsSnapshotCron(io)),
    safeRegister('usage', registerUsageCron),
    safeRegister('market-technical-daily', registerMarketTechnicalDailyCron),
    safeRegister('valuable-symbols-independent', () => registerValuableSymbolsCron(io)),
    safeRegister('central-technical-cache-19:00-tehran', registerCentralTechnicalCacheCron),
    safeRegister('portfolio-adjusted-history-19:30-tehran', registerPortfolioAdjustedHistoryCron),
    safeRegister('hidden-opportunities-radar-5-minute', () => registerHiddenOpportunitiesRadarCron(io)),
    safeRegister('options-market-auto-refresh', () => registerOptionsMarketCron(io)),
    safeRegister('telegram-channel-publisher', registerTelegramPublisherCron),
    safeStart('codal-database-snapshot-08:00-13:30', startCodalSnapshotCron),
    safeStart('codal-financial-document-cache-08:20-13:50', startFinancialDocumentCacheCron),
    safeStart('admin-history-retention', startAdminRetentionCron)
  ];

  cronStarted = true;
  console.log('[CRON] Cron registration completed: ' + results.filter(Boolean).length + '/' + results.length + ' successful');
}

module.exports = { startCronJobs, stopAdminRetentionCron };
