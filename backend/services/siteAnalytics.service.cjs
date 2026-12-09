'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dataDir = path.join(__dirname, '..', 'data');
const filePath = process.env.SITE_ANALYTICS_FILE_PATH || path.join(dataDir, 'site-analytics.json');
const ONLINE_TTL_MS = 45 * 1000;

function todayKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
}

function ensureStore() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, JSON.stringify({ days: {} }, null, 2), 'utf8');
}

function readStore() {
  ensureStore();
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return raw && typeof raw === 'object' ? raw : { days: {} };
  } catch {
    return { days: {} };
  }
}

function writeStore(store) {
  ensureStore();
  const temp = filePath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(temp, filePath);
}

function cleanupOldDays(store) {
  const today = todayKey();
  for (const key of Object.keys(store.days || {})) {
    if (key !== today) delete store.days[key];
  }
}

function createVisitorId() {
  return crypto.randomBytes(16).toString('hex');
}

function recordVisit({ visitorId, sessionId, user }) {
  if (!user || !(user.userId || user.id)) {
    return { visitorId: visitorId || null, timestamp: new Date().toISOString(), ignored: true };
  }

  const store = readStore();
  cleanupOldDays(store);
  const day = todayKey();
  if (!store.days[day]) store.days[day] = { total: 0, unique: 0, visitors: {}, events: [], online: {} };

  const id = visitorId || createVisitorId();
  const loginSessionId = sessionId || createVisitorId();
  const userId = String(user.userId || user.id);
  const now = new Date().toISOString();
  const currentDay = store.days[day];
  currentDay.sessions = currentDay.sessions && typeof currentDay.sessions === 'object' ? currentDay.sessions : {};
  const sessionKey = `${userId}:${loginSessionId}`;
  if (currentDay.sessions[sessionKey]) {
    return { visitorId: id, sessionId: loginSessionId, timestamp: currentDay.sessions[sessionKey].visitedAt, duplicate: true };
  }
  const existing = currentDay.visitors[id];

  if (!existing) {
    store.days[day].unique += 1;
  }

  currentDay.sessions[sessionKey] = { userId, sessionId: loginSessionId, visitedAt: now };
  const sessionEntries = Object.entries(currentDay.sessions);
  if (sessionEntries.length > 5000) {
    for (const [key] of sessionEntries.sort((a, b) => Date.parse(a[1].visitedAt) - Date.parse(b[1].visitedAt)).slice(0, sessionEntries.length - 5000)) {
      delete currentDay.sessions[key];
    }
  }
  store.days[day].total += 1;
  store.days[day].visitors[id] = {
    id,
    username: user?.username || user?.email || null,
    userId: user?.userId || user?.id || null,
    lastVisitAt: now,
    visits: Number(existing?.visits || 0) + 1,
  };
  store.days[day].events = Array.isArray(store.days[day].events) ? store.days[day].events : [];
  store.days[day].events.push({ id: crypto.randomBytes(8).toString('hex'), visitorId: id, username: user?.username || user?.email || null, userId: user?.userId || user?.id || null, visitedAt: now });
  if (store.days[day].events.length > 5000) store.days[day].events = store.days[day].events.slice(-5000);
  writeStore(store);
  return { visitorId: id, sessionId: loginSessionId, timestamp: now, duplicate: false };
}

function heartbeat({ visitorId, sessionId, user }) {
  if (!user || !(user.userId || user.id)) {
    return { visitorId: visitorId || null, lastSeenAt: new Date().toISOString(), ignored: true };
  }

  const store = readStore();
  cleanupOldDays(store);
  const day = todayKey();
  if (!store.days[day]) store.days[day] = { total: 0, unique: 0, visitors: {}, events: [], online: {} };
  const id = visitorId || createVisitorId();
  const userId = String(user.userId || user.id);
  const presenceKey = sessionId ? `${userId}:${String(sessionId)}` : id;
  const now = Date.now();
  store.days[day].online[presenceKey] = {
    visitorId: id,
    sessionId: sessionId || null,
    userId,
    username: user?.username || user?.email || null,
    lastSeenAt: new Date(now).toISOString(),
  };
  writeStore(store);
  return { visitorId: id, sessionId: sessionId || null, lastSeenAt: new Date(now).toISOString() };
}

function removePresence({ sessionId, userId }) {
  if (!sessionId || userId == null) return { removed: 0 };
  const store = readStore();
  cleanupOldDays(store);
  const day = todayKey();
  const online = store.days?.[day]?.online || {};
  let removed = 0;
  for (const [key, item] of Object.entries(online)) {
    if (String(item.sessionId || '') === String(sessionId) && String(item.userId) === String(userId)) {
      delete online[key];
      removed += 1;
    }
  }
  if (removed) writeStore(store);
  return { removed };
}

function getTodayStats() {
  const store = readStore();
  cleanupOldDays(store);
  const day = todayKey();
  const current = store.days[day] || { total: 0, unique: 0, visitors: {}, events: [], online: {} };
  const cutoff = Date.now() - ONLINE_TTL_MS;
  const online = Object.values(current.online || {}).filter(item => Date.parse(item.lastSeenAt) >= cutoff);
  const visits = (Array.isArray(current.events) ? current.events : Object.values(current.visitors || {}).map(item => ({ ...item, visitedAt: item.lastVisitAt })))
    .map(item => ({
      id: item.id || item.visitorId,
      username: item.userId ? (item.username || 'کاربر') : null,
      userId: item.userId || null,
      visitedAt: item.visitedAt,
    }))
    .sort((a, b) => Date.parse(b.visitedAt) - Date.parse(a.visitedAt));

  const authenticatedVisits = visits.filter(item => item.userId);
  const uniqueVisitorIds = new Set(authenticatedVisits.map(item => String(item.userId)));
  return {
    date: day,
    totalVisits: Number(current.total || visits.length || 0),
    uniqueVisitors: Number(current.unique || uniqueVisitorIds.size || 0),
    onlineCount: online.filter(item => item.userId).length,
    onlineUsers: online
      .filter(item => item.userId)
      .map(item => ({ userId: item.userId, username: item.username || 'کاربر', lastSeenAt: item.lastSeenAt }))
      .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt)),
    visits,
  };
}

module.exports = { recordVisit, heartbeat, removePresence, getTodayStats, ONLINE_TTL_MS };