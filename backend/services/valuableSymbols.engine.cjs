'use strict';

// Independent analysis engine. It intentionally does not import the scalping engine.
const codal = require('./codalIntelligence.service.cjs');
const fundamentalAnalysis = require('./fundamental-analysis.v2.service.cjs');
const fundamentalScoreService = require('./fundamental-score.service.cjs');
const fundFundamentalEvaluation = require('./fundamental-fund-evaluation.service.cjs');
const prisma = require('../config/prisma.cjs');
const marketSnapshotService = require('./marketSnapshot.service.cjs');
const centralCache = require('./centralMarketCache.service.cjs');
const centralTechnicalCache = require('./central-technical-cache.service.cjs');
const brsService = require('./brs.service.cjs');

const PERSISTENCE_KEY = 'valuableSymbols.snapshot.v1';

const MAX_RESULTS = 20;
const MIN_HISTORY = 20;
const MAX_PRICE_AGE_HOURS = positiveEnv('VALUABLE_SYMBOLS_MAX_PRICE_AGE_HOURS', 72);
const MAX_CODAL_REPORT_AGE_DAYS = positiveEnv('VALUABLE_SYMBOLS_MAX_CODAL_REPORT_AGE_DAYS', 540);
let cachedResults = [];
let cachedEvaluatedAt = null;
let cachedEvaluationStatus = 'unknown';
let cachedDiagnostics = null;
let persistenceReadAt = 0;
let persistenceReadInFlight = null;
let evaluationInFlight = null;
let evaluationRunId = 0;
const EVALUATION_TIMEOUT_MS = positiveEnv('VALUABLE_SYMBOLS_EVALUATION_TIMEOUT_MS', 8 * 60 * 1000);

async function getStoredValuableSymbols({ force = false } = {}) {
  const memoryValue = centralCache.get('market:valuable-symbols');
  if (!force && memoryValue) return memoryValue;
  if (!force && Date.now() - persistenceReadAt < 5000 && cachedEvaluatedAt) {
    return { results: cachedResults, evaluatedAt: cachedEvaluatedAt, snapshotId: null, evaluationStatus: cachedEvaluationStatus, diagnostics: cachedDiagnostics };
  }
  if (persistenceReadInFlight) return persistenceReadInFlight;
  persistenceReadInFlight = (async () => {
    const row = await prisma.appConfig.findUnique({ where: { key: PERSISTENCE_KEY } });
    let payload = null;
    try { payload = row?.value ? JSON.parse(row.value) : null; } catch (_) { payload = null; }
    const hasPersistedEvaluation = payload && Array.isArray(payload.results) &&
      (payload.results.length > 0 || payload.evaluationStatus === 'completed_no_qualified_symbols');
    if (hasPersistedEvaluation) {
      cachedResults = payload.results.slice(0, MAX_RESULTS);
      cachedEvaluatedAt = payload.evaluatedAt || null;
      cachedEvaluationStatus = payload.evaluationStatus || 'completed_with_results';
      cachedDiagnostics = payload.diagnostics || null;
    } else {
      // A forced read is authoritative: if no valid durable snapshot exists,
      // do not keep an unrelated process-local result alive.
      cachedResults = [];
      cachedEvaluatedAt = null;
      cachedEvaluationStatus = 'unknown';
      cachedDiagnostics = null;
      centralCache.invalidate('market:valuable-symbols');
    }
    persistenceReadAt = Date.now();
    const result = {
      results: cachedResults, evaluatedAt: cachedEvaluatedAt,
      snapshotId: hasPersistedEvaluation ? (payload?.snapshotId ?? null) : null,
      snapshotUpdatedAt: hasPersistedEvaluation ? (payload?.snapshotUpdatedAt || null) : null,
      evaluationStatus: cachedEvaluationStatus, diagnostics: cachedDiagnostics
    };
    if (hasPersistedEvaluation) centralCache.set('market:valuable-symbols', result);
    return result;
  })();
  try { return await persistenceReadInFlight; }
  finally { persistenceReadInFlight = null; }
}

async function persistValuableSymbols(results, evaluatedAt, snapshotId = null, options = {}) {
  if (!Array.isArray(results)) return false;
  const evaluationStatus = options.evaluationStatus || (results.length ? 'completed_with_results' : null);
  if (!results.length && evaluationStatus !== 'completed_no_qualified_symbols') return false;
  const payload = {
    results: results.slice(0, MAX_RESULTS),
    evaluatedAt,
    evaluationStatus,
    diagnostics: options.diagnostics || null,
    snapshotId: snapshotId === null ? null : Number(snapshotId),
    snapshotUpdatedAt: results.reduce((latest, item) => {
      const candidate = parseTimestamp(item?.marketUpdatedAt);
      return candidate !== null && (latest === null || candidate > latest) ? candidate : latest;
    }, null) === null ? null : new Date(results.reduce((latest, item) => {
      const candidate = parseTimestamp(item?.marketUpdatedAt);
      return candidate !== null && (latest === null || candidate > latest) ? candidate : latest;
    }, null)).toISOString(),
    source: 'shared-market-db+codal'
  };
  await prisma.appConfig.upsert({
    where: { key: PERSISTENCE_KEY },
    create: { key: PERSISTENCE_KEY, value: JSON.stringify(payload) },
    update: { value: JSON.stringify(payload), updatedAt: new Date() }
  });
  cachedResults = payload.results;
  cachedEvaluatedAt = evaluatedAt;
  cachedEvaluationStatus = evaluationStatus;
  cachedDiagnostics = payload.diagnostics;
  persistenceReadAt = Date.now();
  centralCache.set('market:valuable-symbols', {
    results: cachedResults, evaluatedAt: cachedEvaluatedAt, snapshotId: payload.snapshotId,
    snapshotUpdatedAt: payload.snapshotUpdatedAt, evaluationStatus: cachedEvaluationStatus,
    diagnostics: cachedDiagnostics
  });
  return true;
}

