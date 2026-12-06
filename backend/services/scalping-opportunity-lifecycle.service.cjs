'use strict';

const ENGINES = Object.freeze(['INTRADAY', 'SWING']);
const STRATEGY_PREFIX = Object.freeze({
  INTRADAY: 'scalping:intraday:',
  SWING: 'scalping:swing:'
});

function normalizeEngine(engine) {
  const value = String(engine || '').trim().toUpperCase();
  return ENGINES.includes(value) ? value : null;
}

function buildEngineStrategyName(engine, pattern, version = 'v1') {
  const normalized = normalizeEngine(engine);
  const normalizedPattern = String(pattern || '').trim().toUpperCase();
  const normalizedVersion = String(version || '').trim().toLowerCase();
  if (!normalized) throw new TypeError('Unsupported scalping engine');
  if (!/^[A-Z0-9_]+$/.test(normalizedPattern)) throw new TypeError('Invalid scalping pattern');
  if (!/^v[0-9]+$/.test(normalizedVersion)) throw new TypeError('Invalid strategy version');
  return STRATEGY_PREFIX[normalized] + normalizedPattern.toLowerCase() + ':' + normalizedVersion;
}

// Prisma string-filter shape. This scope must be used for every engine-specific
// expiration/update; never expire all ACTIVE opportunities across both engines.
function buildEngineActiveWhere(engine, marketDate) {
  const normalized = normalizeEngine(engine);
  if (!normalized) throw new TypeError('Unsupported scalping engine');
  if (!marketDate) throw new TypeError('marketDate is required');
  return {
    marketDate,
    status: 'ACTIVE',
    strategyName: { startsWith: STRATEGY_PREFIX[normalized] }
  };
}

function buildEngineOpportunityIdentity(engine, pattern, marketDate, symbol, version = 'v1') {
  if (!marketDate || !symbol) throw new TypeError('marketDate and symbol are required');
  return {
    symbol: String(symbol).trim(),
    marketDate,
    strategyName: buildEngineStrategyName(engine, pattern, version)
  };
}

module.exports = {
  ENGINES,
  STRATEGY_PREFIX,
  normalizeEngine,
  buildEngineStrategyName,
  buildEngineActiveWhere,
  buildEngineOpportunityIdentity
};
