'use strict';

// Fail-closed setup detection. Four cumulative snapshots produce three validated
// intervals; at least two must contain trades and aggregate net real flow must be positive.
const MIN_INTRADAY_SNAPSHOTS = 4;
// The market worker runs every two minutes. Allow up to one minute of
// scheduling/fetch jitter per interval and for the newest sample; four valid
// snapshots can therefore span up to 12 minutes (3 * 180s + 180s).
// Keep this window aligned with the snapshot-history retention period.
const MAX_INTRADAY_WINDOW_MS = 12 * 60 * 1000;
const MAX_SNAPSHOT_AGE_MS = 180 * 1000;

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

function confirmedSetup(pattern, levels, evidence, deferPriceLevels = false) {
  if (!deferPriceLevels && !levelsAreValid(levels)) return null;
  return {
    ...(levels || {}),
    pattern,
    confirmed: true,
    confirmation: evidence
  };
}

function prepareSnapshots(snapshots, now = Date.now(), onReject = () => {}) {
  if (!Array.isArray(snapshots)) { onReject('SNAPSHOT_HISTORY_UNAVAILABLE'); return null; }
  const ordered = snapshots.map(row => ({
    ...row,
    timestampMs: typeof row.timestamp === 'number' ? row.timestamp :
      (typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN),
    price: n(row.lastPrice),
    buy: n(row.realBuyVolume),
    sell: n(row.realSellVolume)
  })).filter(row => Number.isFinite(row.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);
  if (ordered.length < MIN_INTRADAY_SNAPSHOTS) { onReject('INSUFFICIENT_TIMESTAMPED_SNAPSHOTS'); return null; }
  const recent = ordered.slice(-MIN_INTRADAY_SNAPSHOTS);
  if (recent.some(row => !(row.price > 0))) { onReject('INVALID_RECENT_SNAPSHOT_PRICE'); return null; }
  if (recent.some(row => row.buy === null || row.sell === null || row.buy < 0 || row.sell < 0)) {
    onReject('INVALID_REAL_FLOW_COUNTERS'); return null;
  }
  if (now - recent[recent.length - 1].timestampMs > MAX_SNAPSHOT_AGE_MS) {
    onReject('STALE_RECENT_SNAPSHOTS'); return null;
  }
  if (recent[0].timestampMs < now - MAX_INTRADAY_WINDOW_MS) {
    onReject('SNAPSHOT_WINDOW_EXCEEDED'); return null;
  }
  for (let i = 1; i < recent.length; i += 1) {
    const gap = recent[i].timestampMs - recent[i - 1].timestampMs;
    if (gap <= 0 || gap > MAX_SNAPSHOT_AGE_MS) {
      onReject('SNAPSHOT_GAP_INVALID'); return null;
    }
  }

  // BRS AllSymbols volumes are cumulative session counters. Derive each
  // interval's net real flow from counter deltas, never from the daily total.
  for (let i = 1; i < recent.length; i += 1) {
    const buyDelta = recent[i].buy - recent[i - 1].buy;
    const sellDelta = recent[i].sell - recent[i - 1].sell;
    const intervalVolume = buyDelta + sellDelta;
    if (buyDelta < 0 || sellDelta < 0 || intervalVolume < 0) {
      onReject('INVALID_REAL_FLOW_COUNTER_DELTA'); return null;
    }
    recent[i].intervalBuyVolume = buyDelta;
    recent[i].intervalSellVolume = sellDelta;
    // Unchanged cumulative counters mean no trades in this interval, not a
    // counter reset. Keep it neutral; confirmation is based on at least two
    // traded intervals plus positive aggregate flow across the complete window.
    if (intervalVolume === 0) {
      recent[i].flow = 0;
      recent[i].neutralFlowInterval = true;
      continue;
    }
    recent[i].flow = (buyDelta - sellDelta) / intervalVolume;
  }
  const intervals = recent.slice(1);
  const positiveFlowIntervals = intervals.filter(row => row.flow > 0).length;
  const tradedFlowIntervals = intervals.filter(row => row.intervalBuyVolume + row.intervalSellVolume > 0).length;
  const totalBuy = intervals.reduce((sum, row) => sum + row.intervalBuyVolume, 0);
  const totalSell = intervals.reduce((sum, row) => sum + row.intervalSellVolume, 0);
  const totalFlowVolume = totalBuy + totalSell;
  const aggregateRealFlowRatio = totalFlowVolume > 0 ? (totalBuy - totalSell) / totalFlowVolume : null;

  // Require actual trading in at least two of the three intervals and a
  // positive volume-weighted net flow across the full window. This allows a
  // positive + negative + neutral sequence when its aggregate remains positive,
  // without accepting a lone traded interval or net selling pressure.
  if (tradedFlowIntervals < 2 || !(aggregateRealFlowRatio > 0)) {
    onReject('NON_POSITIVE_REAL_FLOW'); return null;
  }
  recent.positiveFlowIntervals = positiveFlowIntervals;
  recent.tradedFlowIntervals = tradedFlowIntervals;
  recent.neutralFlowIntervals = intervals.filter(row => row.neutralFlowInterval === true).length;
  recent.aggregateRealFlowRatio = aggregateRealFlowRatio;
  return recent;
}

function detectIntradaySetup({ snapshots, candles, priceLevels, now = Date.now(), deferPriceLevels = false, onReject = () => {} } = {}) {
  if (!Array.isArray(candles) || candles.length < 15 || !candles.every(validCandle)) return null;
  const rows = prepareSnapshots(snapshots, now, onReject);
  if (!rows) return null;
  const recentCandles = candles.slice(-5);
  const support = Math.min(...recentCandles.map(c => n(c.low)));
  const resistance = Math.max(...recentCandles.map(c => n(c.high)));
  // Keep the original three-point confirmed price-pattern rules, using the
  // three newest prices after validating all three independent flow intervals.
  const [first, middle, last] = rows.slice(-3);

  // A pullback must be followed by a reclaim across sequential fresh snapshots.
  if (middle.price < first.price && last.price > middle.price) {
    const setup = confirmedSetup('PULLBACK_REVERSAL', priceLevels, {
      snapshots: rows.length, positiveFlowIntervals: rows.positiveFlowIntervals, tradedFlowIntervals: rows.tradedFlowIntervals, neutralFlowIntervals: rows.neutralFlowIntervals, aggregateRealFlowRatio: rows.aggregateRealFlowRatio, reboundPct: Number(((last.price / Math.min(first.price, middle.price) - 1) * 100).toFixed(4)), pattern: 'pullback-reclaim', support
    }, deferPriceLevels);
    if (setup) return setup;
  }

  // Breakout confirmation requires two snapshots above the prior resistance.
  if (first.price <= resistance && middle.price > resistance && last.price > resistance && last.price >= middle.price) {
    const setup = confirmedSetup('RESISTANCE_BREAKOUT', priceLevels, {
      snapshots: rows.length, positiveFlowIntervals: rows.positiveFlowIntervals, tradedFlowIntervals: rows.tradedFlowIntervals, neutralFlowIntervals: rows.neutralFlowIntervals, aggregateRealFlowRatio: rows.aggregateRealFlowRatio, pattern: 'two-snapshot-resistance-break'
    }, deferPriceLevels);
    if (setup) return setup;
  }

  // Support rebound requires a touch/near-touch followed by a two-step recovery.
  if (first.price <= support * 1.005 && middle.price > first.price && last.price > middle.price && last.price > support) {
    const setup = confirmedSetup('SUPPORT_REBOUND', priceLevels, {
      snapshots: rows.length, positiveFlowIntervals: rows.positiveFlowIntervals, tradedFlowIntervals: rows.tradedFlowIntervals, neutralFlowIntervals: rows.neutralFlowIntervals, aggregateRealFlowRatio: rows.aggregateRealFlowRatio, pattern: 'support-touch-recovery', support
    }, deferPriceLevels);
    if (setup) return setup;
  }
  onReject('NO_CONFIRMED_PRICE_PATTERN');
  return null;
}

function detectSwingSetups({ candles, priceLevels, averageVolume20d, deferPriceLevels = false } = {}) {
  if (!Array.isArray(candles) || candles.length < 50 || !candles.every(validCandle)) return null;
  if (!deferPriceLevels && !levelsAreValid(priceLevels)) return null;
  const rows = candles.slice(-51);
  const latest = rows[rows.length - 1];
  const previous = rows[rows.length - 2];
  const priorHigh = Math.max(...rows.slice(-6, -1).map(c => n(c.high)));
  const support = Math.min(...rows.slice(-6, -1).map(c => n(c.low)));
  const avgVolume = n(averageVolume20d);
  const latestVolume = n(latest.volume);

  if (n(latest.close) > priorHigh && n(latest.close) > n(latest.open) &&
      avgVolume > 0 && latestVolume !== null && latestVolume >= avgVolume * 1.5) {
    return confirmedSetup('RESISTANCE_BREAKOUT', priceLevels, {
      pattern: 'daily-close-volume-breakout', priorHigh, relativeVolume: latestVolume / avgVolume
    }, deferPriceLevels);
  }

  if (n(latest.close) > n(previous.high) && n(latest.close) > n(latest.open)) {
    return confirmedSetup('TREND_FOLLOWING', priceLevels, {
      pattern: 'daily-close-continuation', close: n(latest.close)
    }, deferPriceLevels);
  }

  if (n(latest.low) <= support * 1.015 &&
      n(latest.close) > n(latest.open) &&
      n(latest.close) > n(previous.close)) {
    return confirmedSetup('TREND_PULLBACK', priceLevels, {
      pattern: 'support-pullback-reclaim', support
    }, deferPriceLevels);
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
