'use strict';

jest.mock('../config/prisma.cjs', () => ({
  user: { findUnique: jest.fn() },
}));

process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'admin-request-bypass-test-secret';

const prisma = require('../config/prisma.cjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env.cjs');
const { isAdminRequest } = require('../utils/adminRequestBypass.cjs');
const secret = env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET || env.JWT_SECRET || process.env.JWT_SECRET;

describe('admin request-limit bypass', () => {
  beforeEach(() => jest.clearAllMocks());

  test('bypasses the application limiter only for a valid active admin account', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 2,
      isActive: true,
      isDeleted: false,
      roleId: 2,
      Role: { name: 'ADMIN' },
    });
    const token = jwt.sign({ userId: 2, role: 'ADMIN', isAdmin: true }, secret);

    await expect(isAdminRequest({ headers: { authorization: `Bearer ${token}` } })).resolves.toBe(true);
    expect(prisma.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 2 } }));
  });

  test('does not bypass limits when the database role is no longer admin', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 4,
      isActive: true,
      isDeleted: false,
      roleId: 1,
      Role: { name: 'USER' },
    });
    const token = jwt.sign({ userId: 4, role: 'ADMIN', isAdmin: true }, secret);

    await expect(isAdminRequest({ headers: { authorization: `Bearer ${token}` } })).resolves.toBe(false);
  });

  test('does not bypass limits for ordinary user tokens', async () => {
    const token = jwt.sign({ userId: 3, role: 'USER', isAdmin: false }, secret);

    await expect(isAdminRequest({ headers: { authorization: `Bearer ${token}` } })).resolves.toBe(false);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
