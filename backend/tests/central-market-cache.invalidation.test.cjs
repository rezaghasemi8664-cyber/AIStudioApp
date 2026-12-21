const cache = require('../services/centralMarketCache.service.cjs');
describe('central market cache invalidation', () => {
  test('invalidates matching cached entries by prefix', () => {
    cache.set('market:adjusted-history:AAA:120', [{ close: 1 }]);
    cache.set('market:adjusted-history:BBB:120', [{ close: 2 }]);
    cache.set('market:raw-history:AAA:120', [{ close: 3 }]);
    expect(cache.invalidatePrefix('market:adjusted-history:AAA:')).toBe(1);
    expect(cache.get('market:adjusted-history:AAA:120')).toBeNull();
    expect(cache.get('market:adjusted-history:BBB:120')).toEqual([{ close: 2 }]);
    expect(cache.get('market:raw-history:AAA:120')).toEqual([{ close: 3 }]);
  });

  test('prevents an in-flight stale load from repopulating an invalidated key', async () => {
    const key = 'market:adjusted-history:INFLIGHT:120';
    let resolveOld;
    const oldLoad = cache.getOrLoad(key, 30000, () => new Promise(resolve => { resolveOld = resolve; }));
    await new Promise(resolve => setTimeout(resolve, 0));
    cache.invalidatePrefix('market:adjusted-history:INFLIGHT:');
    const freshLoad = await cache.getOrLoad(key, 30000, async () => [{ close: 200 }]);
    resolveOld([{ close: 100 }]);
    await oldLoad;
    expect(freshLoad).toEqual([{ close: 200 }]);
    expect(cache.get(key)).toEqual([{ close: 200 }]);
  });
});
