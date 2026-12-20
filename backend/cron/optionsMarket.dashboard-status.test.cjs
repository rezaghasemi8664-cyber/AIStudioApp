'use strict';

const mockGetMarketCurrent = jest.fn();
jest.mock('../services/optionsMarketSnapshot.service.cjs', () => ({}));
jest.mock('../services/sharedMarket.service.cjs', () => ({
  getMarketCurrent: (...args) => mockGetMarketCurrent(...args)
}));

const { isOptionsMarketCaptureAllowed } = require('./optionsMarket.cron.cjs');

describe('options market capture follows the main dashboard status', () => {
  beforeEach(() => mockGetMarketCurrent.mockReset());

  test('allows capture only when the main dashboard market status is OPEN', async () => {
    mockGetMarketCurrent.mockResolvedValue({ marketStatus: 'OPEN' });
    await expect(isOptionsMarketCaptureAllowed()).resolves.toBe(true);
    expect(mockGetMarketCurrent).toHaveBeenCalledTimes(1);
  });

  test('blocks capture when the main dashboard market status is CLOSED', async () => {
    mockGetMarketCurrent.mockResolvedValue({ marketStatus: 'CLOSED' });
    await expect(isOptionsMarketCaptureAllowed()).resolves.toBe(false);
  });

  test('fails closed when dashboard market status is missing or unavailable', async () => {
    mockGetMarketCurrent.mockResolvedValue(null);
    await expect(isOptionsMarketCaptureAllowed()).resolves.toBe(false);
    mockGetMarketCurrent.mockRejectedValue(new Error('database unavailable'));
    await expect(isOptionsMarketCaptureAllowed()).resolves.toBe(false);
  });

  test('does not interpret other status values as OPEN', async () => {
    for (const status of [undefined, null, 'open', 'باز', 'UNKNOWN', '']) {
      mockGetMarketCurrent.mockResolvedValue({ marketStatus: status });
      await expect(isOptionsMarketCaptureAllowed()).resolves.toBe(false);
    }
  });
});
