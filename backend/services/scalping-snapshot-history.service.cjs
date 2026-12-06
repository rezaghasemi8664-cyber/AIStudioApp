'use strict';

const MAX_SNAPSHOTS_PER_SYMBOL = 6;
const MAX_SYMBOLS = 2500;
const MAX_HISTORY_AGE_MS = 12 * 60 * 1000;

const histories = new Map();
let activeMarketDate = null;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function marketDateKey(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran', calendar: 'gregory'
  }).format(date);
}

function resetForMarketDate(date = new Date()) {
  const nextDate = marketDateKey(date);
  if (activeMarketDate !== nextDate) {
    histories.clear();
    activeMarketDate = nextDate;
  }
  return activeMarketDate;
}

function recordMarketSnapshot(symbols, timestamp = Date.now(), date = new Date(timestamp)) {
  if (!Array.isArray(symbols) || !Number.isFinite(timestamp)) {
    return { recorded: 0, rejected: 0, symbolCount: histories.size };
  }
  resetForMarketDate(date);
  let recorded = 0;
  let rejected = 0;

  for (const item of symbols) {
    const symbol = String(item && item.symbol || '').trim();
    const lastPrice = finite(item && item.lastPrice);
    const buyVolume = finite(item && item.realBuyVolume);
    const sellVolume = finite(item && item.realSellVolume);
    const totalRealVolume = buyVolume !== null && sellVolume !== null ? buyVolume + sellVolume : 0;
    if (!symbol || !(lastPrice > 0) || totalRealVolume <= 0) {
      rejected += 1;
      continue;
    }

    const realNetRatio = (buyVolume - sellVolume) / totalRealVolume;
    const history = histories.get(symbol) || [];
    const previous = history[history.length - 1];
    // Do not count duplicate worker executions of the same market snapshot as confirmation.
    if (previous && timestamp <= previous.timestamp) {
      rejected += 1;
      continue;
    }

    history.push({ timestamp, lastPrice, realNetRatio });
    while (history.length > MAX_SNAPSHOTS_PER_SYMBOL) history.shift();
    while (history.length && timestamp - history[0].timestamp > MAX_HISTORY_AGE_MS) history.shift();
    histories.set(symbol, history);
    recorded += 1;
  }

  if (histories.size > MAX_SYMBOLS) {
    const excess = histories.size - MAX_SYMBOLS;
    for (const symbol of histories.keys()) {
      histories.delete(symbol);
      if (histories.size <= MAX_SYMBOLS - excess) break;
    }
  }

  return { recorded, rejected, symbolCount: histories.size };
}

function getSymbolSnapshots(symbol, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  resetForMarketDate(new Date(now));
  const history = histories.get(String(symbol || '').trim()) || [];
  return history.filter(row => now - row.timestamp <= MAX_HISTORY_AGE_MS).map(row => ({ ...row }));
}

function getSnapshotHistoryStatus(now = Date.now()) {
  resetForMarketDate(new Date(now));
  let symbolsWithHistory = 0;
  let totalSnapshots = 0;
  for (const history of histories.values()) {
    const fresh = history.filter(row => now - row.timestamp <= MAX_HISTORY_AGE_MS);
    if (fresh.length) symbolsWithHistory += 1;
    totalSnapshots += fresh.length;
  }
  return {
    marketDate: activeMarketDate,
    symbolsWithHistory,
    totalSnapshots,
    maxSnapshotsPerSymbol: MAX_SNAPSHOTS_PER_SYMBOL,
    maxHistoryAgeMs: MAX_HISTORY_AGE_MS,
    persistence: 'process-memory',
    restartBehavior: 'history-resets'
  };
}

function clearSnapshotHistory() {
  histories.clear();
  activeMarketDate = null;
}

module.exports = {
  MAX_SNAPSHOTS_PER_SYMBOL,
  MAX_SYMBOLS,
  MAX_HISTORY_AGE_MS,
  recordMarketSnapshot,
  getSymbolSnapshots,
  getSnapshotHistoryStatus,
  resetForMarketDate,
  clearSnapshotHistory
};
