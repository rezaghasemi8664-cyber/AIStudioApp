'use strict';

const { createTechnicalHistorySignature } = require('./technical-history-signature.service.cjs');

async function getCachedTechnicalAnalysis({
  symbol,
  candles,
  historyCount = 120,
  lookback,
  rsiPeriod,
  getSnapshot
}) {
  if (Number(historyCount) !== 120 || lookback !== undefined || rsiPeriod !== undefined) {
    return { analysis: null, reason: 'CUSTOM_PARAMETERS' };
  }
  if (typeof getSnapshot !== 'function') {
    return { analysis: null, reason: 'CACHE_READER_UNAVAILABLE' };
  }

  const requestedSignature = createTechnicalHistorySignature(candles);
  if (!requestedSignature) return { analysis: null, reason: 'INVALID_HISTORY_SIGNATURE' };

  let snapshot = null;
  try {
    snapshot = await getSnapshot(String(symbol || '').trim());
  } catch (_) {
    return { analysis: null, reason: 'CACHE_READ_ERROR' };
  }
  if (!snapshot || !snapshot.analysis || snapshot.analysis.success !== true) {
    return { analysis: null, reason: 'CACHE_MISS' };
  }
  if (!snapshot.analysis.historySignature ||
      snapshot.analysis.historySignature !== requestedSignature) {
    return { analysis: null, reason: 'HISTORY_MISMATCH' };
  }

  return {
    analysis: snapshot.analysis,
    reason: 'MATCH',
    versionId: snapshot.versionId || null,
    calculatedAt: snapshot.calculatedAt || null
  };
}

module.exports = { getCachedTechnicalAnalysis };
