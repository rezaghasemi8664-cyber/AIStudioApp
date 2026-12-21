'use strict';

// Process-local shared cache for the single Node.js application process.
// Values are replaced atomically; expired entries remain available as stale
// fallback while a refresh is in flight or the database is temporarily down.
const entries = new Map();
const inFlight = new Map();
const keyVersions = new Map();
const activeLoads = new Map();

function bumpKeyVersion(key) {
  keyVersions.set(key, (keyVersions.get(key) || 0) + 1);
}

function getEntry(key) { return entries.get(String(key)) || null; }
function get(key) { const entry = getEntry(key); return entry ? entry.value : null; }
function set(key, value) {
  if (value === null || value === undefined) return false;
  entries.set(String(key), { value, updatedAt: Date.now() });
  return true;
}
function invalidate(key) {
  const normalized = String(key);
  if (inFlight.has(normalized)) {
    bumpKeyVersion(normalized);
    inFlight.delete(normalized);
  }
  return entries.delete(normalized);
}
function invalidatePrefix(prefix) {
  const value = String(prefix);
  const matchingKeys = new Set([...entries.keys(), ...inFlight.keys()]);
  let removed = 0;
  for (const key of matchingKeys) {
    if (!key.startsWith(value)) continue;
    if (inFlight.has(key)) {
      bumpKeyVersion(key);
      inFlight.delete(key);
    }
    if (entries.delete(key)) removed += 1;
  }
  return removed;
}
async function getOrLoad(key, ttlMs, loader) {
  const normalizedKey = String(key);
  const entry = getEntry(normalizedKey);
  if (entry && Date.now() - entry.updatedAt < Math.max(0, Number(ttlMs) || 0)) return entry.value;
  if (inFlight.has(normalizedKey)) return inFlight.get(normalizedKey);
  const versionAtLoad = keyVersions.get(normalizedKey) || 0;
  activeLoads.set(normalizedKey, (activeLoads.get(normalizedKey) || 0) + 1);
  const pending = Promise.resolve().then(loader).then(value => {
    if ((keyVersions.get(normalizedKey) || 0) === versionAtLoad && value !== null && value !== undefined) {
      set(normalizedKey, value);
    }
    return value ?? (entry && (keyVersions.get(normalizedKey) || 0) === versionAtLoad ? entry.value : null);
  }).catch(error => {
    if (entry && (keyVersions.get(normalizedKey) || 0) === versionAtLoad) {
      console.warn('[CENTRAL MARKET CACHE] Serving stale value after load failure:', normalizedKey, error.message);
      return entry.value;
    }
    throw error;
  }).finally(() => {
    if (inFlight.get(normalizedKey) === pending) inFlight.delete(normalizedKey);
    const remaining = Math.max(0, (activeLoads.get(normalizedKey) || 1) - 1);
    if (remaining === 0) {
      activeLoads.delete(normalizedKey);
      keyVersions.delete(normalizedKey);
    } else {
      activeLoads.set(normalizedKey, remaining);
    }
  });
  inFlight.set(normalizedKey, pending);
  return pending;
}
function getStats() {
  return { entries: entries.size, inFlight: inFlight.size, keys: [...entries.keys()] };
}
module.exports = { get, set, invalidate, invalidatePrefix, getOrLoad, getStats };
