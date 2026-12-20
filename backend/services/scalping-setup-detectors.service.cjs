'use strict';

// Fail-closed setup detection. Four cumulative snapshots produce three validated
// intervals; at least two must contain trades. Price patterns apply recency-aware
// flow confirmation instead of requiring positive aggregate flow across the window.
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

  // Require activity in at least two intervals, but do not require positive
  // aggregate flow before a price pattern is even inspected. Early reversals
  // can begin while the full-window net flow is still negative; each setup
  // applies a recency-aware flow confirmation after its price pattern appears.
  if (tradedFlowIntervals < 2) {
    onReject('INSUFFICIENT_TRADED_FLOW_INTERVALS'); return null;
  }
  recent.positiveFlowIntervals = positiveFlowIntervals;
  recent.tradedFlowIntervals = tradedFlowIntervals;
  recent.neutralFlowIntervals = intervals.filter(row => row.neutralFlowInterval === true).length;
  recent.aggregateRealFlowRatio = aggregateRealFlowRatio;
  return recent;
}


function nearPrice(value, reference) {
  const a = n(value), b = n(reference);
  return a !== null && b !== null && Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.000001);
}

function hasRecentPositiveFlow(rows, pattern) {
  const intervals = Array.isArray(rows) ? rows.slice(1) : [];
  const recent = intervals.slice(-2);
  if (!recent.length) return false;
  // A resistance break must be supported by buying pressure in the newest
  // interval. Pullback/support/queue reversals may confirm on either of the
  // two newest intervals while older selling pressure is being absorbed.
  if (pattern === 'RESISTANCE_BREAKOUT') return recent[recent.length - 1].flow > 0;
  return recent.some(row => row.flow > 0);
}

function detectSellQueueReversal(rows, market, priceLevels, deferPriceLevels, onReject) {
  const allowedMin = n(market && market.allowedMin);
  const sell = market && market.orderBook && Array.isArray(market.orderBook.sell) ? market.orderBook.sell : [];
  const buy = market && market.orderBook && Array.isArray(market.orderBook.buy) ? market.orderBook.buy : [];
  const currentSellAtLimit = allowedMin > 0 && sell[0] && nearPrice(sell[0].price, allowedMin);
  const historicalQueueRows = rows.filter(row => allowedMin > 0 && nearPrice(row.bestSellPrice, allowedMin));
  const queueContext = Boolean(currentSellAtLimit || historicalQueueRows.length >= 2);
  if (!queueContext) return null;

  if (!(allowedMin > 0) || rows.some(row =>
    n(row.tradedVolume) === null || n(row.bestSellPrice) === null ||
    n(row.bestSellVolume) === null || n(row.bestSellVolume) < 0)) {
    onReject('SELL_QUEUE_DATA_UNAVAILABLE');
    return false;
  }
  if (historicalQueueRows.length < 2) {
    onReject('SELL_QUEUE_HISTORY_INSUFFICIENT');
    return false;
  }
  if (!(n(buy[0] && buy[0].volume) > 0)) {
    onReject('SELL_QUEUE_BUY_DEMAND_UNAVAILABLE');
    return false;
  }

  let depletionIntervals = 0;
  let cumulativeQueueReduction = 0;
  let tradedDuringDepletion = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const previous = rows[i - 1];
    const current = rows[i];
    const previousAtLimit = nearPrice(previous.bestSellPrice, allowedMin);
    const currentAtLimit = nearPrice(current.bestSellPrice, allowedMin);
    if (!previousAtLimit) continue;
    const tradeDelta = n(current.tradedVolume) - n(previous.tradedVolume);
    if (!(tradeDelta >= 0)) {
      onReject('SELL_QUEUE_TRADE_VOLUME_RESET');
      return false;
    }
    const queueReduction = currentAtLimit
      ? Math.max(0, n(previous.bestSellVolume) - n(current.bestSellVolume))
      : n(previous.bestSellVolume);
    if (queueReduction > 0) {
      depletionIntervals += 1;
      cumulativeQueueReduction += queueReduction;
      tradedDuringDepletion += tradeDelta;
    }
  }

  const finalQueueVolume = nearPrice(rows[rows.length - 1].bestSellPrice, allowedMin)
    ? n(rows[rows.length - 1].bestSellVolume)
    : 0;
  if (depletionIntervals < 2 || !(cumulativeQueueReduction > 0) ||
      !(finalQueueVolume < rows[0].bestSellVolume)) {
    onReject('SELL_QUEUE_NOT_DEPLETING');
    return false;
  }
  if (tradedDuringDepletion < cumulativeQueueReduction * 0.7) {
    onReject('SELL_QUEUE_CANCEL_ONLY');
    return false;
  }
  if (!hasRecentPositiveFlow(rows, 'SELL_QUEUE_REVERSAL')) {
    onReject('PATTERN_FLOW_NOT_CONFIRMED');
    return false;
  }

  const first = rows[0];
  const middle = rows[rows.length - 2];
  const last = rows[rows.length - 1];
  if (!(last.price > first.price && last.price > middle.price)) {
    onReject('SELL_QUEUE_REVERSAL_UNCONFIRMED');
    return false;
  }

  return confirmedSetup('SELL_QUEUE_REVERSAL', priceLevels, {
    snapshots: rows.length,
    queueAtLowerLimitSnapshots: historicalQueueRows.length,
    depletionIntervals,
    cumulativeQueueReduction,
    tradedVolumeDuringDepletion: tradedDuringDepletion,
    executionCoverage: Number((tradedDuringDepletion / cumulativeQueueReduction).toFixed(3)),
    aggregateRealFlowRatio: rows.aggregateRealFlowRatio,
    reboundPct: Number(((last.price / first.price - 1) * 100).toFixed(4)),
    pattern: 'confirmed-sell-queue-depletion-and-reclaim'
  }, deferPriceLevels);
}