function rankValuableSymbols(results, limit = MAX_RESULTS) {
  return (Array.isArray(results) ? [...results] : [])
    .sort((a, b) => {
      const scoreA = toNumber(a?.score);
      const scoreB = toNumber(b?.score);
      // A missing fundamental valuation is unknown, not a perfect technical-only
      // composite score. Keep such funds eligible, but rank scored candidates first.
      if (scoreA === null && scoreB !== null) return 1;
      if (scoreA !== null && scoreB === null) return -1;
      if (scoreA !== null && scoreB !== null && scoreA !== scoreB) return scoreB - scoreA;
      return (toNumber(b?.technicalScore) || 0) - (toNumber(a?.technicalScore) || 0) ||
        String(a?.symbol || '').localeCompare(String(b?.symbol || ''), 'fa');
    })
    .slice(0, Math.max(1, Math.min(Number(limit) || MAX_RESULTS, MAX_RESULTS)));
}

function positiveEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function parseTimestamp(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function isFreshTimestamp(value, maxAgeMs, now = Date.now()) {
  const timestamp = parseTimestamp(value);
  return timestamp !== null && timestamp <= now + 5 * 60 * 1000 &&
    now - timestamp <= maxAgeMs;
}

function getMarketSession(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const minuteOfDay = Number(values.hour || 0) * 60 + Number(values.minute || 0);
  const isOpen = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'].includes(values.weekday) &&
    minuteOfDay >= 540 && minuteOfDay <= 750;
  return { status: isOpen ? 'OPEN' : 'CLOSED', isOpen };
}

function tehranDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', calendar: 'gregory' }).format(date);
}

function historyContainsCurrentMarketDay(history, now = new Date()) {
  if (!Array.isArray(history) || !history.length) return false;
  const latest = Math.max(...history.map(row => parseTimestamp(row && row.date)).filter(value => value !== null));
  if (!Number.isFinite(latest)) return false;
  return new Date(latest).toISOString().slice(0, 10) === tehranDateKey(now);
}

function isFreshHistory(history, now = Date.now()) {
  if (!Array.isArray(history) || history.length < MIN_HISTORY) return false;
  const timestamps = history.map(row => parseTimestamp(row && row.date));
  if (timestamps.some(value => value === null) || timestamps.length < MIN_HISTORY) return false;
  const dayKeys = timestamps.map(value => new Date(value).toISOString().slice(0, 10));
  // Reject duplicate daily candles and impossible future dates, but do not reject
  // a complete, otherwise valid history merely because its latest candle is 40+ days old.
  if (new Set(dayKeys).size !== dayKeys.length) return false;
  const latest = Math.max(...timestamps);
  return latest <= now + 24 * 60 * 60 * 1000;
}

// Convert a Jalali date (the format normally returned by Codal) to a comparable
// approximate day number. The approximation is sufficient for a conservative age gate.
function jalaliDayNumber(year, month, day) {
  const monthStarts = [0, 31, 62, 93, 124, 155, 186, 216, 246, 276, 306, 336];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const monthLength = month <= 6 ? 31 : month <= 11 ? 30 : 30;
  if (day > monthLength) return null;
  return year * 365 + monthStarts[month - 1] + day;
}

function currentJalaliDayNumber(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: 'numeric', day: 'numeric'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return jalaliDayNumber(Number(values.year), Number(values.month), Number(values.day));
}

function getReportAgeDays(value, now = new Date()) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year >= 1300 && year < 1600) {
    const reportDay = jalaliDayNumber(year, month, day);
    const currentDay = currentJalaliDayNumber(now);
    if (reportDay === null || currentDay === null || reportDay > currentDay) return null;
    return currentDay - reportDay;
  }
  const timestamp = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(timestamp) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const age = (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - timestamp) / 86400000;
  return age < 0 ? null : age;
}

const MAX_SUPPORT_DISTANCE_ATR = positiveEnv('VALUABLE_SYMBOLS_MAX_SUPPORT_DISTANCE_ATR', 1.25);

function calculateWilderRsi(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length <= period) return null;
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = closes[index] - closes[index - 1];
    averageGain += Math.max(0, change);
    averageLoss += Math.max(0, -change);
  }
  averageGain /= period;
  averageLoss /= period;
  for (let index = period + 1; index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    averageGain = (averageGain * (period - 1) + Math.max(0, change)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(0, -change)) / period;
  }
  if (averageLoss === 0) return averageGain > 0 ? 100 : 50;
  if (averageGain === 0) return 0;
  return 100 - 100 / (1 + averageGain / averageLoss);
}

