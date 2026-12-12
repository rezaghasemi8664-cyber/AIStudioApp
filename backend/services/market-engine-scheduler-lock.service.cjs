'use strict';

// Serialize heavyweight market engines across the process. Duplicate pending
// ticks for the same engine are coalesced instead of building an unbounded queue.
let queue = Promise.resolve();
const pending = new Set();

function runExclusive(name, task) {
  const key = String(name || '').trim();
  if (!key || typeof task !== 'function') throw new TypeError('A lock name and task are required');
  if (pending.has(key)) return Promise.resolve({ status: 'skipped', reason: 'same-engine-already-pending' });
  pending.add(key);
  const execution = queue.then(async () => {
    try { return await task(); }
    finally { pending.delete(key); }
  });
  queue = execution.catch(() => undefined);
  return execution;
}

module.exports = { runExclusive };