function detectIntradaySetup({ snapshots, candles, priceLevels, market = {}, now = Date.now(), deferPriceLevels = false, onReject = () => {} } = {}) {
  if (!Array.isArray(candles) || candles.length < 15 || !candles.every(validCandle)) return null;
  const rows = prepareSnapshots(snapshots, now, onReject);
  if (!rows) return null;
  const recentCandles = candles.slice(-5);
  const support = Math.min(...recentCandles.map(c => n(c.low)));
  const resistance = Math.max(...recentCandles.map(c => n(c.high)));
  // Keep the original three-point confirmed price-pattern rules, using the
  // three newest prices after validating all three independent flow intervals.
  const queueSetup = detectSellQueueReversal(rows, market, priceLevels, deferPriceLevels, onReject);
  if (queueSetup) return queueSetup;
  if (queueSetup === false) return null;
  const [first, middle, last] = rows.slice(-3);

  // A pullback must be followed by a reclaim across sequential fresh snapshots.
  if (middle.price < first.price && last.price > middle.price) {
    if (!hasRecentPositiveFlow(rows, 'PULLBACK_REVERSAL')) {
      onReject('PATTERN_FLOW_NOT_CONFIRMED');
    } else {
    const setup = confirmedSetup('PULLBACK_REVERSAL', priceLevels, {
      snapshots: rows.length, positiveFlowIntervals: rows.positiveFlowIntervals, tradedFlowIntervals: rows.tradedFlowIntervals, neutralFlowIntervals: rows.neutralFlowIntervals, aggregateRealFlowRatio: rows.aggregateRealFlowRatio, reboundPct: Number(((last.price / Math.min(first.price, middle.price) - 1) * 100).toFixed(4)), pattern: 'pullback-reclaim', support
    }, deferPriceLevels);
    if (setup) return setup;
    }
  }

  // Breakout confirmation requires two snapshots above the prior resistance.
  if (first.price <= resistance && middle.price > resistance && last.price > resistance && last.price >= middle.price) {
    if (!hasRecentPositiveFlow(rows, 'RESISTANCE_BREAKOUT')) {
      onReject('PATTERN_FLOW_NOT_CONFIRMED');
    } else {
    const setup = confirmedSetup('RESISTANCE_BREAKOUT', priceLevels, {
      snapshots: rows.length, positiveFlowIntervals: rows.positiveFlowIntervals, tradedFlowIntervals: rows.tradedFlowIntervals, neutralFlowIntervals: rows.neutralFlowIntervals, aggregateRealFlowRatio: rows.aggregateRealFlowRatio, reboundPct: Number(((last.price / first.price - 1) * 100).toFixed(4)), pattern: 'two-snapshot-resistance-break'
    }, deferPriceLevels);
    if (setup) return setup;
    }
  }

  // Support rebound requires a touch/near-touch followed by a two-step recovery.
  if (first.price <= support * 1.005 && middle.price > first.price && last.price > middle.price && last.price > support) {
    if (!hasRecentPositiveFlow(rows, 'SUPPORT_REBOUND')) {
      onReject('PATTERN_FLOW_NOT_CONFIRMED');
    } else {
    const setup = confirmedSetup('SUPPORT_REBOUND', priceLevels, {
      snapshots: rows.length, positiveFlowIntervals: rows.positiveFlowIntervals, tradedFlowIntervals: rows.tradedFlowIntervals, neutralFlowIntervals: rows.neutralFlowIntervals, aggregateRealFlowRatio: rows.aggregateRealFlowRatio, reboundPct: Number(((last.price / first.price - 1) * 100).toFixed(4)), pattern: 'support-touch-recovery', support
    }, deferPriceLevels);
    if (setup) return setup;
    }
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