function calculateWilderAtr(rows, period = 14) {
  if (!Array.isArray(rows) || rows.length <= period) return null;
  const trueRanges = [];
  for (let index = 1; index < rows.length; index += 1) {
    const high = toNumber(rows[index].high);
    const low = toNumber(rows[index].low);
    const previousClose = toNumber(rows[index - 1].close);
    if (![high, low, previousClose].every(value => value !== null)) return null;
    trueRanges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  if (trueRanges.length < period) return null;
  let atr = trueRanges.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (let index = period; index < trueRanges.length; index += 1) {
    atr = (atr * (period - 1) + trueRanges[index]) / period;
  }
  return Number.isFinite(atr) && atr > 0 ? atr : null;
}

function analyzeTechnical(history, currentPrice) {
  const sourceRows = Array.isArray(history) ? history : [];
  const rows = sourceRows.map((row, index) => ({
    row,
    index,
    timestamp: parseTimestamp(row && row.date),
    open: toNumber(row && row.open),
    high: toNumber(row && row.high),
    low: toNumber(row && row.low),
    close: toNumber(row && row.close)
  })).filter(item => item.timestamp !== null &&
    [item.open, item.high, item.low, item.close].every(value => value !== null && value > 0) &&
    item.high >= Math.max(item.open, item.close, item.low) &&
    item.low <= Math.min(item.open, item.close, item.high))
    .sort((a, b) => a.timestamp - b.timestamp || a.index - b.index)
    .map(item => ({ date: item.row.date, open: item.open, high: item.high, low: item.low, close: item.close }));

  const price = toNumber(currentPrice);
  if (rows.length < MIN_HISTORY || !(price > 0)) return null;

  const closes = rows.map(row => row.close);
  const sma20 = closes.slice(-20).reduce((sum, value) => sum + value, 0) / 20;
  const rsi14 = calculateWilderRsi(closes, 14);
  const atr14 = calculateWilderAtr(rows, 14);
  if (!(sma20 > 0) || !Number.isFinite(rsi14) || !(atr14 > 0)) return null;

  const recent = rows.slice(-10);
  const support = Math.min(...recent.map(row => row.low));
  const resistance = Math.max(...recent.map(row => row.high));
  const lastCandle = rows[rows.length - 1];
  const candleRange = lastCandle.high - lastCandle.low;
  const bullishReaction = candleRange > 0 && lastCandle.close > lastCandle.open &&
    (lastCandle.close - lastCandle.low) / candleRange >= 0.6;
  const supportDistance = price - support;
  const supportDistancePercent = support > 0 ? (supportDistance / support) * 100 : Infinity;
  const supportDistanceAtr = supportDistance / atr14;
  const candlePriceMismatchPercent = lastCandle.close > 0
    ? Math.abs((price - lastCandle.close) / lastCandle.close) * 100
    : Infinity;

  // Evaluate three independent, executable technical setups. RSI above 68 is
  // a momentum condition, not an automatic rejection; the setup and extension
  // from its reference level determine whether the move is still actionable.
  if (!(support > 0 && resistance > support)) return null;

  const previousWindow = closes.slice(-40, -20);
  const recentWindow = closes.slice(-20);
  const previousAverage = previousWindow.length === 20
    ? previousWindow.reduce((sum, value) => sum + value, 0) / 20
    : closes.slice(-10, -5).reduce((sum, value) => sum + value, 0) / Math.max(1, closes.slice(-10, -5).length);
  const recentAverage = recentWindow.reduce((sum, value) => sum + value, 0) / recentWindow.length;
  const risingTrend = recentAverage > previousAverage && price >= sma20;
  const aboveSma = price >= sma20 * 0.995;
  const breakoutDistanceAtr = (price - resistance) / atr14;
  const trendExtensionAtr = (price - sma20) / atr14;

  let setup = null;
  let stopLoss = null;
  let setupRisk = null;

  // Support pullback: preserve the confirmed bullish-reaction requirement.
  if (aboveSma && price > support && rsi14 >= 45 &&
      supportDistanceAtr <= Math.max(MAX_SUPPORT_DISTANCE_ATR, 1.5) &&
      bullishReaction) {
    setup = 'support-pullback';
    stopLoss = support;
  }

  // Breakout/retest: a price above the prior completed-session range is valid
  // when it has not become excessively extended from the breakout level.
  if (!setup && aboveSma && price > resistance && rsi14 >= 50 && rsi14 <= 80 &&
      breakoutDistanceAtr >= 0 && breakoutDistanceAtr <= 1.5) {
    setup = 'breakout-retest';
    stopLoss = Math.max(support, resistance - atr14 * 0.8);
  }

  // Trend continuation: accept strong momentum without demanding a fresh
  // bullish candle at support, while capping extension to avoid chasing.
  if (!setup && risingTrend && rsi14 >= 50 && rsi14 <= 82 &&
      trendExtensionAtr >= 0 && trendExtensionAtr <= 2.5) {
    setup = 'trend-continuation';
    stopLoss = Math.max(sma20, price - atr14 * 1.5);
  }

  if (!setup || !(stopLoss > 0 && stopLoss < price)) return null;
  setupRisk = price - stopLoss;
  if (!(setupRisk > 0)) return null;

  const momentumBonus = rsi14 > 68 ? Math.min(8, (rsi14 - 68) * 0.5) : 0;
  const baseScore = 100 - Math.abs(58 - Math.min(rsi14, 72));
  return {
    score: Math.max(0, Math.min(100, Math.round(baseScore + momentumBonus))),
    currentPrice: price,
    entryPrice: price,
    targetPrice: price + setupRisk * 2,
    stopLoss,
    sma20,
    rsi14: Number(rsi14.toFixed(2)),
    atr14: Number(atr14.toFixed(2)),
    support,
    resistance,
    entryConfirmation: setup,
    supportDistancePercent: Number(supportDistancePercent.toFixed(2)),
    supportDistanceAtr: Number(supportDistanceAtr.toFixed(2)),
    breakoutDistanceAtr: Number(breakoutDistanceAtr.toFixed(2)),
    trendExtensionAtr: Number(trendExtensionAtr.toFixed(2)),
    candlePriceMismatchPercent: Number(candlePriceMismatchPercent.toFixed(2))
  };
}

function analyzeFundamental(items, now = new Date()) {
  for (const item of Array.isArray(items) ? items : []) {
    if (typeof fundamentalAnalysis.isScoringFinancialStatement === 'function' &&
        !fundamentalAnalysis.isScoringFinancialStatement(item)) continue;
    const metrics = item && item.financialMetrics;
    const reportDate = item && item.publishDate;
    const reportAgeDays = getReportAgeDays(reportDate, now);
    if (!metrics || reportAgeDays === null || reportAgeDays > MAX_CODAL_REPORT_AGE_DAYS) continue;
    const eps = toNumber(metrics.eps);
    const netProfit = toNumber(metrics.netProfit);
    if (!((eps !== null && eps > 0) || (netProfit !== null && netProfit > 0))) continue;
    const numericMetrics = {
      revenue: { value: toNumber(metrics.revenue) },
      operatingProfit: { value: toNumber(metrics.operatingProfit) },
      netProfit: { value: netProfit },
      assets: { value: toNumber(metrics.assets) },
      liabilities: { value: toNumber(metrics.liabilities) },
      equity: { value: toNumber(metrics.equity) },
      eps: { value: eps }
    };
    const scored = fundamentalScoreService.calculateFundamentalScore(numericMetrics);
    if (scored.score === null) continue;
    return {
      score: scored.score, scoreStatus: scored.status, scoreCoverage: scored.coverage,
      scoreComponents: scored.components,
      eps, netProfit, revenue: toNumber(metrics.revenue),
      reportTitle: item.title || null, reportDate, reportAgeDays: Math.floor(reportAgeDays),
      source: 'codal', scoringMethod: 'shared-fundamental-score-v2'
    };
  }
  return null;
}


function toCodalAnnouncement(item) {
  const raw = item && item.raw && typeof item.raw === 'object' ? item.raw : {};
  return {
    ...raw,
    title: item?.title || raw.title || raw.Title || '',
    date_publish: item?.publishDate || raw.date_publish || raw.datePublish || raw.date_send || raw.dateSend || '',
    link_excel: item?.excelUrl || raw.link_excel || raw.linkExcel || '',
    link_attachment: item?.attachmentUrl || raw.link_attachment || raw.linkAttachment || '',
    link_pdf: item?.pdfUrl || raw.link_pdf || raw.linkPdf || '',
    link: item?.url || raw.url || raw.link || '',
    category: raw.category ?? raw.categoryId ?? raw.category_id ?? '',
    categoryName: raw.categoryName ?? raw.category_name ?? ''
  };
}

function metricValue(metrics, key) {
  const entry = metrics && metrics[key];
  return toNumber(entry && typeof entry === 'object' && Object.prototype.hasOwnProperty.call(entry, 'value')
    ? entry.value
    : entry);
}

function classifyInstrumentForFundamentalEvaluation(row) {
  const source = row && typeof row === 'object' ? row : {};
  const textFields = [source.name, source.companyName, source.l30, source.instrumentType,
    source.instrument_type, source.securityType, source.security_type, source.marketType,
    source.market_type, source.assetType, source.asset_type]
    .filter(value => typeof value === 'string').join(' ').replace(/\s+/g, ' ').trim();
  const explicitFundFlag = [source.isFund, source.isETF, source.isEtf, source.isInvestmentFund]
    .some(value => value === true || value === 1 || value === '1');
  const fundType = /fund|etf|investment fund|mutual fund/i.test(textFields) || [String.fromCharCode(0x0635, 0x646, 0x62f, 0x648, 0x642), String.fromCharCode(0x0635, 0x06a9, 0x0648, 0x06a9)].some(keyword => textFields.includes(keyword));
  return explicitFundFlag || fundType
    ? { category: 'fund_or_etf', fundamentalApplicable: false, reasonCode: 'FUNDAMENTAL_NOT_APPLICABLE_FOR_FUND' }
    : { category: 'operating_company_or_unclassified', fundamentalApplicable: true, reasonCode: null };
}

function buildFundamentalPrecheckDiagnostics(items, now = new Date()) {
  const rows = Array.isArray(items) ? items : [];
  const statementLike = rows.filter(item => {
    const title = String(item?.title || '').replace(/[\u200c\u200f\u200e]/g, ' ').replace(/[يى]/g, 'ی').replace(/\s+/g, ' ');
    return /صورت مالی|صورت های مالی|صورتهای مالی|اطلاعات و صورت مالی|اطلاعات و صورت های مالی|صورت وضعیت مالی|ترازنامه|سود و زیان|صورت سود و زیان|financial statement/i.test(title) && !/گزارش فعالیت ماهانه|فعالیت ماهانه/i.test(title);
  });
  const issuerValid = statementLike.filter(item =>
    typeof fundamentalAnalysis.isScoringFinancialStatement !== 'function' ||
    fundamentalAnalysis.isScoringFinancialStatement(item)
  );
  const invalidIssuerScope = statementLike.length - issuerValid.length;
  const dated = issuerValid.map(item => ({ item, ageDays: getReportAgeDays(item?.publishDate, now) }));
  const invalidDates = dated.filter(x => x.ageDays === null).length;
  const expiredReports = dated.filter(x => x.ageDays !== null && x.ageDays > MAX_CODAL_REPORT_AGE_DAYS).length;
  const recent = dated.filter(x => x.ageDays !== null && x.ageDays <= MAX_CODAL_REPORT_AGE_DAYS);
  const directPositive = recent.some(({ item }) => {
    const metrics = item?.financialMetrics || {};
    const eps = toNumber(metrics.eps);
    const profit = toNumber(metrics.netProfit);
    return (eps !== null && eps > 0) || (profit !== null && profit > 0);
  });
  let reasonCode = null;
  if (!rows.length) reasonCode = 'NO_CODAL_REPORTS';
  else if (!statementLike.length) reasonCode = 'NO_FINANCIAL_STATEMENT';
  else if (!issuerValid.length) reasonCode = 'ISSUER_SCOPE_MISMATCH';
  else if (!recent.length) reasonCode = expiredReports
    ? 'FINANCIAL_REPORT_EXPIRED'
    : 'FINANCIAL_REPORT_DATE_INVALID';
  else if (!directPositive) reasonCode = 'FINANCIAL_METRICS_REQUIRE_DOCUMENT_EXTRACTION';
  return {
    reportCount: rows.length, statementLikeReportCount: statementLike.length,
    issuerScopeRejectedCount: invalidIssuerScope, issuerScopedStatementCount: issuerValid.length,
    invalidReportDateCount: invalidDates, expiredReportCount: expiredReports,
    recentScoringReportCount: recent.length, reasonCode
  };
}
async function analyzeFundamentalWithDocuments(items, now = new Date(), options = {}) {
  // Preserve the fast path when the provider already supplies real numeric values.
  const direct = analyzeFundamental(items, now);
  const precheck = buildFundamentalPrecheckDiagnostics(items, now);
  const detailed = (fundamental, diagnostics) => options.includeDiagnostics ? { fundamental, diagnostics: { ...precheck, ...diagnostics } } : fundamental;
  if (direct) return detailed(direct, { accepted: true, reasonCode: null, score: direct.score, coverage: direct.scoreCoverage ?? null });
  if (!precheck.issuerScopedStatementCount) return detailed(null, { accepted: false, reasonCode: precheck.reasonCode || 'NO_FINANCIAL_STATEMENT', message: precheck.reasonCode === 'ISSUER_SCOPE_MISMATCH' ? 'گزارش موجود مربوط به ناشر دیگری است و به این نماد قابل انتساب نیست.' : 'گزارش صورت مالی متعلق به ناشر اصلی در داده‌های موجود وجود ندارد.' });

  const recentReports = (Array.isArray(items) ? items : []).filter(item => {
    const age = getReportAgeDays(item?.publishDate, now);
    if (age === null || age > MAX_CODAL_REPORT_AGE_DAYS) return false;
    return Boolean(item?.excelUrl || item?.attachmentUrl || item?.pdfUrl || item?.url ||
      item?.raw?.link_excel || item?.raw?.link_attachment || item?.raw?.link_pdf || item?.raw?.link);
  });
  if (!recentReports.length) return detailed(null, { accepted: false, reasonCode: precheck.reasonCode || 'NO_RECENT_FINANCIAL_DOCUMENT_LINK', message: 'گزارش مالی معتبر و دارای پیوند سند برای استخراج وجود ندارد.' });

  const announcements = recentReports.map(toCodalAnnouncement);
  const extracted = await fundamentalAnalysis.analyzeAnnouncements({ announcements, allowDocumentFallback: options.allowDocumentFallback !== false });
  const metrics = extracted?.numericData?.metrics || {};
  const documentDiagnostics = (extracted?.financialDocuments || []).map(doc => ({ title: doc.announcement?.title || null, publishDate: doc.announcement?.publishDate || doc.announcement?.date_publish || null, issuerScopeValid: doc.scoringEligible !== false, available: Boolean(doc.available), cached: Boolean(doc.cached), sourceType: doc.sourceType || null, reason: doc.reason || null, extractedMetricCount: Object.keys(doc.metrics || {}).length }));
  const extractionDiagnostics = { extractedMetricCount: Number(extracted?.numericData?.quality?.extractedMetricCount) || Object.keys(metrics).length, coreMetricCount: Number(extracted?.numericData?.quality?.coreMetricCount) || 0, dataQualityErrors: extracted?.numericData?.quality?.errors || [], dataQualityWarnings: extracted?.numericData?.quality?.warnings || [], scoreStatus: extracted?.scoreStatus || null, coverage: Number.isFinite(Number(extracted?.scoreCoverage)) ? Number(extracted.scoreCoverage) : null, documents: documentDiagnostics };
  const eps = metricValue(metrics, 'eps');
  const netProfit = metricValue(metrics, 'netProfit');
  const usableDocuments = documentDiagnostics.filter(doc => doc.available);
  if (extracted?.scoreStatus === 'invalid-data' && (extractionDiagnostics.dataQualityErrors || []).length) return detailed(null, { accepted: false, reasonCode: 'FUNDAMENTAL_DATA_QUALITY_REJECTED', message: 'کنترل کیفیت، داده‌های بنیادی استخراج‌شده را ناسازگار یا نامعتبر تشخیص داد.', ...extractionDiagnostics });
  if (!usableDocuments.length) return detailed(null, { accepted: false, reasonCode: documentDiagnostics.some(doc => /DOCUMENT_NOT_CACHED_NETWORK_DISABLED/.test(doc.reason || '')) ? 'FINANCIAL_DOCUMENT_NOT_CACHED' : 'FINANCIAL_DOCUMENT_EXTRACTION_FAILED', message: 'از گزارش مالی قابل انتساب، داده عددی قابل استفاده در کش اسناد به دست نیامد.', ...extractionDiagnostics });
  if (!((eps !== null && eps > 0) || (netProfit !== null && netProfit > 0))) return detailed(null, { accepted: false, reasonCode: 'NO_POSITIVE_EPS_OR_NET_PROFIT', message: 'پس از استخراج سند، EPS و سود خالص مثبت و قابل اتکا به دست نیامد.', ...extractionDiagnostics });
  const scoreCoverage = Number(extracted.scoreCoverage);
  if (!Number.isFinite(Number(extracted.score)) || extracted.scoreStatus !== 'calculated') return detailed(null, { accepted: false, reasonCode: extracted?.scoreStatus === 'invalid-data' && (extractionDiagnostics.dataQualityErrors || []).length ? 'FUNDAMENTAL_DATA_QUALITY_REJECTED' : 'FUNDAMENTAL_SCORE_NOT_CALCULATED', message: extracted?.scoreStatus === 'invalid-data' ? 'کنترل کیفیت، داده‌های بنیادی استخراج‌شده را ناسازگار یا نامعتبر تشخیص داد.' : 'امتیاز بنیادی به‌صورت معتبر محاسبه نشد.', ...extractionDiagnostics });
  if (!Number.isFinite(scoreCoverage) || scoreCoverage < fundamentalScoreService.MIN_FUNDAMENTAL_SCORE_COVERAGE) return detailed(null, { accepted: false, reasonCode: 'FUNDAMENTAL_COVERAGE_BELOW_MINIMUM', message: 'پوشش داده‌های بنیادی کمتر از حداقل مجاز است.', ...extractionDiagnostics });

  const document = (extracted.financialDocuments || []).find(item => {
    if (!item?.available || item?.scoringEligible === false) return false;
    const age = getReportAgeDays(
      item.announcement?.publishDate || item.announcement?.date_publish || item.announcement?.date_send,
      now
    );
    return age !== null && age <= MAX_CODAL_REPORT_AGE_DAYS &&
      (metricValue(item.metrics, 'eps') > 0 || metricValue(item.metrics, 'netProfit') > 0 ||
       metricValue(metrics, 'eps') > 0 || metricValue(metrics, 'netProfit') > 0);
  });
  if (!document) return detailed(null, { accepted: false, reasonCode: 'NO_USABLE_ISSUER_FINANCIAL_DOCUMENT', message: 'سند مالی قابل استفاده و متعلق به ناشر اصلی پیدا نشد.', ...extractionDiagnostics });
  const announcement = document.announcement;
  const reportDate = announcement?.publishDate || announcement?.date_publish || announcement?.date_send || null;
  const reportAgeDays = getReportAgeDays(reportDate, now);
  if (reportAgeDays === null || reportAgeDays > MAX_CODAL_REPORT_AGE_DAYS) return detailed(null, { accepted: false, reasonCode: reportAgeDays === null ? 'FINANCIAL_REPORT_DATE_INVALID' : 'FINANCIAL_REPORT_EXPIRED', message: 'تاریخ گزارش مالی نامعتبر یا خارج از بازه مجاز است.', ...extractionDiagnostics });

  return detailed({
    score: Number(extracted.score),
    eps,
    netProfit,
    revenue: metricValue(metrics, 'revenue'),
    reportTitle: announcement?.title || null,
    reportDate,
    reportAgeDays: Math.floor(reportAgeDays),
    source: 'codal-financial-documents',
    extractedMetricCount: Number(extracted.numericData?.quality?.extractedMetricCount) || Object.keys(metrics).length,
    scoreCoverage,
    scoreStatus: extracted.scoreStatus,
    scoreComponents: extracted.scoreComponents || [],
    scoringMethod: 'shared-fundamental-score-v2'
  }, { accepted: true, reasonCode: null, ...extractionDiagnostics });
}


function assertEvaluationRun(runId) {
  if (runId !== evaluationRunId) {
    const error = new Error('Valuable-symbols evaluation exceeded its time limit and was superseded');
    error.code = 'VALUABLE_SYMBOLS_RUN_SUPERSEDED';
    throw error;
  }
}

async function evaluateValuableSymbols({ limit = MAX_RESULTS, now = new Date(), allowClosedRecovery = false, allowCodalLiveFallback = true, allowHistorySupplement = true, diagnosticOnly = false } = {}) {
  if (evaluationInFlight) return evaluationInFlight;
  const runId = ++evaluationRunId;
  let timer;
  const work = evaluateValuableSymbolsInternal({ limit, now, allowClosedRecovery, allowCodalLiveFallback, allowHistorySupplement, diagnosticOnly, runId });
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (evaluationRunId === runId) evaluationRunId += 1;
      const error = new Error('Valuable-symbols evaluation timed out');
      error.code = 'VALUABLE_SYMBOLS_EVALUATION_TIMEOUT';
      reject(error);
    }, EVALUATION_TIMEOUT_MS);
  });
  const wrapped = Promise.race([work, timeout]).finally(() => {
    clearTimeout(timer);
    if (evaluationInFlight === wrapped) evaluationInFlight = null;
  });
  evaluationInFlight = wrapped;
  return wrapped;
}

