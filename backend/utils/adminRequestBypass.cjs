'use strict';

const jwt = require('jsonwebtoken');
const env = require('../config/env.cjs');
const prisma = require('../config/prisma.cjs').prisma || require('../config/prisma.cjs');
const ADMIN_ROLE_CACHE_TTL_MS = 15000;
const adminRoleCache = new Map();
const adminRoleLookups = new Map();

function getAccessToken(req) {
  const header = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof header === 'string') {
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }
  const cookies = { ...(req?.signedCookies || {}), ...(req?.cookies || {}) };
  const cookieToken = cookies.accessToken || cookies.access_token || cookies.token;
  if (typeof cookieToken === 'string' && cookieToken.trim()) return cookieToken.trim();
  const queryToken = req?.query?.token;
  return typeof queryToken === 'string' && queryToken.trim() ? queryToken.trim() : null;
}

function isAdminRole(roleName, roleId) {
  return Number(roleId) === 2 || ['ADMIN', 'SUPERADMIN'].includes(String(roleName || '').toUpperCase());
}

async function isAdminUserId(userId) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return false;
  const now = Date.now();
  const cached = adminRoleCache.get(id);
  if (cached && cached.expiresAt > now) return cached.isAdmin;
  if (adminRoleLookups.has(id)) return adminRoleLookups.get(id);

  const lookup = (async () => {
    try {
      const user = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          isActive: true,
          isDeleted: true,
          roleId: true,
          Role: { select: { name: true } },
        },
      });
      const isAdmin = Boolean(user && user.isActive && !user.isDeleted && isAdminRole(user.Role?.name, user.roleId));
      if (adminRoleCache.size > 500) adminRoleCache.clear();
      adminRoleCache.set(id, { isAdmin, expiresAt: Date.now() + ADMIN_ROLE_CACHE_TTL_MS });
      return isAdmin;
    } catch (error) {
      console.warn('[ADMIN_LIMIT_BYPASS] role lookup failed:', error?.code || error?.name || 'DB_ERROR');
      return false;
    } finally {
      adminRoleLookups.delete(id);
    }
  })();

  adminRoleLookups.set(id, lookup);
  return lookup;
}

async function isAdminRequest(req) {
  try {
    if (req?.user?.id || req?.user?.userId) {
      const authenticatedId = req.user.userId || req.user.id;
      if (req.user.isAdmin === true || isAdminRole(req.user.role, req.user.roleId)) {
        return isAdminUserId(authenticatedId);
      }
    }
    const token = getAccessToken(req);
    if (!token) return false;
    const secret = env?.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET || env?.JWT_SECRET || process.env.JWT_SECRET;
    if (!secret) return false;
    const decoded = jwt.verify(token, secret);
    if (decoded?.type && String(decoded.type).toLowerCase() === 'refresh') return false;
    const roleName = decoded?.role || decoded?.userRole;
    const claimsAdmin = decoded?.isAdmin === true || decoded?.is_admin === true || isAdminRole(roleName, decoded?.roleId);
    if (!claimsAdmin) return false;
    return isAdminUserId(decoded.userId || decoded.sub || decoded.id || decoded.user_id);
  } catch (_) {
    return false;
  }
}

module.exports = { isAdminRequest, isAdminUserId, isAdminRole };
