'use strict';

const market = require('./sharedMarket.service.cjs');

function resolveValuableSymbolsMarketSession(current) {
  const isConfirmedOpen = Boolean(
    current &&
    current.marketStatus === 'OPEN' &&
    current.marketStatusConfirmed === true &&
    current.isStale !== true
  );

  const status = isConfirmedOpen
    ? 'OPEN'
    : current?.marketStatus === 'CLOSED'
      ? 'CLOSED'
      : 'UNKNOWN';

  return {
    status,
    isOpen: isConfirmedOpen,
    source: 'central-market-current',
    updatedAt: current?.updatedAt || null
  };
}

async function getValuableSymbolsMarketSession() {
  try {
    const current = await market.getMarketCurrent();
    return resolveValuableSymbolsMarketSession(current);
  } catch (error) {
    console.warn('[ValuableSymbols] Central market status unavailable:', error.message);
    return {
      status: 'UNKNOWN',
      isOpen: false,
      source: 'central-market-current',
      updatedAt: null
    };
  }
}

module.exports = {
  resolveValuableSymbolsMarketSession,
  getValuableSymbolsMarketSession
};
