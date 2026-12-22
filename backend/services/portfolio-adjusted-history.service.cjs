'use strict';

const {
  parseMarketHistoryDate,
  isUsableMarketSymbol,
  isValidDailyCandle
} = require('./market-daily-history.service.cjs');
const allSymbolsSnapshotService = require('./allSymbolsSnapshot.service.cjs');
const centralMarketCache = require('./centralMarketCache.service.cjs');
const { getTehranDateOnly } = require('./portfolio-history-backfill.service.cjs');

const LOOKBACK_DAYS = 365;
const MIN_HISTORY_DATE = new Date(Date.UTC(1900, 0, 1));
const inFlight = new Map();

function subtractDays(date, days) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() - days);
  return result;
}

function getTehranMinuteOfDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour || 0) * 60 + Number(values.minute || 0);
}

function isAfterTehranMarketClose(now = new Date()) {
  return getTehranMinuteOfDay(now) >= 19 * 60;
}

function isAdjustedHistoryWindowOpen(now = new Date()) {
  const minute = getTehranMinuteOfDay(now);
  return minute >= (19 * 60 + 30) && minute < 23 * 60;
}

function normalizeAdjustedCandle(source, symbol, startDate = MIN_HISTORY_DATE, marketDate = new Date(), includeMarketDate = false) {
  if (!source) return null;
  const date = parseMarketHistoryDate(
    source.date ?? source.d ?? source.tradeDate ?? source.jalaliDate ?? source.timestamp
  );
  if (!date || date < startDate || (includeMarketDate ? date > marketDate : date >= marketDate)) return null;

  const candle = {
    open: Number(source.open ?? source.pf),
    high: Number(source.high ?? source.pmax),
    low: Number(source.low ?? source.pmin),
    close: Number(source.close ?? source.pc ?? source.lastClosePrice)
  };
  if (!isValidDailyCandle(candle)) return null;
  return { symbol, date, ...candle };
}

function mapAdjustedResponse(response, symbol, marketDate, includeMarketDate) {
  if (!Array.isArray(response && response.data)) {
    throw new Error('INVALID_ADJUSTED_BRS_RESPONSE');
  }
  const byDate = new Map();
  for (const source of response.data) {
    const candle = normalizeAdjustedCandle(source, symbol, MIN_HISTORY_DATE, marketDate, includeMarketDate);
    if (candle) byDate.set(candle.date.toISOString(), candle);
  }
  const candles = Array.from(byDate.values()).sort((a, b) => a.date - b.date);
  if (!candles.length) throw new Error('NO_VALID_ADJUSTED_CANDLES');
  return candles;
}

async function readAdjustedRows(prisma, symbol, startDate, marketDate, includeMarketDate = false) {
  return prisma.marketDailyAdjusted.findMany({
    where: { symbol, date: { gte: startDate, ...(includeMarketDate ? { lte: marketDate } : { lt: marketDate }) } },
    orderBy: { date: 'asc' },
    select: { date: true, open: true, high: true, low: true, close: true }
  });
}

function hasMarketDateCoverage(state, marketDate) {
  if (!state || !state.newestDate || !marketDate) return false;
  const newest = new Date(state.newestDate);
  return Number.isFinite(newest.getTime()) && newest.getTime() >= marketDate.getTime();
}

function syncStateData(symbol, marketDate, status, rows, successful = false, lastError = null) {
  const dates = rows.map(row => row.date instanceof Date ? row.date : new Date(row.date))
    .filter(date => Number.isFinite(date.getTime()))
    .sort((a, b) => a - b);
  const now = new Date();
  return {
    symbol,
    status,
    lastAttemptMarketDate: marketDate,
    oldestDate: dates[0] || null,
    newestDate: dates.length ? dates[dates.length - 1] : null,
    candleCount: rows.length,
    lastError: lastError ? String(lastError).slice(0, 1000) : null,
    lastAttemptAt: now,
    ...(successful ? { lastSuccessfulAt: now } : {})
  };
}

