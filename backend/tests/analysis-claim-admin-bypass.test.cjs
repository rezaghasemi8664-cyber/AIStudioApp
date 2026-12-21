'use strict';

const mockTx = {
  user: { findUnique: jest.fn(), update: jest.fn() },
  analysisHistory: { findFirst: jest.fn() },
};

jest.mock('../config/prisma.cjs', () => ({
  $transaction: jest.fn((callback) => callback(mockTx)),
}));

const prisma = require('../config/prisma.cjs');
const { claimAnalysisHandler } = require('../controllers/analysisClaim.controller.cjs');

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

describe('analysis claim admin request-limit exemption', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTx.user.findUnique.mockResolvedValue({
      id: 2,
      analysisLimit: 10,
      analysisLimit24h: 2,
      analysisUsed24h: 2,
      lastAnalysisReset: new Date(),
      roleId: 2,
      Role: { name: 'ADMIN' },
    });
  });

  test('allows ADMIN without interval or 24-hour quota checks or usage increments', async () => {
    const res = response();
    await claimAnalysisHandler({ user: { id: 2 } }, res, jest.fn());

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, data: { allowed: true, remainingCount24h: null } });
    expect(mockTx.analysisHistory.findFirst).not.toHaveBeenCalled();
    expect(mockTx.user.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  test('allows SUPERADMIN role without relying on the numeric role id', async () => {
    mockTx.user.findUnique.mockResolvedValueOnce({
      id: 9,
      analysisLimit: 10,
      analysisLimit24h: 1,
      analysisUsed24h: 1,
      lastAnalysisReset: new Date(),
      roleId: 9,
      Role: { name: 'SUPERADMIN' },
    });
    const res = response();
    await claimAnalysisHandler({ user: { id: 9 } }, res, jest.fn());

    expect(res.statusCode).toBe(200);
    expect(res.body.data.allowed).toBe(true);
    expect(mockTx.user.update).not.toHaveBeenCalled();
  });

  test('keeps the 24-hour limit for ordinary users', async () => {
    mockTx.user.findUnique.mockResolvedValueOnce({
      id: 15,
      analysisLimit: 0,
      analysisLimit24h: 2,
      analysisUsed24h: 2,
      lastAnalysisReset: new Date(),
      roleId: 1,
      Role: { name: 'USER' },
    });
    const res = response();
    await claimAnalysisHandler({ user: { id: 15 } }, res, jest.fn());

    expect(res.statusCode).toBe(429);
    expect(res.body.data.allowed).toBe(false);
    expect(mockTx.user.update).not.toHaveBeenCalled();
  });
});
