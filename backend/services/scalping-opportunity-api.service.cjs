'use strict';

const { STRATEGY_PREFIX, normalizeEngine } = require('./scalping-opportunity-lifecycle.service.cjs');

function parseEngineFilter(value) {
  if (value === undefined || value === null || value === '') return null;
  const engine = normalizeEngine(value);
  if (!engine) {
    const error = new Error('Unsupported scalping engine filter');
    error.code = 'INVALID_SCALPING_ENGINE';
    throw error;
  }
  return engine;
}

function describeOpportunityEngine(strategyName) {
  const name = String(strategyName || '');
  for (const engine of ['INTRADAY', 'SWING']) {
    const prefix = STRATEGY_PREFIX[engine];
    if (name.startsWith(prefix)) {
      const suffix = name.slice(prefix.length);
      const pattern = suffix.split(':')[0] || '';
      return { engine, pattern: pattern ? pattern.toUpperCase() : null };
    }
  }
  return { engine: 'LEGACY', pattern: null };
}

module.exports = { parseEngineFilter, describeOpportunityEngine };