async function writeSyncState(prisma, symbol, marketDate, status, rows, successful = false, lastError = null) {
  const data = syncStateData(symbol, marketDate, status, rows, successful, lastError);
  await prisma.marketDailyAdjustedSync.upsert({
    where: { symbol },
    create: data,
    update: data
  });
}

async function stagePortfolioAdjustedSymbol({ prisma, brsService, symbol, marketDate = getTehranDateOnly(), includeMarketDate = false }) {
  const normalizedSymbol = String(symbol || '').trim().toUpperCase();
  if (!isUsableMarketSymbol(normalizedSymbol)) {
    return { symbol: normalizedSymbol, status: 'INVALID_SYMBOL', candles: 0 };
  }
  if (!brsService || typeof brsService.getAdjustedDailyCandlestick !== 'function') {
    throw new Error('brsService.getAdjustedDailyCandlestick is required');
  }

  const state = await prisma.marketDailyAdjustedSync.findUnique({ where: { symbol: normalizedSymbol } });
  if (state && state.lastAttemptMarketDate &&
      new Date(state.lastAttemptMarketDate).getTime() === marketDate.getTime() &&
      (state.status === 'STAGED' || state.status === 'COMPLETE') &&
      (!includeMarketDate || hasMarketDateCoverage(state, marketDate))) {
    return { symbol: normalizedSymbol, status: state.status, candles: state.candleCount || 0, skipped: true };
  }

  try {
    const response = await brsService.getAdjustedDailyCandlestick(normalizedSymbol, 0, { strict: true, cache: false });
    const candles = mapAdjustedResponse(response, normalizedSymbol, marketDate, includeMarketDate);
    const stageRows = candles.map(candle => ({ runDate: marketDate, ...candle }));
    const stateData = syncStateData(normalizedSymbol, marketDate, 'STAGED', candles, false);

    // Stage first. The active history is untouched until a whole market pass
    // succeeds or the 23:00 cutoff is reached.
    await prisma.$transaction(async tx => {
      await tx.marketDailyAdjustedStage.deleteMany({
        where: { runDate: marketDate, symbol: normalizedSymbol }
      });
      await tx.marketDailyAdjustedStage.createMany({ data: stageRows });
      await tx.marketDailyAdjustedSync.upsert({
        where: { symbol: normalizedSymbol },
        create: stateData,
        update: stateData
      });
    }, { maxWait: 10000, timeout: 30000 });
    return { symbol: normalizedSymbol, status: 'STAGED', candles: candles.length };
  } catch (error) {
    const existingRows = await prisma.marketDailyAdjusted.findMany({
      where: { symbol: normalizedSymbol },
      orderBy: { date: 'asc' },
      select: { date: true }
    }).catch(() => []);
    const reason = String(error && error.message ? error.message : error || 'UNKNOWN_ADJUSTED_HISTORY_ERROR').slice(0, 1000);
    await writeSyncState(prisma, normalizedSymbol, marketDate, 'FAILED', existingRows, false, reason);
    console.error('[PORTFOLIO ADJUSTED HISTORY] Symbol staging failed:', JSON.stringify({
      symbol: normalizedSymbol,
      marketDate: marketDate.toISOString().slice(0, 10),
      errorName: error && error.name ? error.name : 'Error',
      errorCode: error && error.code ? String(error.code) : null,
      reason
    }));
    return { symbol: normalizedSymbol, status: 'FAILED', reason, candles: 0 };
  }
}

