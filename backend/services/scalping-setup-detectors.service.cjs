'use strict';

// Fail-closed setup detection. This module deliberately requires explicit
// intraday snapshot history; a single AllSymbols row is not confirmation.
const MIN_INTRADAY_SNAPSHOTS = 3;
const MAX_INTRADAY_WINDOW_MS = 6 * 60 * 1000;
const MAX_SNAPSHOT_AGE_MS = 150 * 1000;

function n(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function validCandle(candle) {
  if (!candle) return false;
  const open = n(candle.open), high = n(candle.high), low = n(candle.low), close = n(candle.close);
  return [open, high, low, close].every(Number.isFinite) &&
    low > 0 && high >= low && open >= low && open <= high && close >= low && close <= high;
}

function levelsAreValid(levels) {
  return levels && n(levels.entryPrice) > 0 && n(levels.targetPrice) > 0 &&
    n(levels.stopLossPrice) > 0;
}

function confirmedSetup(pattern, levels, evidence) {
  if (!levelsAreValid(levels)) return null;
  return {
    ...levels,
    pattern,
    confirmed: true,
    confirmation: evidence
  };
}

function prepareSnapshots(snapshots, now = Date.now()) {
  if (!Array.isArray(snapshots) || snapshots.length < MIN_INTRADAY_SNAPSHOTS) return null;
  const rows = snapshots.map(row => ({
    ...row,
    timestampMs: typeof row.timestamp === 'number' ? row.timestamp :
      (typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN),
    price: n(row.lastPrice),
    flow: n(row.realNetRatio)
  })).sort((a, b) => a.timestampMs - b.timestampMs);
  if (rows.some(row => !Number.isFinite(row.timestampMs) || !(row.price > 0) || row.flow === null)) return null;
  const recent = rows.slice(-MIN_INTRADAY_SNAPSHOTS);
  if (now - recent[recent.length - 1].timestampMs > MAX_SNAPSHOT_AGE_MS) return null;
  if (recent[0].timestampMs < now - MAX_INTRADAY_WINDOW_MS) return null;
  for (let i = 1; i < recent.length; i += 1) {
    const gap = recent[i].timestampMs - recent[i - 1].timestampMs;
    if (gap <= 0 || gap > MAX_SNAPSHOT_AGE_MS) return null;
  }
  return recent;
}

function detectIntradaySetup({ snapshots, candles, priceLevels, now = Date.now() } = {}) {
  if (!Array.isArray(candles) || candles.length < 15 || !candles.every(validCandle)) return null;
  const rows = prepareSnapshots(snapshots, now);
  if (!rows) return null;
  const recentCandles = candles.slice(-5);
  const support = Math.min(...recentCandles.map(c => n(c.low)));
  const resistance = Math.max(...recentCandles.map(c => n(c.high)));
  const first = rows[0], middle = rows[1], last = rows[2];
  const positiveFlow = rows.every(row => row.flow > 0);
  if (!positiveFlow) return null;

  // A pullback must be followed by a reclaim across sequential fresh snapshots.
  if (middle.price < first.price && last.price > middle.price && last.price > first.price) {
    const setup = confirmedSetup('PULLBACK_REVERSAL', priceLevels, {
      snapshots: rows.length, pattern: 'pullback-reclaim', support
    });
    if (setup) return setup;
  }

  // Breakout confirmation requires two snapshots above the prior resistance.
  if (first.price <= resistance && middle.price > resistance && last.price > resistance && last.price >= middle.price) {
    const setup = confirmedSetup('RESISTANCE_BREAKOUT', priceLevels, {
      snapshots: rows.length, pattern: 'two-snapshot-resistance-break'
    });
    if (setup) return setup;
  }

  // Support rebound requires a touch/near-touch followed by a two-step recovery.
  if (first.price <= support * 1.005 && middle.price > first.price && last.price > middle.price && last.price > support) {
    const setup = confirmedSetup('SUPPORT_REBOUND', priceLevels, {
      snapshots: rows.length, pattern: 'support-touch-recovery', support
    });
    if (setup) return setup;
  }
  return null;
}

function detectSwingSetups({ candles, priceLevels, averageVolume20d } = {}) {
  if (!Array.isArray(candles) || candles.length < 50 || !candles.every(validCandle)) return null;
  if (!levelsAreValid(priceLevels)) return null;
  const rows = candles.slice(-51);
  const latest = rows[rows.length - 1];
  const previous = rows[rows.length - 2];
  const priorHigh = Math.max(...rows.slice(-6, -1).map(c => n(c.high)));
  const support = Math.min(...rows.slice(-6, -1).map(c => n(c.low)));
  const avgVolume = n(averageVolume20d);
  const latestVolume = n(latest.volume);

  // Resistance breakout has priority over generic continuation because it is
  // the more specific pattern and also requires a relative-volume expansion.
  if (n(latest.close) > priorHigh && n(latest.close) > n(latest.open) &&
      avgVolume > 0 && latestVolume !== null && latestVolume >= avgVolume * 1.5) {
    return confirmedSetup('RESISTANCE_BREAKOUT', priceLevels, {
      pattern: 'daily-close-volume-breakout', priorHigh, relativeVolume: latestVolume / avgVolume
    });
  }

  // Trend-following: close confirms continuation beyond the preceding candle high.
  if (n(latest.close) > n(previous.high) && n(latest.close) > n(latest.open)) {
    return confirmedSetup('TREND_FOLLOWING', priceLevels, {
      pattern: 'daily-close-continuation', close: n(latest.close)
    });
  }

  // Trend pullback: a pullback into nearby support closes bullish above the prior close.
  if (n(latest.low) <= support * 1.015 &&
      n(latest.close) > n(latest.open) &&
      n(latest.close) > n(previous.close)) {
    return confirmedSetup('TREND_PULLBACK', priceLevels, {
      pattern: 'support-pullback-reclaim', support
    });
  }

  // Resistance breakout requires a confirmed close and relative volume expansion.
  if (n(latest.close) > priorHigh && n(latest.close) > n(latest.open) &&
      avgVolume > 0 && latestVolume !== null && latestVolume >= avgVolume * 1.5) {
    return confirmedSetup('RESISTANCE_BREAKOUT', priceLevels, {
      pattern: 'daily-close-volume-breakout', priorHigh, relativeVolume: latestVolume / avgVolume
    });
  }
  return null;
}

module.exports = {
  MIN_INTRADAY_SNAPSHOTS,
  MAX_INTRADAY_WINDOW_MS,
  MAX_SNAPSHOT_AGE_MS,
  detectIntradaySetup,
  detectSwingSetups
};
