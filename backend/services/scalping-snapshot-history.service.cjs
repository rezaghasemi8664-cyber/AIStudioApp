'use strict';

const MAX_SNAPSHOTS_PER_SYMBOL = 6;
const MAX_SYMBOLS = 2500;
const MAX_HISTORY_AGE_MS = 12 * 60 * 1000;

const histories = new Map();
let activeMarketDate = null;
let initialized = false;
let restoredSnapshotCount = 0;
let persistenceMode = 'uninitialized';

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

function sqlDate(key) {
  const [year, month, day] = String(key).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function resetForMarketDate(date = new Date()) {
  const nextDate = marketDateKey(date);
  if (activeMarketDate !== nextDate) {
    histories.clear();
    activeMarketDate = nextDate;
    initialized = false;
    restoredSnapshotCount = 0;
    persistenceMode = 'uninitialized';
  }
  return activeMarketDate;
}

function requireModel(prisma) {
  const available = Boolean(prisma && prisma.scalpingSnapshotHistory &&
    typeof prisma.scalpingSnapshotHistory.findMany === 'function' &&
    typeof prisma.scalpingSnapshotHistory.createMany === 'function' &&
    typeof prisma.scalpingSnapshotHistory.deleteMany === 'function');
  if (!available && process.env.NODE_ENV === 'test') return false;
  if (!available) throw new TypeError('Prisma ScalpingSnapshotHistory model is required');
  return true;
}

async function initializeSnapshotHistory(prisma, now = Date.now()) {
  const persistent = requireModel(prisma);
  const currentDate = marketDateKey(new Date(now));
  if (initialized && activeMarketDate === currentDate) {
    return getSnapshotHistoryStatus(now);
  }

  histories.clear();
  activeMarketDate = currentDate;
  initialized = false;
  restoredSnapshotCount = 0;

  if (!persistent) {
    initialized = true;
    persistenceMode = 'test-memory';
    return getSnapshotHistoryStatus(now);
  }

  const cutoff = new Date(now - MAX_HISTORY_AGE_MS);
  const marketDate = sqlDate(currentDate);
  const rows = await prisma.scalpingSnapshotHistory.findMany({
    where: { marketDate, capturedAt: { gte: cutoff, lte: new Date(now) } },
    orderBy: [{ capturedAt: 'desc' }],
    take: MAX_SYMBOLS * MAX_SNAPSHOTS_PER_SYMBOL
  });

  for (const row of rows) {
    const symbol = String(row.symbol || '').trim();
    const timestamp = row.capturedAt instanceof Date
      ? row.capturedAt.getTime()
      : new Date(row.capturedAt).getTime();
    const lastPrice = finite(row.lastPrice);
    const realBuyVolume = finite(row.realBuyVolume);
    const realSellVolume = finite(row.realSellVolume);
    const tradedVolume = finite(row.tradedVolume);
    const bestSellPrice = finite(row.bestSellPrice);
    const bestSellVolume = finite(row.bestSellVolume);
    const bestBuyPrice = finite(row.bestBuyPrice);
    const bestBuyVolume = finite(row.bestBuyVolume);
    if (!symbol || !Number.isFinite(timestamp) || timestamp > now ||
        now - timestamp > MAX_HISTORY_AGE_MS || !(lastPrice > 0) ||
        realBuyVolume === null || realSellVolume === null ||
        realBuyVolume < 0 || realSellVolume < 0 ||
        realBuyVolume + realSellVolume <= 0) continue;
    const history = histories.get(symbol) || [];
    history.push({ timestamp, lastPrice, realBuyVolume, realSellVolume,
      ...(tradedVolume !== null ? { tradedVolume } : {}),
      ...(bestSellPrice !== null ? { bestSellPrice } : {}),
      ...(bestSellVolume !== null ? { bestSellVolume } : {}),
      ...(bestBuyPrice !== null ? { bestBuyPrice } : {}),
      ...(bestBuyVolume !== null ? { bestBuyVolume } : {})
    });
    histories.set(symbol, history);
  }

  for (const [symbol, history] of histories) {
    history.sort((a, b) => a.timestamp - b.timestamp);
    while (history.length > MAX_SNAPSHOTS_PER_SYMBOL) history.shift();
    histories.set(symbol, history);
    restoredSnapshotCount += history.length;
  }

  await prisma.scalpingSnapshotHistory.deleteMany({
    where: { OR: [{ marketDate: { not: marketDate } }, { capturedAt: { lt: cutoff } }] }
  });

  initialized = true;
  persistenceMode = 'sql-server';
  return getSnapshotHistoryStatus(now);
}

async function recordMarketSnapshot(symbols, timestamp = Date.now(), date = new Date(timestamp), prisma) {
  if (!Array.isArray(symbols) || !Number.isFinite(timestamp)) {
    return { recorded: 0, rejected: 0, symbolCount: histories.size };
  }
  if (!initialized || activeMarketDate !== marketDateKey(date)) {
    await initializeSnapshotHistory(prisma, timestamp);
  }
  const persistent = requireModel(prisma);
  resetForMarketDate(date);

  let recorded = 0;
  let rejected = 0;
  const rejectionReasons = {};
  const rejectedSamples = [];
  const pending = [];
  const seenSymbols = new Set();
  const reject = (reason, sample) => {
    rejected += 1;
    rejectionReasons[reason] = (rejectionReasons[reason] || 0) + 1;
    if (rejectedSamples.length < 30) rejectedSamples.push(sample);
  };

  for (const item of symbols) {
    const symbol = String(item && item.symbol || '').trim();
    const lastPrice = finite(item && item.lastPrice);
    const realBuyVolume = finite(item && item.realBuyVolume);
    const realSellVolume = finite(item && item.realSellVolume);
    const tradedVolume = finite(item && item.volume);
    const sellLevels = item && item.orderBook && Array.isArray(item.orderBook.sell) ? item.orderBook.sell : [];
    const buyLevels = item && item.orderBook && Array.isArray(item.orderBook.buy) ? item.orderBook.buy : [];
    const bestSellPrice = finite(sellLevels[0] && sellLevels[0].price);
    const bestSellVolume = finite(sellLevels[0] && sellLevels[0].volume);
    const bestBuyPrice = finite(buyLevels[0] && buyLevels[0].price);
    const bestBuyVolume = finite(buyLevels[0] && buyLevels[0].volume);
    if (!symbol) { reject('MISSING_SYMBOL', { symbol: null }); continue; }
    if (!(lastPrice > 0)) { reject('INVALID_LAST_PRICE', { symbol, lastPrice: item && item.lastPrice }); continue; }
    if (realBuyVolume === null || realSellVolume === null) { reject('MISSING_REAL_FLOW_COUNTER', { symbol, realBuyVolume: item && item.realBuyVolume, realSellVolume: item && item.realSellVolume }); continue; }
    if (realBuyVolume < 0 || realSellVolume < 0) { reject('NEGATIVE_REAL_FLOW_COUNTER', { symbol, realBuyVolume, realSellVolume }); continue; }
    if (realBuyVolume + realSellVolume <= 0) { reject('ZERO_REAL_FLOW_COUNTERS', { symbol, realBuyVolume, realSellVolume }); continue; }
    if (seenSymbols.has(symbol)) { reject('DUPLICATE_SYMBOL_IN_SNAPSHOT', { symbol }); continue; }
    seenSymbols.add(symbol);

    const history = histories.get(symbol) || [];
    const previous = history[history.length - 1];
    if (previous && timestamp <= previous.timestamp) {
      reject('DUPLICATE_OR_OLDER_TIMESTAMP', { symbol, timestamp, previousTimestamp: previous.timestamp });
      continue;
    }
    pending.push({ symbol, marketDate: sqlDate(activeMarketDate), capturedAt: new Date(timestamp), lastPrice, realBuyVolume, realSellVolume, tradedVolume, bestSellPrice, bestSellVolume, bestBuyPrice, bestBuyVolume });
  }

  if (pending.length && persistent) {
    try {
      await prisma.scalpingSnapshotHistory.createMany({ data: pending });
    } catch (error) {
      // A concurrent worker may have inserted the same unique key. Retry only
      // rows not already present; any unrelated database failure remains fatal.
      const existing = await prisma.scalpingSnapshotHistory.findMany({
        where: {
          marketDate: sqlDate(activeMarketDate),
          capturedAt: new Date(timestamp),
          symbol: { in: pending.map(row => row.symbol) }
        },
        select: { symbol: true }
      });
      const existingSymbols = new Set(existing.map(row => row.symbol));
      const missing = pending.filter(row => !existingSymbols.has(row.symbol));
      if (missing.length) await prisma.scalpingSnapshotHistory.createMany({ data: missing });
    }
  }

  // In production this point is reached only after SQL Server acknowledges the batch.
  // The test-only adapter intentionally keeps the historical in-memory behavior.
  if (pending.length) {
    for (const row of pending) {
      const history = histories.get(row.symbol) || [];
      const previous = history[history.length - 1];
      if (previous && timestamp <= previous.timestamp) {
        reject('DUPLICATE_OR_OLDER_TIMESTAMP', { symbol: row.symbol, timestamp, previousTimestamp: previous.timestamp });
        continue;
      }
      history.push({ timestamp, lastPrice: row.lastPrice, realBuyVolume: row.realBuyVolume, realSellVolume: row.realSellVolume,
        ...(row.tradedVolume !== null ? { tradedVolume: row.tradedVolume } : {}),
        ...(row.bestSellPrice !== null ? { bestSellPrice: row.bestSellPrice } : {}),
        ...(row.bestSellVolume !== null ? { bestSellVolume: row.bestSellVolume } : {}),
        ...(row.bestBuyPrice !== null ? { bestBuyPrice: row.bestBuyPrice } : {}),
        ...(row.bestBuyVolume !== null ? { bestBuyVolume: row.bestBuyVolume } : {})
      });
      while (history.length > MAX_SNAPSHOTS_PER_SYMBOL) history.shift();
      while (history.length && timestamp - history[0].timestamp > MAX_HISTORY_AGE_MS) history.shift();
      histories.set(row.symbol, history);
      recorded += 1;
    }
  }

  while (histories.size > MAX_SYMBOLS) {
    const oldestSymbol = histories.keys().next().value;
    histories.delete(oldestSymbol);
  }

  if (persistent) {
    await prisma.scalpingSnapshotHistory.deleteMany({
      where: {
        OR: [
          { marketDate: { not: sqlDate(activeMarketDate) } },
          { capturedAt: { lt: new Date(timestamp - MAX_HISTORY_AGE_MS) } }
        ]
      }
    });
  }

  return { recorded, rejected, rejectionReasons, rejectedSamples, symbolCount: histories.size };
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
    persistence: persistenceMode,
    initialized,
    restoredSnapshotCount,
    restartBehavior: 'restores-fresh-current-market-day-history'
  };
}

function clearSnapshotHistory() {
  histories.clear();
  activeMarketDate = null;
  initialized = false;
  restoredSnapshotCount = 0;
  persistenceMode = 'uninitialized';
}

module.exports = {
  MAX_SNAPSHOTS_PER_SYMBOL,
  MAX_SYMBOLS,
  MAX_HISTORY_AGE_MS,
  initializeSnapshotHistory,
  recordMarketSnapshot,
  getSymbolSnapshots,
  getSnapshotHistoryStatus,
  resetForMarketDate,
  clearSnapshotHistory
};