async function commitStagedSymbol(prisma, symbol, runDate, requireMarketDateCandle = false) {
  const stagedRows = await prisma.marketDailyAdjustedStage.findMany({
    where: { symbol, runDate },
    orderBy: { date: 'asc' },
    select: { symbol: true, date: true, open: true, high: true, low: true, close: true }
  });
  if (!stagedRows.length) return { symbol, status: 'NO_STAGED_DATA', candles: 0 };

  const dates = stagedRows.map(row => row.date instanceof Date ? row.date : new Date(row.date))
    .filter(date => Number.isFinite(date.getTime()))
    .sort((a, b) => a - b);
  if (dates.length !== stagedRows.length || dates.some((date, index) => index > 0 && date.getTime() === dates[index - 1].getTime())) {
    throw new Error('INCOMPLETE_STAGED_ADJUSTED_HISTORY: invalid or duplicate candle dates');
  }

  // Reject snapshots that regress the last known-good row count or date range.
  // This guard runs before the delete, so incomplete provider responses cannot
  // erase the active history for this symbol.
  const activeSummary = await prisma.marketDailyAdjusted.aggregate({
    where: { symbol },
    _count: { _all: true },
    _min: { date: true },
    _max: { date: true }
  });
  const activeCount = Number(activeSummary?._count?._all || 0);
  const activeOldest = activeSummary?._min?.date ? new Date(activeSummary._min.date) : null;
  const activeNewest = activeSummary?._max?.date ? new Date(activeSummary._max.date) : null;
  const stagedOldest = dates[0] || null;
  const stagedNewest = dates.length ? dates[dates.length - 1] : null;
  const regressesCoverage = activeCount > 0 && (
    stagedRows.length < activeCount ||
    (activeOldest && stagedOldest && stagedOldest > activeOldest) ||
    (activeNewest && stagedNewest && stagedNewest < activeNewest)
  );

  const missesExpectedMarketDate = requireMarketDateCandle &&
    (!stagedNewest || stagedNewest.getTime() < runDate.getTime());

  if (regressesCoverage || missesExpectedMarketDate) {
    const now = new Date();
    await prisma.$transaction(async tx => {
      await tx.marketDailyAdjustedStage.deleteMany({ where: { symbol, runDate } });
      await tx.marketDailyAdjustedSync.upsert({
        where: { symbol },
        create: {
          symbol, status: 'FAILED', lastAttemptMarketDate: runDate,
          oldestDate: activeOldest, newestDate: activeNewest, candleCount: activeCount,
          lastError: missesExpectedMarketDate
            ? 'INCOMPLETE_STAGED_ADJUSTED_HISTORY: latest adjusted candle is older than the expected market date'
            : 'INCOMPLETE_STAGED_ADJUSTED_HISTORY: staged snapshot regresses active history coverage',
          lastAttemptAt: now
        },
        update: {
          status: 'FAILED', lastAttemptMarketDate: runDate,
          oldestDate: activeOldest, newestDate: activeNewest, candleCount: activeCount,
          lastError: missesExpectedMarketDate
            ? 'INCOMPLETE_STAGED_ADJUSTED_HISTORY: latest adjusted candle is older than the expected market date'
            : 'INCOMPLETE_STAGED_ADJUSTED_HISTORY: staged snapshot regresses active history coverage',
          lastAttemptAt: now
        }
      });
    }, { maxWait: 10000, timeout: 30000 });
    return { symbol, status: 'INCOMPLETE', candles: stagedRows.length, preservedCandles: activeCount };
  }

  const stateData = {
    ...syncStateData(symbol, runDate, 'COMPLETE', stagedRows, true),
    oldestDate: stagedOldest,
    newestDate: stagedNewest
  };

  // Delete-and-replace is atomic per symbol. A failed insert rolls back the
  // delete, so the last known-good active history remains available.
  await prisma.$transaction(async tx => {
    await tx.marketDailyAdjusted.deleteMany({ where: { symbol } });
    await tx.marketDailyAdjusted.createMany({
      data: stagedRows.map(row => ({
        symbol: row.symbol, date: row.date,
        open: row.open, high: row.high, low: row.low, close: row.close
      }))
    });
    await tx.marketDailyAdjustedStage.deleteMany({ where: { symbol, runDate } });
    await tx.marketDailyAdjustedSync.upsert({
      where: { symbol },
      create: stateData,
      update: stateData
    });
  }, { maxWait: 10000, timeout: 60000 });
  // Adjusted history is cached separately from raw technical candles.
  // Invalidate only this symbol so analyses immediately read committed rows.
  centralMarketCache.invalidatePrefix('market:adjusted-history:' + String(symbol).trim() + ':');
  return { symbol, status: 'COMPLETE', candles: stagedRows.length };
}

