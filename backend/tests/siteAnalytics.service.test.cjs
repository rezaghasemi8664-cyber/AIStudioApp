'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

describe('site analytics authenticated sessions', () => {
  let tempDir;
  let previousPath;
  let analytics;

  beforeEach(() => {
    previousPath = process.env.SITE_ANALYTICS_FILE_PATH;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'roniya-site-analytics-'));
    process.env.SITE_ANALYTICS_FILE_PATH = path.join(tempDir, 'site-analytics.json');
    jest.resetModules();
    analytics = require('../services/siteAnalytics.service.cjs');
  });

  afterEach(() => {
    jest.useRealTimers();
    if (previousPath === undefined) delete process.env.SITE_ANALYTICS_FILE_PATH;
    else process.env.SITE_ANALYTICS_FILE_PATH = previousPath;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('counts one visit per authenticated login session, not per heartbeat or duplicate visit request', () => {
    const user = { id: 42, userId: 42, username: 'test-user' };
    const first = analytics.recordVisit({ visitorId: 'browser-1', sessionId: 'login-1', user });
    const duplicate = analytics.recordVisit({ visitorId: 'browser-1', sessionId: 'login-1', user });
    const second = analytics.recordVisit({ visitorId: 'browser-1', sessionId: 'login-2', user });

    expect(first.duplicate).toBe(false);
    expect(duplicate.duplicate).toBe(true);
    expect(second.duplicate).toBe(false);
    expect(analytics.getTodayStats().totalVisits).toBe(2);
    expect(analytics.getTodayStats().uniqueVisitors).toBe(1);
  });

  test('tracks concurrent sessions independently and logout removes only its own session', () => {
    const user = { id: 42, userId: 42, username: 'test-user' };
    analytics.heartbeat({ visitorId: 'browser-1', sessionId: 'device-session-1', user });
    analytics.heartbeat({ visitorId: 'browser-1', sessionId: 'device-session-2', user });

    expect(analytics.getTodayStats().onlineCount).toBe(2);

    expect(analytics.removePresence({ sessionId: 'device-session-1', userId: 42 })).toEqual({ removed: 1 });
    const stats = analytics.getTodayStats();
    expect(stats.onlineCount).toBe(1);
    expect(stats.onlineUsers).toHaveLength(1);
    expect(stats.onlineUsers[0].userId).toBe('42');
  });

  test('keeps the automatic heartbeat expiry for abandoned browser sessions', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T10:00:00.000Z'));
    analytics.heartbeat({
      visitorId: 'browser-1',
      sessionId: 'abandoned-session',
      user: { id: 7, userId: 7, username: 'idle-user' },
    });
    expect(analytics.getTodayStats().onlineCount).toBe(1);

    jest.advanceTimersByTime(analytics.ONLINE_TTL_MS + 1);
    expect(analytics.getTodayStats().onlineCount).toBe(0);
  });

  test('does not count anonymous visits as authenticated site visits', () => {
    const result = analytics.recordVisit({ visitorId: 'anonymous', sessionId: 'anonymous-session', user: null });
    expect(result.ignored).toBe(true);
    expect(analytics.getTodayStats().totalVisits).toBe(0);
  });
});
