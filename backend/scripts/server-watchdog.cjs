'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const net = require('net');
const dns = require('dns').promises;

const ROOT = __dirname;
require('dotenv').config({ path: path.join(ROOT, '..', '.env.production'), override: false });
require('dotenv').config({ path: path.join(ROOT, '..', '.env'), override: false });
process.env.NODE_ENV = 'production';
const prisma = require('../config/prisma.cjs');
const pushService = require('../services/webPush.service.cjs');

const USER_ID = 2;
const LOCAL_URL = 'http://127.0.0.1:3001/api/health';
const PUBLIC_URL = 'https://roniya-analyzer.ir/api/health';
const PM2_CLI = path.join(process.env.APPDATA || 'C:\\Users\\Administrator\\AppData\\Roaming', 'npm', 'pm2.cmd');
const STATE_FILE = path.join(ROOT, '..', 'logs', 'server-watchdog-state.json');
const INTERVAL = 30000;
const WINDOW = 5 * 60 * 1000;
const RESTART_LIMIT = 3;
let busy = false;
let state = { lastRestartCount: null, restartEvents: [], incidents: {}, checks: {}, pending: [] };

function log() { console.log('[SERVER WATCHDOG]', new Date().toISOString(), ...arguments); }
function save() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const temp = STATE_FILE + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(temp, STATE_FILE);
  } catch (e) { log('خطا در ذخیره وضعیت:', e.message); }
}
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch (_) {}