async function commitStagedForDate(prisma, runDate, requireMarketDateCandle = false) {
  const states = await prisma.marketDailyAdjustedSync.findMany({
    where: { status: 'STAGED', lastAttemptMarketDate: runDate },
    select: { symbol: true }
  });
  const results = [];
  for (const item of states) {
    try {
      results.push(await commitStagedSymbol(prisma, item.symbol, runDate, requireMarketDateCandle));
    } catch (error) {
      results.push({ symbol: item.symbol, status: 'COMMIT_FAILED', reason: error.message });
    }
  }
  return results;
}

async function commitPreviousStagedRuns(prisma, marketDate) {
  const states = await prisma.marketDailyAdjustedSync.findMany({
    where: { status: 'STAGED', lastAttemptMarketDate: { lt: marketDate } },
    select: { symbol: true, lastAttemptMarketDate: true }
  });
  const groups = new Map();
  for (const item of states) {
    const key = new Date(item.lastAttemptMarketDate).toISOString().slice(0, 10);
    if (!groups.has(key)) groups.set(key, { date: item.lastAttemptMarketDate, symbols: [] });
    groups.get(key).symbols.push(item.symbol);
  }
  const results = [];
  for (const group of groups.values()) {
    for (const symbol of group.symbols) {
      try { results.push(await commitStagedSymbol(prisma, symbol, group.date)); }
      catch (error) { results.push({ symbol, status: 'COMMIT_FAILED', reason: error.message }); }
    }
  }
  return results;
}

async function getPortfolioAdjustedHistory({ prisma, symbol, now = new Date() }) {
  const key = String(symbol || '').trim().toUpperCase();
  if (!isUsableMarketSymbol(key)) return [];
  const pending = inFlight.get(key);
  if (pending) return pending;

  // Read-only request path: tab entry never triggers a BRS request.
  const load = (async () => {
    const marketDate = getTehranDateOnly(now);
    const startDate = subtractDays(marketDate, LOOKBACK_DAYS);
    const includeMarketDate = isAfterTehranMarketClose(now);
    const rows = await readAdjustedRows(prisma, key, startDate, marketDate, includeMarketDate);
    return rows.map(row => ({
      date: (row.date instanceof Date ? row.date : new Date(row.date)).toISOString().slice(0, 10),
      close: Number(row.close)
    })).filter(point => Number.isFinite(point.close) && point.close > 0);
  })().finally(() => {
    if (inFlight.get(key) === load) inFlight.delete(key);
  });
  inFlight.set(key, load);
  return load;
}

async function resolveTargetSymbols(prisma, suppliedSymbols) {
  let symbols;
  if (Array.isArray(suppliedSymbols)) {
    symbols = suppliedSymbols;
  } else {
    const snapshot = await allSymbolsSnapshotService.getSnapshot();
    if (!snapshot || snapshot.status !== 'FOUND' || !Array.isArray(snapshot.symbols) ||
        snapshot.symbolCount !== snapshot.symbols.length) {
      throw new Error('A valid active all-symbols MarketSnapshot is required');
    }
    symbols = snapshot.symbols.map(item => item && (item.symbol || item.l18));
  }

  const active = new Set(symbols.map(value => String(value || '').trim().toUpperCase()).filter(isUsableMarketSymbol));
  // Retry previous failed symbols even if they have since left the active snapshot.
  const failed = await prisma.marketDailyAdjustedSync.findMany({
    where: { status: { in: ['FAILED', 'PARTIAL'] } },
    select: { symbol: true }
  });
  for (const item of failed) {
    const symbol = String(item.symbol || '').trim().toUpperCase();
    if (isUsableMarketSymbol(symbol)) active.add(symbol);
  }
  return Array.from(active).sort();
}

