'use strict';

const getMarketCurrent = jest.fn();
jest.mock('../services/optionsMarketSnapshot.service.cjs', () => ({}));
jest.mock('../services/sharedMarket.service.cjs', () => ({
  getMarketCurrent: (...args) => getMarketCurrent(...args)
}));

const { isOptionsMarketCaptureAllowed } = require('./optionsMarket.cron.cjs');

describe('options market capture follows the main dashboard status', () => {
  beforeEach(() => getMarketCurrent.mockReset());

  test('allows capture when the main dashboard market status is OPEN', async () => {
    getMarketCurrent.mockResolvedValue({ marketStatus: 'OPEN' });
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T05:30:00.000Z'))).resolves.toBe(true);
    expect(getMarketCurrent).toHaveBeenCalledTimes(1);
  });

  test('blocks capture when the main dashboard market status is CLOSED', async () => {
    getMarketCurrent.mockResolvedValue({ marketStatus: 'CLOSED' });
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T05:30:00.000Z'))).resolves.toBe(false);
  });

  test('fails closed when dashboard market status is missing or unavailable', async () => {
    getMarketCurrent.mockResolvedValue(null);
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T05:30:00.000Z'))).resolves.toBe(false);
    getMarketCurrent.mockRejectedValue(new Error('database unavailable'));
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T05:30:00.000Z'))).resolves.toBe(false);
  });

  test('keeps 09:00 and 12:30 as allowed schedule boundaries, subject to dashboard OPEN status', async () => {
    getMarketCurrent.mockResolvedValue({ marketStatus: 'OPEN' });
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T05:30:00.000Z'))).resolves.toBe(true);
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T09:00:00.000Z'))).resolves.toBe(true);
  });

  test('does not query market status outside the 09:00-12:30 schedule', async () => {
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T05:29:00.000Z'))).resolves.toBe(false);
    await expect(isOptionsMarketCaptureAllowed(new Date('2026-12-22T09:01:00.000Z'))).resolves.toBe(false);
    expect(getMarketCurrent).not.toHaveBeenCalled();
  });
});
