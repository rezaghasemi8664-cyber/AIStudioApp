'use strict';

const DEFAULT_MAX_PRICE_AGE_HOURS = 72;
const OPEN_MARKET_MAX_PRICE_AGE_MINUTES = 10;
const MAX_ENTRY_PRICE_DRIFT_PERCENT = 1;

function toPositiveNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * Refresh cached recommendation prices from the shared market snapshot before
 * returning them to clients. Fundamental/technical screening remains cached.
 * During closed hours, a row marked stale by the live market worker may still
 * be the latest valid persisted price; age and technical-risk checks remain
 * mandatory, and the caller labels the market as closed.
 */
function refreshValuableSymbolPrices(results, marketRows, now = new Date(), marketOpen = false, onReject = null) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const reject = (reason, item) => {
    if (typeof onReject === 'function') onReject(reason, item && item.symbol ? item.symbol : null);
  };
  if (!Number.isFinite(nowMs)) {
    (Array.isArray(results) ? results : []).forEach(item => reject('invalid_reference_time', item));
    return [];
  }

  const maxAgeMs = marketOpen
    ? OPEN_MARKET_MAX_PRICE_AGE_MINUTES * 60 * 1000
    : DEFAULT_MAX_PRICE_AGE_HOURS * 60 * 60 * 1000;
  const bySymbol = new Map(
    (Array.isArray(marketRows) ? marketRows : [])
      .filter(row => row && typeof row.symbol === 'string')
      .map(row => [row.symbol, row])
  );

  return (Array.isArray(results) ? results : []).flatMap(item => {
    if (!item || !item.symbol) return [];
    const row = bySymbol.get(item.symbol);
    const currentPrice = toPositiveNumber(row && row.lastPrice);
    const timestamp = row && row.updatedAt ? new Date(row.updatedAt).getTime() : NaN;
    const ageMs = nowMs - timestamp;

    if (!row) { reject('missing_market_row', item); return []; }
    if (marketOpen && row.isStale) { reject('market_row_stale', item); return []; }
    if (currentPrice === null) { reject('invalid_current_price', item); return []; }
    if (!Number.isFinite(timestamp)) { reject('missing_or_invalid_market_timestamp', item); return []; }
    if (ageMs < -5 * 60 * 1000) { reject('market_timestamp_in_future', item); return []; }
    if (ageMs > maxAgeMs) { reject('market_price_too_old', item); return []; }

    const support = toPositiveNumber(item.support);
    const sma20 = toPositiveNumber(item.sma20);
    const rsi14 = Number(item.rsi14);
    if (support === null || sma20 === null || !Number.isFinite(rsi14)) {
      reject('invalid_cached_technical_metrics', item);
      return [];
    }
    if (currentPrice <= support) { reject('current_price_at_or_below_support', item); return []; }
    // Keep the read endpoint aligned with the engine's setup-specific gates.
    // RSI above 68 is not a universal rejection: trend continuation accepts up
    // to 82, breakout/retest up to 80, and support pullback has no upper RSI cap.
    if (currentPrice < sma20 * 0.995) { reject('current_price_below_sma20', item); return []; }
    const setup = String(item.entryConfirmation || '').toLowerCase();
    const rsiCompatible = setup === 'support-pullback'
      ? rsi14 >= 45
      : setup === 'breakout-retest'
        ? rsi14 >= 50 && rsi14 <= 80
        : setup === 'trend-continuation'
          ? rsi14 >= 50 && rsi14 <= 82
          : rsi14 >= 45 && rsi14 <= 82;
    if (!rsiCompatible) { reject('rsi_incompatible_with_entry_setup', item); return []; }

    const evaluatedEntry = toPositiveNumber(item.entryPrice) || toPositiveNumber(item.currentPrice);
    if (evaluatedEntry === null) { reject('missing_evaluated_entry_price', item); return []; }
    const entryDriftPercent = Math.abs((currentPrice - evaluatedEntry) / evaluatedEntry) * 100;
    if (entryDriftPercent > MAX_ENTRY_PRICE_DRIFT_PERCENT) {
      reject('technical_setup_price_drifted', item);
      return [];
    }

    return [{
      ...item,
      currentPrice,
      // Keep the entry/target/stop calculated from the same technical snapshot.
      // Re-anchoring them to a newer price would mix stale indicators with live price.
      entryPrice: evaluatedEntry,
      targetPrice: item.targetPrice,
      stopLoss: item.stopLoss,
      entryPriceDriftPercent: Number(entryDriftPercent.toFixed(2)),
      marketUpdatedAt: new Date(timestamp).toISOString(),
      marketDataAgeMinutes: Math.max(0, Math.floor(ageMs / 60000)),
      marketStatus: marketOpen ? 'OPEN' : 'CLOSED'
    }];
  });
}

module.exports = { refreshValuableSymbolPrices, MAX_ENTRY_PRICE_DRIFT_PERCENT };
