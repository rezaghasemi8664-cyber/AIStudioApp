'use strict';

const { runExclusive } = require('../services/market-engine-scheduler-lock.service.cjs');

describe('market engine scheduler lock', () => {
  test('serializes different market engines', async () => {
    let active = 0;
    let maximumActive = 0;
    const task = async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setTimeout(resolve, 15));
      active -= 1;
    };

    await Promise.all([
      runExclusive('intraday', task),
      runExclusive('swing', task),
      runExclusive('valuable', task)
    ]);

    expect(maximumActive).toBe(1);
  });

  test('coalesces duplicate pending ticks for the same engine', async () => {
    let executions = 0;
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const first = runExclusive('intraday', async () => {
      executions += 1;
      await wait;
    });
    const duplicate = await runExclusive('intraday', async () => {
      executions += 1;
    });

    expect(duplicate).toEqual({ status: 'skipped', reason: 'same-engine-already-pending' });
    release();
    await first;
    expect(executions).toBe(1);
  });
});