async function runPortfolioAdjustedHistoryRefresh({ prisma, brsService, now = new Date(), symbols: suppliedSymbols, onProgress }) {
  const marketDate = getTehranDateOnly(now);
  const minuteOfDay = getTehranMinuteOfDay(now);
  const canFetch = minuteOfDay >= (19 * 60 + 30) && minuteOfDay < 23 * 60;
  const targetSymbols = await resolveTargetSymbols(prisma, suppliedSymbols);

  // Recover staged successful symbols from a previous process interruption
  // before beginning today's batch. Symbols outside the active snapshot remain.
  const recovered = await commitPreviousStagedRuns(prisma, marketDate);
  const results = [];
  let completed = 0;

  if (canFetch) {
    for (const symbol of targetSymbols) {
      if (getTehranMinuteOfDay(new Date()) >= 23 * 60) break;
      const state = await prisma.marketDailyAdjustedSync.findUnique({ where: { symbol } });
      const requireMarketDateCandle = isAfterTehranMarketClose(now);
      if (state && state.lastAttemptMarketDate &&
          new Date(state.lastAttemptMarketDate).getTime() === marketDate.getTime() &&
          (state.status === 'STAGED' || state.status === 'COMPLETE') &&
          (!requireMarketDateCandle || hasMarketDateCoverage(state, marketDate))) {
        completed += 1;
        continue;
      }
      const result = await stagePortfolioAdjustedSymbol({
        prisma, brsService, symbol, marketDate,
        includeMarketDate: requireMarketDateCandle
      });
      results.push(result);
      completed += 1;
      if (typeof onProgress === 'function') {
        try { onProgress({ completed, total: targetSymbols.length, result }); } catch (_) {}
      }
    }
  }

  const states = await prisma.marketDailyAdjustedSync.findMany({
    where: { symbol: { in: targetSymbols } },
    select: { symbol: true, status: true, lastAttemptMarketDate: true, newestDate: true }
  });
  const stateBySymbol = new Map(states.map(item => [item.symbol, item]));
  const requireMarketDateCandle = isAfterTehranMarketClose(now);
  const allStaged = targetSymbols.every(symbol => {
    const state = stateBySymbol.get(symbol);
    return state && state.lastAttemptMarketDate &&
      new Date(state.lastAttemptMarketDate).getTime() === marketDate.getTime() &&
      (state.status === 'STAGED' || state.status === 'COMPLETE') &&
      (!requireMarketDateCandle || hasMarketDateCoverage(state, marketDate));
  });
  const cutoffReached = getTehranMinuteOfDay(new Date()) >= 23 * 60;
  const committed = (allStaged || cutoffReached)
    ? await commitStagedForDate(prisma, marketDate, requireMarketDateCandle)
    : [];

  return {
    marketDate: marketDate.toISOString().slice(0, 10),
    totalSymbols: targetSymbols.length,
    staged: states.filter(item => item.status === 'STAGED' && item.lastAttemptMarketDate &&
      new Date(item.lastAttemptMarketDate).getTime() === marketDate.getTime()).length,
    failed: states.filter(item => item.status === 'FAILED').length,
    allSymbolsReceived: allStaged,
    cutoffReached,
    recoveredPreviousRun: recovered.length,
    committed: committed.filter(item => item.status === 'COMPLETE').length,
    commitFailed: committed.filter(item => item.status === 'COMMIT_FAILED').length,
    results
  };
}

async function runPortfolioAdjustedHistoryBackfill(options) {
  return runPortfolioAdjustedHistoryRefresh(options);
}

module.exports = {
  normalizeAdjustedCandle,
  isAfterTehranMarketClose,
  isAdjustedHistoryWindowOpen,
  stagePortfolioAdjustedSymbol,
  commitStagedSymbol,
  syncPortfolioAdjustedSymbol: stagePortfolioAdjustedSymbol,
  getPortfolioAdjustedHistory,
  runPortfolioAdjustedHistoryBackfill,
  runPortfolioAdjustedHistoryRefresh
};