async function evaluateValuableSymbolsInternal({ limit = MAX_RESULTS, now = new Date(), allowClosedRecovery = false, allowCodalLiveFallback = true, allowHistorySupplement = true, diagnosticOnly = false, runId } = {}) {
  assertEvaluationRun(runId);
  const nowMs = now.getTime();
  const marketSession = getMarketSession(now);
  const activeSnapshot = await marketSnapshotService.getActiveSnapshot();
  assertEvaluationRun(runId);
  if (!activeSnapshot || !activeSnapshot.id || !activeSnapshot.activatedAt) {
    assertEvaluationRun(runId);
    return (await getStoredValuableSymbols({ force: true })).results;
  }
  const snapshotId = Number(activeSnapshot.id);
  const activatedAtMs = parseTimestamp(activeSnapshot.activatedAt);
  // During the session, only evaluate after a recently activated, verified snapshot.
  // After hours, permit the last verified snapshot solely for empty-list recovery.
  if (marketSession.isOpen && (!isFreshTimestamp(activeSnapshot.activatedAt, 5 * 60 * 1000, nowMs))) {
    console.log('[VALUABLE SYMBOLS] Skipping: no recently activated market snapshot');
    return (await getStoredValuableSymbols({ force: true })).results;
  }
  if (!marketSession.isOpen && !allowClosedRecovery) return (await getStoredValuableSymbols({ force: true })).results;
  const marketCurrent = await prisma.marketCurrent.findFirst({ orderBy: [{ marketDate: 'desc' }], select: { marketDate: true } });
  const historyMarketDate = marketCurrent?.marketDate || new Date(tehranDateKey(now) + 'T00:00:00.000Z');
  const diagnostics = { snapshotId, marketStatus: marketSession.status, marketRows: 0, eligiblePrices: 0, staleOrInvalidPrices: 0, historyRequests: 0, cachedHistoryHits: 0, validHistory: 0, invalidHistory: 0, missingCurrentDayHistory: 0, technicalQualified: 0, invalidTechnical: 0, codalLookups: 0, fundamentalQualified: 0, invalidFundamentals: 0, fundamentalRejections: [], fundamentalRejectionOverflow: 0,
    fundamentalCompanyEvaluated: 0, fundamentalFundEvaluated: 0, fundamentalFundPartial: 0, fundamentalFundDiagnostics: [],
    fundamentalNotApplicable: 0, fundamentalNotApplicableSymbols: [], candidateErrors: 0, persisted: false };
  // Read the exact verified snapshot being evaluated. Do not truncate the universe
  // through marketSymbolCurrent's row limit or rank candidates by traded value.
  const symbols = await marketSnapshotService.getActiveSymbols();
  assertEvaluationRun(runId);
  diagnostics.marketRows = Array.isArray(symbols) ? symbols.length : 0;
  const candidates = symbols
    .map(row => row && ({ ...row, updatedAt: row.updatedAt || activeSnapshot.activatedAt }))
    .filter(row => row && row.symbol && toNumber(row.lastPrice) > 0 && toNumber(row.closePrice) > 0 &&
      isFreshTimestamp(row.updatedAt, MAX_PRICE_AGE_HOURS * 60 * 60 * 1000, nowMs));
  diagnostics.eligiblePrices = candidates.length;
  diagnostics.staleOrInvalidPrices = Math.max(0, diagnostics.marketRows - candidates.length);
  const results = [];
  let codalLookups = 0;
  for (const row of candidates) {
    try {
      const history = await centralTechnicalCache.getEngineTechnicalHistory({
        prisma, brsService, symbol: row.symbol, marketDate: historyMarketDate,
        minimumCandles: MIN_HISTORY,
        // The active technical cache contains the last completed session. Do not require today's candle.
        includeCurrentSession: false,
        requireCurrentSession: false,
        historyField: 'valuableHistoryCandles',
        supplementOnlyWhenCacheMissing: true,
        allowSupplement: allowHistorySupplement,
        onCacheHit: () => { diagnostics.cachedHistoryHits += 1; },
        onSupplement: () => { diagnostics.historyRequests += 1; }
      });
      assertEvaluationRun(runId);
      if (!isFreshHistory(history, nowMs)) { diagnostics.invalidHistory += 1; continue; }
      diagnostics.validHistory += 1;
      const technical = analyzeTechnical(history, row.lastPrice);
      if (!technical) { diagnostics.invalidTechnical += 1; continue; }
      diagnostics.technicalQualified += 1;
      const instrumentClassification = classifyInstrumentForFundamentalEvaluation(row);
      if (!instrumentClassification.fundamentalApplicable) {
        const fundFundamental = fundFundamentalEvaluation.analyzeFundFundamental(row);
        diagnostics.fundamentalFundEvaluated += 1;
        diagnostics.fundamentalQualified += 1;
        if (fundFundamental.scoreStatus === 'partial' || fundFundamental.scoreStatus === 'unavailable') {
          diagnostics.fundamentalFundPartial += 1;
        }
        if (diagnostics.fundamentalFundDiagnostics.length < 250) {
          diagnostics.fundamentalFundDiagnostics.push({
            symbol: row.symbol, score: fundFundamental.score, scoreStatus: fundFundamental.scoreStatus,
            scoreCoverage: fundFundamental.scoreCoverage, missingMetrics: fundFundamental.missingMetrics
          });
        }
        const priceTimestamp = parseTimestamp(row.updatedAt);
        results.push({
          symbol: row.symbol, name: row.name || row.symbol, sector: row.sector || null,
          ...technical,
          technicalScore: technical.score,
          score: fundFundamental.score === null
            ? null
            : Math.round(technical.score * 0.6 + fundFundamental.score * 0.4),
          fundamental: fundFundamental,
          instrumentCategory: 'fund_or_etf',
          source: 'shared-market-db+fund-market-data',
          marketUpdatedAt: new Date(priceTimestamp).toISOString(),
          marketSnapshotId: snapshotId,
          marketDataAgeMinutes: Math.max(0, Math.floor((nowMs - priceTimestamp) / 60000)),
          marketStatus: marketSession.status,
          evaluatedAt: now.toISOString()
        });
        continue;
      }
      diagnostics.fundamentalCompanyEvaluated += 1;
      codalLookups += 1;
      diagnostics.codalLookups = codalLookups;
      // Read the central CODAL snapshot first. If this issuer has no financial
      // statement there, fetch it from CODAL and persist the response into that
      // same durable snapshot so later candidates/runs reuse it without refetching.
      const reports = await codal.getReports({ symbol: row.symbol, limit: 30, allowLiveFallback: allowCodalLiveFallback });
      assertEvaluationRun(runId);
      const fundamentalEvaluation = await analyzeFundamentalWithDocuments(reports.items, now, { includeDiagnostics: true, allowDocumentFallback: !diagnosticOnly });
      const fundamental = fundamentalEvaluation.fundamental;
      assertEvaluationRun(runId);
      if (!fundamental) { diagnostics.invalidFundamentals += 1; const rejection = { symbol: row.symbol, name: row.name || row.symbol, instrumentCategoryHint: /صندوق/.test(String(row.name || '')) ? 'fund_or_etf_name_match' : 'company_or_other', codalSource: reports.source || null, snapshotId: reports.snapshotId || null, fallbackUsed: Boolean(reports.fallbackUsed), reportCount: reports.items?.length || 0, reports: (reports.items || []).slice(0, 5).map(item => ({ title: item.title || null, publishDate: item.publishDate || null, reportType: item.reportType || null, companyName: item.companyName || null })), ...fundamentalEvaluation.diagnostics }; if (diagnostics.fundamentalRejections.length < 250) diagnostics.fundamentalRejections.push(rejection); else diagnostics.fundamentalRejectionOverflow += 1; continue; }
      diagnostics.fundamentalQualified += 1;
      const priceTimestamp = parseTimestamp(row.updatedAt);
      results.push({
        symbol: row.symbol, name: row.name || row.symbol, sector: row.sector || null,
        ...technical,
        technicalScore: technical.score,
        score: Math.round(technical.score * 0.6 + fundamental.score * 0.4),
        fundamental, source: 'shared-market-db+codal',
        marketUpdatedAt: new Date(priceTimestamp).toISOString(),
        marketSnapshotId: snapshotId,
        marketDataAgeMinutes: Math.max(0, Math.floor((nowMs - priceTimestamp) / 60000)),
        marketStatus: marketSession.status,
        evaluatedAt: now.toISOString()
      });
    } catch (error) {
      if (error?.code === 'VALUABLE_SYMBOLS_RUN_SUPERSEDED') throw error;
      // Missing, malformed, or expired inputs disqualify the candidate; no synthetic fallback data.
      diagnostics.candidateErrors += 1;
      console.warn('[VALUABLE SYMBOLS] Candidate evaluation failed for ' + String(row?.symbol || 'unknown') + ': ' + error.message);
      continue;
    }
  }
  const rankedResults = rankValuableSymbols(results, limit);
  // The market rows are captured once before candidate evaluation. A newer
  // snapshot can become active while history/Codal requests are in flight;
  // discarding the entire run in that case can prevent persistence indefinitely
  // when the market snapshot refresh cadence is shorter than evaluation time.
  // Each result still carries its captured price timestamp and is revalidated
  // against the shared market data by the read endpoint before being displayed.
  assertEvaluationRun(runId);
  // A completed empty scan is a real result only when price coverage and
  // technical-history coverage meet minimum thresholds and no candidate-level
  // exception interrupted the run. If technical setups existed but none had
  // usable fundamentals, preserve the previous evaluation instead.
  const minimumPriceRows = Math.max(1, Math.ceil(diagnostics.marketRows * 0.5));
  const minimumUsableHistory = Math.min(diagnostics.eligiblePrices, Math.max(3, Math.ceil(diagnostics.eligiblePrices * 0.25)));
  const evaluationSucceeded = diagnostics.marketRows > 0 && diagnostics.eligiblePrices >= minimumPriceRows &&
    diagnostics.validHistory >= minimumUsableHistory && diagnostics.candidateErrors === 0 &&
    (diagnostics.technicalQualified === 0 || diagnostics.fundamentalQualified > 0 || diagnostics.fundamentalNotApplicable > 0);
  if (diagnosticOnly) return { results: rankedResults, diagnostics, evaluationStatus: evaluationSucceeded ? (rankedResults.length ? 'completed_with_results' : 'completed_no_qualified_symbols') : 'insufficient_data_or_partial_failure' };

  if (evaluationSucceeded) {
    const evaluationStatus = rankedResults.length ? 'completed_with_results' : 'completed_no_qualified_symbols';
    await persistValuableSymbols(rankedResults, now.toISOString(), snapshotId, {
      evaluationStatus, diagnostics: { ...diagnostics, persisted: true, rankedResults: rankedResults.length }
    });
    diagnostics.persisted = true;
    console.log('[VALUABLE SYMBOLS] Evaluation diagnostics: ' + JSON.stringify({ ...diagnostics, evaluationStatus, rankedResults: rankedResults.length }));
    return cachedResults;
  }
  const stored = await getStoredValuableSymbols({ force: true });
  console.warn('[VALUABLE SYMBOLS] Evaluation not persisted because inputs were insufficient or incomplete: ' + JSON.stringify({ ...diagnostics, evaluationStatus: 'insufficient_data_or_partial_failure', storedResults: stored.results.length }));
  return stored.results;
}

function getCachedValuableSymbols() {
  return { results: cachedResults, evaluatedAt: cachedEvaluatedAt, evaluationStatus: cachedEvaluationStatus, diagnostics: cachedDiagnostics };
}

module.exports = {
  evaluateValuableSymbols, getCachedValuableSymbols, getStoredValuableSymbols, persistValuableSymbols, analyzeTechnical, analyzeFundamental, analyzeFundamentalWithDocuments, rankValuableSymbols,
  isFreshTimestamp, isFreshHistory, historyContainsCurrentMarketDay, getReportAgeDays, getMarketSession,
  buildFundamentalPrecheckDiagnostics, classifyInstrumentForFundamentalEvaluation,
  analyzeFundFundamental: fundFundamentalEvaluation.analyzeFundFundamental,
  calculateWilderRsi, calculateWilderAtr, MAX_SUPPORT_DISTANCE_ATR
};
