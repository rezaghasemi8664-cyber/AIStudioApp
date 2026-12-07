'use strict';

const SWING_LOOKBACK_SESSIONS = 20;
const INDEX_HISTORY_QUERY_LIMIT = 3000;
const MAX_INTRADAY_INDEX_AGE_MS = 5 * 60 * 1000;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function dateKey(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
  const text = String(value || '');
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

function indexCloseByDate(snapshots) {
  const sorted = (Array.isArray(snapshots) ? snapshots : []).slice().sort((a, b) => {
    const day = String(dateKey(b.marketDate) || '').localeCompare(String(dateKey(a.marketDate) || ''));
    if (day !== 0) return day;
    return new Date(b.capturedAt || 0).getTime() - new Date(a.capturedAt || 0).getTime();
  });
  const result = new Map();
  for (const row of sorted) {
    const day = dateKey(row && row.marketDate);
    const value = finite(row && row.overallIndex);
    if (day && value > 0 && !result.has(day)) result.set(day, value);
  }
  return result;
}

function relativeStrength(stockReturnPct, marketReturnPct, sessions) {
  if (![stockReturnPct, marketReturnPct].every(Number.isFinite)) return null;
  return {
    relativeStrengthPct: Number((stockReturnPct - marketReturnPct).toFixed(4)),
    stockReturnPct: Number(stockReturnPct.toFixed(4)),
    marketReturnPct: Number(marketReturnPct.toFixed(4)),
    sessions
  };
}

function calculateIntradayRelativeStrength(item, snapshots, marketDate, now = Date.now(), onReject = () => {}) {
  const today = dateKey(marketDate);
  const lastPrice = finite(item && item.lastPrice);
  const yesterday = finite(item && item.yesterday);
  if (!today || !(lastPrice > 0) || !(yesterday > 0)) { onReject('INVALID_STOCK_OR_MARKET_DATE_INPUT'); return null; }

  const indexes = indexCloseByDate(snapshots);
  const currentRows = (Array.isArray(snapshots) ? snapshots : [])
    .filter(row => dateKey(row && row.marketDate) === today)
    .slice()
    .sort((a, b) => new Date(b.capturedAt || 0).getTime() - new Date(a.capturedAt || 0).getTime());
  const latestCurrent = currentRows[0];
  const capturedAt = latestCurrent ? new Date(latestCurrent.capturedAt).getTime() : NaN;
  const ageMs = Number(now) - capturedAt;
  if (!Number.isFinite(capturedAt)) { onReject('CURRENT_INDEX_SNAPSHOT_MISSING'); return null; }
  if (ageMs < -30000) { onReject('CURRENT_INDEX_SNAPSHOT_FROM_FUTURE'); return null; }
  if (ageMs > MAX_INTRADAY_INDEX_AGE_MS) { onReject('CURRENT_INDEX_SNAPSHOT_STALE'); return null; }
  const currentIndex = finite(latestCurrent && latestCurrent.overallIndex);
  const previousDays = Array.from(indexes.keys()).filter(day => day < today).sort().reverse();
  const previousIndex = previousDays.length ? indexes.get(previousDays[0]) : null;
  if (!(currentIndex > 0)) { onReject('CURRENT_INDEX_VALUE_INVALID'); return null; }
  if (!(previousIndex > 0)) { onReject('PREVIOUS_SESSION_INDEX_MISSING'); return null; }

  const stockReturn = (lastPrice / yesterday - 1) * 100;
  const marketReturn = (currentIndex / previousIndex - 1) * 100;
  return relativeStrength(stockReturn, marketReturn, 1);
}

function calculateSwingRelativeStrength(candles, snapshots, marketDate, lookback = SWING_LOOKBACK_SESSIONS) {
  const cutoff = dateKey(marketDate);
  if (!cutoff || !Array.isArray(candles)) return null;

  const stockByDate = new Map();
  for (const candle of candles) {
    const day = dateKey(candle && candle.date);
    const close = finite(candle && candle.close);
    if (day && day < cutoff && close > 0) stockByDate.set(day, close);
  }
  const indexByDate = indexCloseByDate(snapshots);
  const commonDays = Array.from(stockByDate.keys())
    .filter(day => indexByDate.has(day))
    .sort();
  const requiredPoints = Math.max(2, Number(lookback) + 1);
  if (commonDays.length < requiredPoints) return null;

  const aligned = commonDays.slice(-requiredPoints);
  const firstDay = aligned[0];
  const lastDay = aligned[aligned.length - 1];
  const stockReturn = (stockByDate.get(lastDay) / stockByDate.get(firstDay) - 1) * 100;
  const marketReturn = (indexByDate.get(lastDay) / indexByDate.get(firstDay) - 1) * 100;
  return relativeStrength(stockReturn, marketReturn, aligned.length - 1);
}

async function loadMarketIndexSnapshots(prisma, marketDate) {
  if (!prisma || !prisma.marketIndexIntradaySnapshot ||
      typeof prisma.marketIndexIntradaySnapshot.findMany !== 'function') return [];
  try {
    return await prisma.marketIndexIntradaySnapshot.findMany({
      where: { marketDate: { lte: marketDate } },
      orderBy: [{ marketDate: 'desc' }, { capturedAt: 'desc' }],
      take: INDEX_HISTORY_QUERY_LIMIT,
      select: { marketDate: true, capturedAt: true, overallIndex: true }
    });
  } catch (error) {
    console.warn('[SCALPING RELATIVE STRENGTH] Market index history unavailable:', error.message);
    return [];
  }
}

module.exports = {
  SWING_LOOKBACK_SESSIONS,
  INDEX_HISTORY_QUERY_LIMIT,
  MAX_INTRADAY_INDEX_AGE_MS,
  calculateIntradayRelativeStrength,
  calculateSwingRelativeStrength,
  loadMarketIndexSnapshots
};
