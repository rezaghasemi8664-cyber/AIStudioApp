'use strict';

const crypto = require('crypto');

function dateKey(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const match = String(value || '').trim().match(/^(\\d{4}-\\d{2}-\\d{2})/);
  return match ? match[1] : '';
}

function numericValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Fingerprints only the fields consumed by technical-analysis.v11:
 * date, OHLC and volume. Both cache rows (BigInt volume / Date) and provider
 * candles (numeric volume / normalized date) therefore share one signature.
 */
function createTechnicalHistorySignature(candles) {
  if (!Array.isArray(candles)) return null;
  const normalized = candles.map(candle => ({
    date: dateKey(candle && candle.date),
    open: numericValue(candle && candle.open),
    high: numericValue(candle && candle.high),
    low: numericValue(candle && candle.low),
    close: numericValue(candle && candle.close),
    volume: numericValue(candle && candle.volume)
  }));
  if (normalized.some(candle =>
    !candle.date ||
    candle.open === null ||
    candle.high === null ||
    candle.low === null ||
    candle.close === null ||
    candle.volume === null
  )) return null;

  normalized.sort((a, b) => a.date.localeCompare(b.date));
  return crypto.createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex');
}

module.exports = { createTechnicalHistorySignature };
