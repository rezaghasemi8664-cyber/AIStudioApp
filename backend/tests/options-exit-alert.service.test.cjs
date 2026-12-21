'use strict';
jest.mock('../config/prisma.cjs', () => ({
  userPreference: { findMany: jest.fn(), update: jest.fn() },
  notification: { create: jest.fn() }
}));
const prisma = require('../config/prisma.cjs');
const { evaluateOptionExitAlerts } = require('../services/optionsExitAlert.service.cjs');

describe('options portfolio exit and stop-loss alerts', () => {
  beforeEach(() => jest.clearAllMocks());

  test('triggers stop-loss alert using the stopLossPrice column value', async () => {
    const holding = { id: '1', symbol: 'TEST', stopLossPrice: 125, stopLossAlertEnabled: true, stopLossAlertTriggered: false };
    prisma.userPreference.findMany.mockResolvedValue([{ id: 'pref1', userId: 'user1', value: JSON.stringify([holding]) }]);
    const result = await evaluateOptionExitAlerts([{ l18: 'TEST', bestBidPrice: 120 }]);
    expect(result).toEqual({ checked: 1, triggered: 1 });
    expect(prisma.notification.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: 'option-stop-loss-alert', title: expect.stringContaining('TEST') }) }));
    const saved = JSON.parse(prisma.userPreference.update.mock.calls[0][0].data.value);
    expect(saved[0].stopLossAlertTriggered).toBe(true);
  });

  test('does not trigger stop-loss while bid remains above stopLossPrice', async () => {
    const holding = { id: '1', symbol: 'TEST', stopLossPrice: 125, stopLossAlertEnabled: true, stopLossAlertTriggered: false };
    prisma.userPreference.findMany.mockResolvedValue([{ id: 'pref1', userId: 'user1', value: JSON.stringify([holding]) }]);
    const result = await evaluateOptionExitAlerts([{ l18: 'TEST', bestBidPrice: 130 }]);
    expect(result).toEqual({ checked: 1, triggered: 0 });
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(prisma.userPreference.update).not.toHaveBeenCalled();
  });

  test('keeps target-exit and stop-loss alerts independent', async () => {
    const holding = { id: '1', symbol: 'TEST', targetExitPrice: 150, exitAlertEnabled: true, stopLossPrice: 125, stopLossAlertEnabled: true };
    prisma.userPreference.findMany.mockResolvedValue([{ id: 'pref1', userId: 'user1', value: JSON.stringify([holding]) }]);
    const result = await evaluateOptionExitAlerts([{ l18: 'TEST', bestBidPrice: 150 }]);
    expect(result).toEqual({ checked: 2, triggered: 1 });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create.mock.calls[0][0].data.type).toBe('option-exit-alert');
  });
});