function tcp(host, port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = value => { if (done) return; done = true; socket.destroy(); resolve(value); };
    socket.setTimeout(3500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}
async function http(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try { return (await fetch(url, { signal: controller.signal, redirect: 'follow' })).ok; }
  catch (_) { return false; }
  finally { clearTimeout(timer); }
}
function pm2Info() {
  return new Promise(resolve => {
    execFile(PM2_CLI, ['jlist'], { windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024, shell: true }, (err, stdout) => {
      if (err) return resolve({ available: false, error: err.message });
      try {
        const list = JSON.parse(stdout);
        const app = list.find(x => x.name === 'roniya-backend');
        if (!app) return resolve({ available: true, found: false });
        resolve({
          available: true, found: true, status: app.pm2_env?.status || 'unknown',
          restartCount: Number(app.pm2_env?.restart_time || 0), pid: Number(app.pid || 0),
          exitCode: app.pm2_env?.exit_code
        });
      } catch (e) { resolve({ available: false, error: e.message }); }
    });
  });
}
async function flush() {
  for (const item of [...state.pending]) {
    try {
      if (!item.bellCreated) {
        await prisma.notification.createMany({ data: [{
          userId: USER_ID, title: item.title, message: item.message, type: item.type
        }] });
        item.bellCreated = true;
        save();
      }
      const ps = await pushService.getPushState(USER_ID);
      if (ps.enabled && ps.subscriptionsCount > 0 && ps.configured) {
        const result = await pushService.sendPushNotifications([{
          userId: USER_ID, title: item.title, message: item.message, type: item.type
        }]);
        if (!result.sent) continue;
      }
      state.pending = state.pending.filter(x => x !== item);
      save();
      log('اعلان ثبت شد:', item.title);
    } catch (e) { log('ارسال اعلان در صف ماند:', e.message); break; }
  }
}
async function alertOnce(key, title, message, type) {
  if (state.incidents[key]?.notified) return;
  state.pending.push({ key, title, message, type, bellCreated: false });
  state.incidents[key] = { notified: true, startedAt: new Date().toISOString() };
  save();
  await flush();
}
async function recover(key, message) {
  if (!state.incidents[key]?.notified) return;
  state.pending.push({
    key: key + ':recovery', title: 'بازیابی سرویس رونیا',
    message, type: 'success', bellCreated: false
  });
  delete state.incidents[key];
  save();
  await flush();
}
async function incidentCheck(key, failed, failureMessage, recoveryMessage) {
  const c = state.checks[key] || { failures: 0, successes: 0, active: false };
  if (failed) {
    c.failures++; c.successes = 0;
    if (!c.active && c.failures >= 2) {
      c.active = true;
      await alertOnce(key, key === 'restartLoop' ? 'هشدار ری‌استارت مداوم رونیا' : 'هشدار زیرساخت رونیا', failureMessage, 'error');
    }
  } else {
    c.successes++; c.failures = 0;
    if (c.active && c.successes >= 2) {
      c.active = false;
      await recover(key, recoveryMessage);
    }
  }
  state.checks[key] = c;
}
async function restartCheck(pm) {
  if (!pm.available || !pm.found) return;
  const now = Date.now();
  if (state.lastRestartCount === null || pm.restartCount < state.lastRestartCount) {
    state.lastRestartCount = pm.restartCount; state.restartEvents = []; save(); return;
  }
  const delta = pm.restartCount - state.lastRestartCount;
  state.lastRestartCount = pm.restartCount;
  for (let i = 0; i < Math.min(delta, 20); i++) state.restartEvents.push(now);
  state.restartEvents = state.restartEvents.filter(t => now - t <= WINDOW);
  const looping = state.restartEvents.length >= RESTART_LIMIT;
  if (looping) {
    await alertOnce('restartLoop', 'هشدار ری‌استارت مداوم رونیا',
      'پردازش بک‌اند رونیا در پنج دقیقه اخیر ' + state.restartEvents.length +
      ' بار ری‌استارت شده است. وضعیت فعلی PM2: ' + pm.status +
      '؛ PID: ' + (pm.pid || 'ندارد') + '. لطفاً گزارش خطاهای PM2 بررسی شود.', 'error');
    state.checks.restartLoop = { active: true, failures: state.restartEvents.length, successes: 0 };
  } else if (state.incidents.restartLoop?.notified && state.restartEvents.length === 0 && pm.status === 'online') {
    await recover('restartLoop', 'چرخه ری‌استارت مداوم متوقف شده و پردازش بک‌اند رونیا پایدار است.');
    state.checks.restartLoop = { active: false, failures: 0, successes: 2 };
  }
  save();
}
async function check() {
  const results = await Promise.all([
    http(LOCAL_URL), http(PUBLIC_URL), tcp('1.1.1.1', 443),
    dns.lookup('cloudflare.com').then(() => true).catch(() => false), pm2Info()
  ]);
  const localOk = results[0], publicOk = results[1], tcpOk = results[2], dnsOk = results[3], pm = results[4];
  const networkOk = tcpOk || dnsOk;
  const backendDown = !localOk || !pm.available || !pm.found || pm.status !== 'online';
  await incidentCheck('backend', backendDown,
    'بک‌اند رونیا در دسترس نیست. پاسخ سلامت محلی: ' + (localOk ? 'سالم' : 'ناموفق') +
    '؛ وضعیت PM2: ' + (pm.status || (pm.available ? 'پیدا نشد' : 'نامشخص')) +
    '؛ زمان تشخیص: ' + new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' }),
    'بک‌اند رونیا دوباره در دسترس قرار گرفته و بررسی سلامت محلی و وضعیت PM2 موفق است.');
  await incidentCheck('network', !networkOk,
    'ارتباط شبکه سرور رونیا با اینترنت دچار اختلال شده است. بررسی ارتباط TCP و DNS ناموفق بوده؛ ارسال Push پس از بازگشت شبکه دوباره تلاش می‌شود.',
    'ارتباط شبکه سرور رونیا با اینترنت برقرار شده است.');
  await incidentCheck('publicAccess', localOk && networkOk && !publicOk,
    'بک‌اند روی خود سرور پاسخ می‌دهد، اما API از مسیر عمومی دامنه roniya-analyzer.ir در دسترس نیست. احتمال اختلال در DNS، پراکسی یا مسیر دسترسی بیرونی وجود دارد.',
    'دسترسی عمومی API رونیا از طریق دامنه دوباره برقرار شده است.');
  await restartCheck(pm);
  await flush();
  state.lastCheckAt = new Date().toISOString();
  state.lastResults = { localOk, publicOk, networkOk, pm2Status: pm.status || 'unknown', restartCount: pm.restartCount ?? null };
  save();
  log('نتیجه بررسی:', JSON.stringify(state.lastResults));
}
async function tick() {
  if (busy) return;
  busy = true;
  try { await check(); }
  catch (e) { log('خطای پایش:', e.stack || e.message); }
  finally { busy = false; }
}
log('ناظر مستقل رونیا شروع شد؛ بررسی هر ۳۰ ثانیه.');
tick();
setInterval(tick, INTERVAL);
process.on('SIGINT', async () => { await prisma.$disconnect(); process.exit(0); });
process.on('SIGTERM', async () => { await prisma.$disconnect(); process.exit(0); });


