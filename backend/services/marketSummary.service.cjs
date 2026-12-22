'use strict';

const prismaModule = require('../config/prisma.cjs');
const sharedMarketService = require('./sharedMarket.service.cjs');
const centralCache = require('./centralMarketCache.service.cjs');
const MARKET_SUMMARIES_CACHE_KEY = 'market-summary:latest';

function resolvePrismaClient(mod) {
  const candidates = [mod?.prisma, mod?.db, mod?.client, mod?.default, mod];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object') return candidate;
  }
  return null;
}

const prisma = resolvePrismaClient(prismaModule);
if (!prisma) throw new Error('[MarketSummaryService] Prisma client is unavailable.');

function getModel(client, pascal, camel) {
  return client?.[pascal] || client?.[camel] || null;
}
function getMarketSummaryModel() {
  const model = getModel(prisma, 'MarketSummary', 'marketSummary');
  if (!model) throw new Error('[MarketSummaryService] MarketSummary model is unavailable.');
  return model;
}
function getMarketHistoryModel() { return getModel(prisma, 'MarketHistory', 'marketHistory'); }

const TEHRAN_TIMEZONE = 'Asia/Tehran';
const TRADING_DAY_NAMES = new Set(['sat', 'sun', 'mon', 'tue', 'wed']);
// Only the newest successfully persisted market summary is retained.
const SUMMARY_RETENTION_COUNT = 1;
const SAME_DAY_GENERATION_CUTOFF_MINUTES = 12 * 60 + 35;

const FIELD_KEYS = {
  index: ['index', 'index_main', 'index_total', 'index_tepix', 'market_index', 'tedpix', 'overallIndex'],
  changeIndex: ['change_index', 'index_change', 'index_change_value', 'index_diff', 'tepix_change', 'overallChange', 'indexChange'],
  changeIndexPercent: ['changePercent', 'overallChangePercent', 'indexChangePercent', 'index_change_percent', 'percentChange', 'change_index_percent'],
  equalIndex: ['equalWeight_index', 'index_equalWeight', 'index_equal_weight', 'equal_weight_index', 'equal_index', 'indexEqualWeight', 'equalIndex', 'equalWeightedValue'],
  equalChange: ['change_equalWeight_index', 'index_equalWeight_change', 'index_equal_weight_change', 'equal_weight_change', 'equal_change', 'indexEqualWeightChange', 'equalChange', 'equalWeightedChangeValue'],
  equalChangePercent: ['equalWeightedChangePercent', 'equalChangePercent', 'indexEqualWeightChangePercent', 'index_equalWeight_change_percent', 'index_equal_weight_change_percent'],
  marketState: ['state', 'market_state', 'status', 'marketStatus', 'marketState'],
  totalTrades: ['tno', 'total_trades', 'trade_count', 'trades', 'totalTrades', 'tradeCount'],
  totalVolume: ['tvol', 'total_volume', 'volume', 'trade_volume', 'totalVolume', 'tradeVolume'],
  totalValue: ['tval', 'total_value', 'value', 'trade_value', 'totalValue', 'tradeValue'],
  pctClose: ['pcp', 'pCp', 'percent_close', 'close_percent', 'closeChangePercent'],
  pctLast: ['plp', 'pLp', 'percent_last', 'last_percent', 'lastChangePercent'],
  symbol: ['symbol', 'namad', 'l18', 'l30', 'name', 'insCode']
};

function jsonStringifySafe(value) {
  return JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v);
}
function parseJsonSafe(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
}
function normalizeDigits(input) {
  return String(input)
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}
function toNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return Number(value);
  const n = Number(normalizeDigits(String(value)).replace(/[,\u066C\u2009\u202F\s]/g, '').replace(/\u2212/g, '-').trim());
  return Number.isFinite(n) ? n : null;
}
function toBigIntOrNull(value) {
  const n = toNumber(value);
  return n === null ? null : BigInt(Math.trunc(n));
}
function firstString(...values) {
  for (const value of values) if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  return null;
}
function keyVariants(key) {
  const k = String(key || '').trim();
  if (!k) return [];
  const snake = k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  const camel = snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  return [...new Set([k, k.toLowerCase(), snake, camel])];
}
function getValueBySmartKey(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  const lower = new Map(Object.keys(obj).map(k => [k.toLowerCase(), k]));
  for (const variant of keyVariants(key)) {
    const real = lower.get(variant.toLowerCase());
    if (real) return obj[real];
  }
  return undefined;
}
function pickValue(obj, keys, parser = toNumber) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    const value = parser(getValueBySmartKey(obj, key));
    if (value !== null) return value;
  }
  return null;
}
function toDateOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// SQL Server datetime columns can contain Tehran wall-clock values without an
// offset. Prisma exposes those values as UTC-shaped Date objects; serializing
// them with toISOString() makes the UI add Tehran's +03:30 a second time.
function toTehranWallClockISO(value) {
  const d = toDateOrNull(value);
  if (!d) return null;
  const pad = n => String(n).padStart(2, '0');
  const millis = String(d.getUTCMilliseconds()).padStart(3, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${millis}+03:30`;
}
function tehranParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-gregory', {
    timeZone: TEHRAN_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hour12: false, hourCycle: 'h23'
  }).formatToParts(date);
  const out = {};
  for (const p of parts) if (p.type !== 'literal') out[p.type] = p.value;
  return out;
}
function toDateOnlyISO(value) {
  const d = toDateOrNull(value);
  if (!d) return null;
  const p = tehranParts(d);
  return `${p.year}-${p.month}-${p.day}`;
}
function getTehranDayStart(value) {
  const p = tehranParts(toDateOrNull(value) || new Date());
  return new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 0, 0, 0, 0));
}
function parseDateInputToTehranDayStart(input) {
  if (!input) return null;
  const raw = String(input).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return new Date(`${raw}T00:00:00.000Z`);
  const d = toDateOrNull(raw);
  return d ? getTehranDayStart(d) : null;
}
function isTradingDay(date) {
  const weekday = String(tehranParts(date).weekday || '').toLowerCase();
  return TRADING_DAY_NAMES.has(weekday);
}
function isBeforeTodaysGenerationWindow() {
  const p = tehranParts();
  return Number(p.hour) * 60 + Number(p.minute) < SAME_DAY_GENERATION_CUTOFF_MINUTES;
}

function extractMarketDataCandidate(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const candidates = [parsed.data, parsed.marketData, parsed.payload, parsed.result, parsed];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object' && isUsableMarketData(candidate)) return candidate;
  }
  return null;
}
function hasActualTradingActivity(data) {
  if (!data || typeof data !== 'object') return false;
  const trades = pickValue(data, FIELD_KEYS.totalTrades);
  const volume = pickValue(data, FIELD_KEYS.totalVolume);
  const value = pickValue(data, FIELD_KEYS.totalValue);
  // Match the daily generator: a summary requires evidence of actual trading,
  // not merely a stale index snapshot from a holiday.
  return trades > 0 && volume > 0 && value > 0;
}

function isUsableMarketData(data) {
  if (!data || typeof data !== 'object') return false;
  return [
    pickValue(data, FIELD_KEYS.index), pickValue(data, FIELD_KEYS.changeIndex),
    pickValue(data, FIELD_KEYS.equalIndex), pickValue(data, FIELD_KEYS.equalChange),
    pickValue(data, FIELD_KEYS.totalValue), pickValue(data, FIELD_KEYS.totalVolume),
    pickValue(data, FIELD_KEYS.totalTrades)
  ].some(v => v !== null);
}
function isLikelySyntheticMarketData(data) {
  if (!data || typeof data !== 'object') return false;
  const values = [
    pickValue(data, FIELD_KEYS.index), pickValue(data, FIELD_KEYS.changeIndex),
    pickValue(data, FIELD_KEYS.equalIndex), pickValue(data, FIELD_KEYS.equalChange),
    pickValue(data, FIELD_KEYS.totalTrades), pickValue(data, FIELD_KEYS.totalVolume),
    pickValue(data, FIELD_KEYS.totalValue)
  ].filter(v => v !== null);
  if (values.length < 5) return false;
  return values.filter(v => Math.abs(v) >= 1000 && Math.abs(v) % 1000 === 0).length / values.length >= 0.85;
}
function normalizeSymbolsList(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['symbols', 'allSymbols', 'rows', 'list', 'items', 'marketwatch']) {
    if (Array.isArray(data?.[key]) && data[key].length) return data[key];
  }
  return [];
}
function symbolName(row) { return firstString(row?.symbol, row?.l18, row?.l30, row?.name, row?.namad, row?.insCode) || 'نامشخص'; }
function symbolPercent(row) {
  const close = pickValue(row, [...FIELD_KEYS.pctClose, 'changePercent', 'change']);
  if (close !== null) return close;
  const last = pickValue(row, FIELD_KEYS.pctLast);
  if (last !== null) return last;
  const current = pickValue(row, ['lastPrice', 'pl', 'last', 'closingPrice', 'pc', 'close']);
  const previous = pickValue(row, ['yesterday', 'py', 'previousClose']);
  return current !== null && previous !== null && previous !== 0 ? ((current - previous) / previous) * 100 : null;
}
function normalizeMoverList(value) {
  if (!Array.isArray(value)) return [];
  return value.map(x => ({
    symbol: firstString(x?.symbol, x?.name, x?.l18, x?.l30) || 'نامشخص',
    pct: pickValue(x, ['changePercent', 'percentChange', 'pct', 'pcp', 'plp']),
    volume: pickValue(x, ['volume', 'totalVolume', 'tvol']) ?? 0,
    value: pickValue(x, ['value', 'totalValue', 'tradeValue', 'tval']) ?? 0
  }));
}
function buildBreadth(data) {
  const explicitPositive = toNumber(data?.positiveStocks);
  const explicitNegative = toNumber(data?.negativeStocks);
  const explicitNeutral = toNumber(data?.neutralStocks);
  const explicitTotal = [explicitPositive, explicitNegative, explicitNeutral].every(v => v !== null)
    ? explicitPositive + explicitNegative + explicitNeutral : null;

  const explicitGainers = normalizeMoverList(data?.topGainers);
  const explicitLosers = normalizeMoverList(data?.topLosers);
  const explicitVolumes = normalizeMoverList(data?.topVolumes);

  // The live/shared market service supplies these counts from the canonical
  // versioned MarketSymbolCurrent snapshot. They must take precedence over any
  // embedded raw symbol list: recalculating from that list uses different
  // eligibility and percentage rules and causes the summary to disagree with
  // the Market Indices tab.
  if (explicitTotal !== null) {
    // Exceptional moves are flagged separately; they may be valid reopenings,
    // rights or special instruments and are not removed from breadth counts.
    const anomalousMovers = [...explicitGainers, ...explicitLosers]
      .filter(item => item.pct !== null && Math.abs(item.pct) > 10);
    return {
      positive: explicitPositive,
      negative: explicitNegative,
      neutral: explicitNeutral,
      total: explicitTotal,
      coverage: data?.breadthCoveragePercent ?? null,
      gainers: explicitGainers.filter(item => item.pct === null || Math.abs(item.pct) <= 10),
      losers: explicitLosers.filter(item => item.pct === null || Math.abs(item.pct) <= 10),
      anomalousMovers,
      volumes: explicitVolumes
    };
  }

  const rows = normalizeSymbolsList(data);

  const map = new Map();
  for (const row of rows) {
    const symbol = symbolName(row);
    const code = firstString(row?.insCode, row?.inscode, row?.id) || `symbol:${symbol}`;
    const pct = symbolPercent(row);
    const volume = pickValue(row, FIELD_KEYS.totalVolume) ?? 0;
    const value = pickValue(row, FIELD_KEYS.totalValue) ?? 0;
    if (!symbol || isIndexLike(row) || (volume <= 0 && value <= 0)) continue;
    const old = map.get(code);
    if (!old || volume + value > old.volume + old.value) map.set(code, { symbol, pct, volume, value });
  }
  const items = [...map.values()];
  const positive = items.filter(x => x.pct !== null && x.pct > 0).length;
  const negative = items.filter(x => x.pct !== null && x.pct < 0).length;
  const neutral = items.length - positive - negative;
  const gainers = items.filter(x => x.pct !== null && x.pct > 0).sort((a,b) => b.pct-a.pct).slice(0,10);
  const losers = items.filter(x => x.pct !== null && x.pct < 0).sort((a,b) => a.pct-b.pct).slice(0,10);
  const volumes = [...items].sort((a,b) => (b.volume-a.volume) || (b.value-a.value)).slice(0,10);
  return { positive, negative, neutral, total: items.length, coverage: rows.length ? (items.length / rows.length) * 100 : null, gainers, losers, volumes };
}
function isIndexLike(row) {
  const text = `${row?.symbol || ''} ${row?.name || ''} ${row?.title || ''}`.toLowerCase();
  return /شاخص|index/.test(text);
}
function calculatePercent(current, change, direct) {
  const d = toNumber(direct);
  if (d !== null) return d;
  const c = toNumber(current), ch = toNumber(change);
  if (c === null || ch === null || c - ch === 0) return null;
  return (ch / (c - ch)) * 100;
}
function fa(value, max = 2) {
  const n = toNumber(value);
  return n === null ? 'داده در دسترس نیست' : n.toLocaleString('fa-IR', { maximumFractionDigits: max });
}
function signedPct(value) {
  const n = toNumber(value);
  return n === null ? 'داده در دسترس نیست' : `${n > 0 ? '+' : ''}${n.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}%`;
}
function direction(value) {
  const n = toNumber(value);
  return n === null ? 'نامشخص' : n > 0 ? 'مثبت' : n < 0 ? 'منفی' : 'خنثی';
}
function statusFa(value) {
  const s = String(value || '').toLowerCase();
  return s.includes('open') || s.includes('باز') ? 'باز' : s.includes('close') || s.includes('بسته') ? 'بسته' : 'نامشخص';
}
function trend(indexChange, equalChange, breadth) {
  if (indexChange > 0 && equalChange > 0 && breadth.positive > breadth.negative) return 'صعودی';
  if (indexChange < 0 && equalChange < 0 && breadth.negative > breadth.positive) return 'نزولی';
  return 'ترکیبی';
}
function extractSectorData(data) {
  // Accept both the flat summary payload and the canonical snapshot's nested
  // breadth.sectors structure. The scheduled path can carry the latter.
  const sectors = data?.sectors || data?.industries || data?.sectorSummary ||
    data?.sectorSummaries || data?.breadth?.sectors?.rows ||
    data?.breadth?.sectors?.leaders;
  if (!Array.isArray(sectors)) return { leaders: [], laggards: [] };
  const normalized = sectors.map(x => ({
    name: (firstString(x?.name, x?.sector, x?.title) || '').replace(/\uFFFD/g, ' ').replace(/\s+/g, ' ').trim(),
    change: pickValue(x, ['changePercent', 'change', 'percentChange']),
    value: pickValue(x, ['value', 'tradeValue', 'tval']),
    symbolCount: pickValue(x, ['symbolCount', 'symbolsCount', 'count'])
  })).filter(x => x.name && x.change !== null);
  const broadSample = normalized.filter(x => x.symbolCount === null || x.symbolCount >= 3);
  const ranked = broadSample.length >= 3 ? broadSample : normalized;
  const leaders = ranked
    .filter(x => x.change !== null && x.change > 0)
    .sort((a,b) => b.change - a.change)
    .slice(0,3);

  const laggards = ranked
    .filter(x => x.change !== null && x.change < 0)
    .sort((a,b) => a.change - b.change)
    .slice(0,3);

  return { leaders, laggards, rows: normalized };
}
function extractMoneyFlow(data) {
  const flow = data?.realFlow || data?.moneyFlow || data?.realMoneyFlow ||
    data?.breadth?.realFlow || data?.breadth?.moneyFlow || {};
  const netVolume = pickValue(flow, ['netRealBuyVolume', 'netVolume', 'net', 'realNet']);
  const buyVolume = pickValue(flow, ['totalRealBuyVolume', 'buyVolume']);
  const sellVolume = pickValue(flow, ['totalRealSellVolume', 'sellVolume']);
  const netValue = pickValue(flow, ['netRealMoneyFlow', 'netValue', 'netMoneyFlow']);
  const buyValue = pickValue(flow, ['totalRealBuyValue', 'buyValue', 'realBuyValue']);
  const sellValue = pickValue(flow, ['totalRealSellValue', 'sellValue', 'realSellValue']);
  const valueAvailable = flow.moneyFlowAvailable !== false &&
    (netValue !== null || (buyValue !== null && sellValue !== null));
  const unit = valueAvailable ? 'value' :
    (netVolume !== null || buyVolume !== null || sellVolume !== null) ? 'volume' : 'unavailable';
  const net = valueAvailable ? (netValue !== null ? netValue : buyValue !== null && sellValue !== null ? buyValue - sellValue : null) : (netVolume !== null ? netVolume : buyVolume !== null && sellVolume !== null ? buyVolume - sellVolume : null);
  const buy = valueAvailable ? buyValue : buyVolume;
  const sell = valueAvailable ? sellValue : sellVolume;
  const rowsWithFlow = pickValue(flow, ['rowsWithRealFlow', 'rowsWithFlow']);
  const eligibleRows = pickValue(data, ['breadthEligibleRows', 'eligibleSymbolCount']);
  return {
    net, buy, sell, unit, available: net !== null, valueAvailable,
    volumeAvailable: netVolume !== null || (buyVolume !== null && sellVolume !== null),
    rowsWithFlow, eligibleRows,
    coveragePercent: rowsWithFlow !== null && eligibleRows > 0 ? (rowsWithFlow / eligibleRows) * 100 : null,
    gross: buy !== null && sell !== null ? buy + sell : null
  };
}
function technicalSma(values, period) {
  if (!Array.isArray(values) || values.length < period) return null;
  const tail = values.slice(-period);
  return tail.reduce((sum, value) => sum + value, 0) / period;
}
function technicalEma(values, period) {
  // Do not silently shorten the requested EMA period. Doing so makes EMA10
  // equal to EMA5 when only five observations exist and can create false
  // crossover signals. A period is reported only when enough observations
  // are available to calculate that period.
  if (!Array.isArray(values) || values.length < period || period < 2) return null;
  let emaValue = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  const multiplier = 2 / (period + 1);
  for (const value of values.slice(period)) emaValue = (value - emaValue) * multiplier + emaValue;
  return emaValue;
}
function technicalEmaSeries(values, period) {
  if (!Array.isArray(values) || values.length < period) return [];
  let ema = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  const output = Array(period - 1).fill(null);
  output.push(ema);
  const multiplier = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    ema = (values[i] - ema) * multiplier + ema;
    output.push(ema);
  }
  return output;
}
function technicalMacd(values, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  if (!Array.isArray(values) || values.length < slowPeriod + signalPeriod) return null;
  const fast = technicalEmaSeries(values, fastPeriod);
  const slow = technicalEmaSeries(values, slowPeriod);
  const macdSeries = [];
  for (let i = slowPeriod - 1; i < values.length; i += 1) macdSeries.push(fast[i] - slow[i]);
  if (macdSeries.length < signalPeriod) return null;
  const macd = macdSeries[macdSeries.length - 1];
  const signal = technicalEma(macdSeries, signalPeriod);
  return { macd, signal, histogram: signal === null ? null : macd - signal, observations: macdSeries.length };
}
function technicalRsi(values, period = 14) {
  if (!Array.isArray(values) || values.length < period + 1) return null;
  let averageGain = 0;
  let averageLoss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    averageGain += Math.max(0, change);
    averageLoss += Math.max(0, -change);
  }
  averageGain /= period;
  averageLoss /= period;
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    averageGain = ((averageGain * (period - 1)) + Math.max(0, change)) / period;
    averageLoss = ((averageLoss * (period - 1)) + Math.max(0, -change)) / period;
  }
  if (averageLoss === 0) return averageGain > 0 ? 100 : 50;
  if (averageGain === 0) return 0;
  return 100 - (100 / (1 + (averageGain / averageLoss)));
}
function technicalDirection(score) {
  return score >= 2 ? 'صعودی' : score <= -2 ? 'نزولی' : 'خنثی/ترکیبی';
}
async function getHistoricalIndexSeries(referenceDate, limit = 60) {
  const targetDay = toDateOnlyISO(referenceDate);
  const count = Math.max(1, Number(limit) || 60);
  const technicalModel = getModel(prisma, 'MarketTechnicalDaily', 'marketTechnicalDaily');
  const currentModel = getModel(prisma, 'MarketCurrent', 'marketCurrent');
  const byDay = new Map();

  // Prefer canonical MarketCurrent values for dates present in both tables.
  // This prevents a stale daily technical row from shadowing a newer snapshot.
  if (currentModel) {
    try {
      const rows = await currentModel.findMany({
        orderBy: [{ marketDate: 'desc' }, { updatedAt: 'desc' }],
        take: Math.max(count, 90),
        select: { marketDate: true, overallIndex: true, updatedAt: true }
      });
      for (const row of rows) {
        const date = toDateOnlyISO(row.marketDate);
        const index = Number(row.overallIndex);
        if (!date || date === targetDay || !Number.isFinite(index) || index <= 0) continue;
        if (!byDay.has(date)) byDay.set(date, { date, createdAt: row.updatedAt, index, source: 'MarketCurrent' });
      }
    } catch (error) {
      console.warn('[TECHNICAL] MarketCurrent history read failed:', error?.message || error);
    }
  }

  if (technicalModel) {
    try {
      const rows = await technicalModel.findMany({
        orderBy: { marketDate: 'desc' },
        take: Math.max(count, 90),
        select: { marketDate: true, overallIndex: true, createdAt: true }
      });
      for (const row of rows) {
        const date = toDateOnlyISO(row.marketDate);
        const index = Number(row.overallIndex);
        if (!date || date === targetDay || !Number.isFinite(index) || index <= 0 || byDay.has(date)) continue;
        byDay.set(date, { date, createdAt: row.createdAt, index, source: 'MarketTechnicalDaily' });
      }
    } catch (error) {
      console.warn('[TECHNICAL] MarketTechnicalDaily read failed:', error?.message || error);
    }
  }

  // Transitional fallback only when neither canonical nor daily rows supplied
  // a usable history. Never let stale MarketHistory override current tables.
  if (byDay.size === 0) {
    const model = getMarketHistoryModel();
    if (!model) return [];
    try {
      const rows = await model.findMany({
        where: { marketDate: { not: null } },
        orderBy: [{ marketDate: 'desc' }, { updatedAt: 'desc' }],
        take: 3000,
        select: { id: true, jsonData: true, marketDate: true, updatedAt: true, createdAt: true }
      });
      for (const row of rows) {
        const date = toDateOnlyISO(row.marketDate);
        if (!date || date === targetDay || byDay.has(date)) continue;
        const candidate = extractMarketDataCandidate(parseJsonSafe(row.jsonData));
        if (!candidate || isLikelySyntheticMarketData(candidate)) continue;
        const index = pickValue(candidate, FIELD_KEYS.index);
        if (index === null || index <= 0) continue;
        byDay.set(date, { date, createdAt: row.updatedAt || row.createdAt, index, source: 'MarketHistory' });
      }
    } catch (error) {
      console.warn('[TECHNICAL] MarketHistory fallback read failed:', error?.message || error);
    }
  }

  return [...byDay.values()]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-count);
}


function calculateMarketRisk(closes, context = {}) {
  if (!Array.isArray(closes)) return null;
  const prices = closes.filter(value => Number.isFinite(value) && value > 0);
  if (prices.length < 6) return null;
  const sessionCount = Math.min(20, prices.length);
  const windowPrices = prices.slice(-sessionCount);
  const returns = [];
  for (let i = 1; i < windowPrices.length; i += 1) {
    if (windowPrices[i - 1] > 0) returns.push(((windowPrices[i] - windowPrices[i - 1]) / windowPrices[i - 1]) * 100);
  }
  if (returns.length < 5) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / returns.length;
  const volatility = Math.sqrt(Math.max(0, variance));
  let peak = windowPrices[0], maxDrawdown = 0;
  for (const price of windowPrices) {
    if (price > peak) peak = price;
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, ((peak - price) / peak) * 100);
  }
  const recentReturns = returns.slice(-Math.min(5, returns.length));
  const recentVolatility = recentReturns.length
    ? recentReturns.reduce((sum, value) => sum + Math.abs(value), 0) / recentReturns.length : null;
  const components = {
    volatility: Math.min(100, (volatility / 3.5) * 100),
    drawdown: Math.min(100, (maxDrawdown / 10) * 100),
    recentMovement: recentVolatility === null ? null : Math.min(100, (recentVolatility / 3.5) * 100),
    breadthStress: null, indexDivergence: null, flowStress: null, overextension: null
  };
  const weights = { volatility: 25, drawdown: 20, recentMovement: 10, breadthStress: 15, indexDivergence: 10, flowStress: 10, overextension: 10 };
  const breadth = context.breadth;
  if (breadth && breadth.total > 0) components.breadthStress = Math.min(100, (breadth.negative / breadth.total) * 150);
  const indexChange = toNumber(context.indexChange), equalChange = toNumber(context.equalChange);
  if (indexChange !== null && equalChange !== null) components.indexDivergence = indexChange * equalChange < 0 ? 100 : 0;
  const flow = context.flow;
  if (flow && flow.available && flow.gross > 0) components.flowStress = Math.min(100, Math.max(0, (-flow.net / flow.gross) * 200));
  const rsi = toNumber(context.rsi14);
  if (rsi !== null) components.overextension = rsi >= 70
    ? Math.min(100, ((rsi - 70) / 20) * 100)
    : rsi <= 30 ? Math.min(100, ((30 - rsi) / 20) * 100) : 0;
  let weightedTotal = 0, availableWeight = 0;
  for (const [key, weight] of Object.entries(weights)) {
    if (Number.isFinite(components[key])) { weightedTotal += components[key] * weight; availableWeight += weight; }
  }
  if (!availableWeight) return null;
  const score = Math.round(weightedTotal / availableWeight);
  const level = score >= 70 ? 'بسیار بالا' : score >= 50 ? 'بالا' : score >= 30 ? 'متوسط' : 'پایین';
  return { score, level, observations: prices.length, windowSessions: sessionCount, volatility, maxDrawdown, recentVolatility, volatility20: volatility, maxDrawdown20: maxDrawdown, recentVolatility5: recentVolatility, components, weights, availableWeight };
}

function estimateForwardResistance(currentIndex, historicalCloses) {
  const current = Number(currentIndex);
  if (!Number.isFinite(current) || current <= 0 || !Array.isArray(historicalCloses)) return null;

  const prices = historicalCloses
    .map(value => Number(value))
    .filter(value => Number.isFinite(value) && value > 0)
    .slice(-21);
  if (prices.length < 6) return null;

  const dailyMoves = [];
  for (let i = 1; i < prices.length; i += 1) {
    const previous = prices[i - 1];
    if (previous > 0) dailyMoves.push(Math.abs((prices[i] - previous) / previous) * 100);
  }
  if (dailyMoves.length < 5) return null;

  // Use the mean absolute daily move as a transparent one-session volatility
  // projection. This is an estimate, never a historical/confirmed resistance.
  const recentMoves = dailyMoves.slice(-Math.min(20, dailyMoves.length));
  const averageAbsoluteMovePct = recentMoves.reduce((sum, value) => sum + value, 0) / recentMoves.length;
  if (!Number.isFinite(averageAbsoluteMovePct) || averageAbsoluteMovePct <= 0) return null;

  return {
    level: Math.round(current * (1 + averageAbsoluteMovePct / 100)),
    averageAbsoluteMovePct,
    observations: prices.length,
    method: 'historical-mean-absolute-daily-move'
  };
}

async function buildTechnicalMarketAnalysis(currentMarketData, fallbackDate = new Date()) {
  const historical = await getHistoricalIndexSeries(fallbackDate, 60);
  const history = historical.map(r => ({ index: r.index, equal: null }));
  const currentIndex = pickValue(currentMarketData, FIELD_KEYS.index);
  const currentEqual = pickValue(currentMarketData, FIELD_KEYS.equalIndex);
  if (currentIndex !== null) history.push({ index: currentIndex, equal: currentEqual });
  const closes = history.map(r => r.index).filter(Number.isFinite);
  if (closes.length < 3) {
    return {
      available: false,
      text: '۱۵) تحلیل تکنیکال و چشم‌انداز کوتاه‌مدت: داده تاریخی واقعی کافی برای محاسبه معتبر شاخص‌های تکنیکال در دسترس نیست؛ بنابراین پیش‌بینی روند روزهای آینده ارائه نمی‌شود تا از حدس‌زدن جلوگیری شود.',
      indicators: { observations: closes.length }
    };
  }
  const latest = closes[closes.length - 1];
  const previous = closes[closes.length - 2];
  let risk = null;
  const sma5 = technicalSma(closes, 5);
  const sma10 = technicalSma(closes, 10);
  const ema5 = technicalEma(closes, 5);
  const ema10 = technicalEma(closes, 10);
  const rsi14 = technicalRsi(closes, 14);
  risk = calculateMarketRisk(closes, {
    breadth: buildBreadth(currentMarketData),
    flow: extractMoneyFlow(currentMarketData),
    indexChange: pickValue(currentMarketData, FIELD_KEYS.changeIndex),
    equalChange: pickValue(currentMarketData, FIELD_KEYS.equalChange),
    rsi14
  });
  const ema12 = technicalEma(closes, 12);
  const ema26 = technicalEma(closes, 26);
  const macdDetails = technicalMacd(closes);
  const macd = macdDetails?.macd ?? (ema12 !== null && ema26 !== null ? ema12 - ema26 : null);
  const macdSignal = macdDetails?.signal ?? null;
  const macdHistogram = macdDetails?.histogram ?? null;
  const rawMomentum = previous !== 0 ? ((latest - previous) / previous) * 100 : null;
  const momentum = rawMomentum !== null && Math.abs(rawMomentum) < 0.0005 ? 0 : rawMomentum;
  const momentum5 = closes.length >= 6 ? ((latest - closes[closes.length - 6]) / closes[closes.length - 6]) * 100 : null;
  const momentum10 = closes.length >= 11 ? ((latest - closes[closes.length - 11]) / closes[closes.length - 11]) * 100 : null;
  let score = 0;
  const signals = [];
  if (sma5 !== null) {
    score += latest > sma5 ? 1 : latest < sma5 ? -1 : 0;
    if (latest !== sma5) signals.push(latest > sma5 ? 'شاخص بالاتر از SMA5' : 'شاخص پایین‌تر از SMA5');
  }
  if (sma10 !== null) {
    score += latest > sma10 ? 1 : latest < sma10 ? -1 : 0;
    if (latest !== sma10) signals.push(latest > sma10 ? 'شاخص بالاتر از SMA10' : 'شاخص پایین‌تر از SMA10');
  }
  if (ema5 !== null && ema10 !== null) {
    score += ema5 > ema10 ? 1 : ema5 < ema10 ? -1 : 0;
    if (ema5 !== ema10) signals.push(ema5 > ema10 ? 'EMA5 بالاتر از EMA10' : 'EMA5 پایین‌تر از EMA10');
  }
  if (rsi14 !== null) {
    if (rsi14 >= 70) { score -= 1; signals.push('RSI14 در اشباع خرید'); }
    else if (rsi14 <= 30) { score += 1; signals.push('RSI14 در اشباع فروش'); }
    else if (rsi14 >= 55) { score += 1; signals.push('RSI14 بالاتر از ۵۵'); }
    else if (rsi14 <= 45) { score -= 1; signals.push('RSI14 پایین‌تر از ۴۵'); }
  }
  if (macd !== null && macd !== 0) signals.push(macd > 0 ? 'خط MACD بالاتر از صفر' : 'خط MACD پایین‌تر از صفر');
  if (macdHistogram !== null) {
    score += macdHistogram > 0 ? 1 : macdHistogram < 0 ? -1 : 0;
    if (macdHistogram !== 0) signals.push(macdHistogram > 0 ? 'هیستوگرام MACD مثبت و بالاتر از خط سیگنال' : 'هیستوگرام MACD منفی و پایین‌تر از خط سیگنال');
  }
  if (macdSignal !== null) signals.push('خط سیگنال MACD: ' + fa(macdSignal));
  if (macdHistogram !== null) signals.push('مقدار هیستوگرام MACD: ' + fa(macdHistogram));
  if (momentum5 !== null) signals.push('بازده ۵ جلسه اخیر: ' + signedPct(momentum5));
  if (momentum10 !== null) signals.push('بازده ۱۰ جلسه اخیر: ' + signedPct(momentum10));
  const trendDirection = technicalDirection(score);
  // Identify the nearest forward resistance and nearest lower support from
  // confirmed swing highs/lows in the previous 20 completed sessions. The
  // current index is used only as the comparison point, never as a level.
  // Stored history has closes only (not OHLC), so these are close-based swings,
  // not classic high/low/close pivot points.
  const priorSessionCloses = historical
    .map(row => Number(row.index))
    .filter(value => Number.isFinite(value) && value > 0)
    .slice(-20);
  const hasReliableRange = priorSessionCloses.length >= 5 && currentIndex !== null && currentIndex > 0;
  const swingSeries = hasReliableRange ? [...priorSessionCloses, currentIndex] : [];
  const swingHighs = [];
  const swingLows = [];
  for (let i = 1; i < swingSeries.length - 1; i += 1) {
    const previousClose = swingSeries[i - 1];
    const close = swingSeries[i];
    const nextClose = swingSeries[i + 1];
    if (close >= previousClose && close >= nextClose && close > currentIndex) swingHighs.push(close);
    if (close <= previousClose && close <= nextClose && close < currentIndex) swingLows.push(close);
  }
  const resistance = swingHighs.length ? Math.min(...swingHighs) : null;
  const support = swingLows.length ? Math.max(...swingLows) : null;
  const estimatedResistance = resistance === null && hasReliableRange
    ? estimateForwardResistance(currentIndex, closes)
    : null;
  const resistanceDescription = resistance !== null
    ? `نزدیک‌ترین مقاومت تاریخی بالاتر از شاخص فعلی ${fa(resistance)} است.`
    : estimatedResistance
      ? `در تاریخچه بررسی‌شده سقف نوسانی بالاتر از شاخص فعلی ثبت نشده است؛ بنابراین سطح ${fa(estimatedResistance.level)} به‌عنوان مقاومت تخمینی، بر پایه میانگین تغییر مطلق روزانه ${fa(estimatedResistance.averageAbsoluteMovePct, 2)}٪ در ${fa(estimatedResistance.observations, 0)} مشاهده اخیر برآورد شده است. این سطح سقف تاریخی یا مقاومت تأییدشده نیست و صرفاً یک برآورد مبتنی بر نوسان گذشته است.`
      : 'مقاومت بالاتر از شاخص فعلی قابل محاسبه نیست؛ داده تاریخی کافی یا نوسان معتبر برای برآورد وجود ندارد.';
  const technicalText = [
    '۱۵) تحلیل تکنیکال و چشم‌انداز کوتاه‌مدت: این بخش با محاسبات عددی روی سری تاریخی شاخص کل تولید شده است.',
    `SMA5: ${fa(sma5)}؛ SMA10: ${fa(sma10)}؛ EMA5: ${fa(ema5)}؛ EMA10: ${fa(ema10)}؛ RSI14: ${rsi14 === null ? 'قابل محاسبه نیست' : fa(rsi14)}؛ خط MACD: ${macd === null ? 'قابل محاسبه نیست' : fa(macd)}؛ خط سیگنال MACD: ${macdSignal === null ? 'قابل محاسبه نیست' : fa(macdSignal)}؛ هیستوگرام MACD: ${macdHistogram === null ? 'قابل محاسبه نیست' : fa(macdHistogram)}؛ بازده آخرین جلسه: ${signedPct(momentum)}؛ بازده ۵ جلسه: ${momentum5 === null ? 'قابل محاسبه نیست' : signedPct(momentum5)}؛ بازده ۱۰ جلسه: ${momentum10 === null ? 'قابل محاسبه نیست' : signedPct(momentum10)}.`,
    `سطوح تکنیکال پیشِ رو بر اساس سقف‌ها و کف‌های نوسانی قیمت پایانی در ۲۰ جلسه تکمیل‌شده اخیر: نزدیک‌ترین حمایت پایین‌تر از شاخص فعلی ${fa(support)} است. ${resistanceDescription} منبع فعلی سقف و کف روزانه OHLC را ذخیره نمی‌کند؛ بنابراین سطوح تاریخی از سقف‌ها و کف‌های نوسانی قیمت پایانی استخراج شده‌اند و پیوت کلاسیک مبتنی بر OHLC نیستند.`,
    `برآیند ابزارهای تکنیکال، سوگیری فعلی را «${trendDirection}» نشان می‌دهد. سناریوی پایه ۱ تا ۳ جلسه آینده ${trendDirection === 'صعودی' ? 'متمایل به تداوم حرکت صعودی، مشروط به حفظ رابطه فعلی با میانگین‌ها' : trendDirection === 'نزولی' ? 'متمایل به تداوم حرکت نزولی، مشروط به حفظ رابطه فعلی با میانگین‌ها' : 'خنثی/نوسانی است و جهت معتبر تا دریافت داده جدید تأیید نشده است'}.`,
    `سیگنال‌های اصلی: ${signals.length ? signals.join('؛ ') : 'سیگنال قطعی از ابزارهای در دسترس شناسایی نشد'}.`,
    `تعداد جلسات تاریخی واقعی استفاده‌شده: ${fa(closes.length, 0)}. شاخص‌هایی که داده کافی برای آن‌ها وجود ندارد عمداً قطعی تلقی نشده‌اند. این چشم‌انداز پیش‌بینی قطعی بازار یا توصیه خرید/فروش نیست و با ورود داده جلسات بعدی باید دوباره محاسبه شود.`
  ].join('\n\n');
  return {
    available: true,
    text: technicalText,
    indicators: { observations: closes.length, sma5, sma10, ema5, ema10, rsi14, ema12, ema26, macd, macdSignal, macdHistogram, momentum, momentum5, momentum10, support, resistance, estimatedResistance, resistanceType: resistance !== null ? 'historical' : estimatedResistance ? 'estimated' : 'unavailable' },
    risk
  };
}

function buildDeterministicSummary(data) {
  const overall = pickValue(data, FIELD_KEYS.index);
  const overallChange = pickValue(data, FIELD_KEYS.changeIndex);
  const overallPct = calculatePercent(overall, overallChange, pickValue(data, FIELD_KEYS.changeIndexPercent));
  const equal = pickValue(data, FIELD_KEYS.equalIndex);
  const equalChange = pickValue(data, FIELD_KEYS.equalChange);
  const equalPct = calculatePercent(equal, equalChange, pickValue(data, FIELD_KEYS.equalChangePercent));
  const trades = pickValue(data, FIELD_KEYS.totalTrades);
  const volume = pickValue(data, FIELD_KEYS.totalVolume);
  const value = pickValue(data, FIELD_KEYS.totalValue);
  const breadth = buildBreadth(data);
  const flow = extractMoneyFlow(data);
  const sectors = extractSectorData(data);
  const stateBase = statusFa(pickValue(data, FIELD_KEYS.marketState, firstString));
  const snapshotTime = data.updatedAt
    ? new Intl.DateTimeFormat('fa-IR', { timeZone: TEHRAN_TIMEZONE, dateStyle: 'short', timeStyle: 'short' }).format(new Date(data.updatedAt))
    : null;
  const state = stateBase + (snapshotTime ? ' است؛ زمان ثبت آخرین snapshot: ' + snapshotTime : ' است');
  const bias = trend(overallChange, equalChange, breadth);
  const exceptional = [
    ...(breadth.anomalousMovers || []).filter(x => x.pct > 10).slice(0, 3),
    ...(breadth.anomalousMovers || []).filter(x => x.pct < -10).slice(0, 3)
  ].map(x => x.symbol + ' (' + signedPct(x.pct) + ')').join('، ');
  const gainers = (breadth.gainers.slice(0, 5)
    .map(x => x.symbol + ' (' + signedPct(x.pct) + ')').join('، ') || 'داده در دسترس نیست') +
    (exceptional ? '؛ حرکت‌های خارج از ±۱۰٪ و نیازمند بررسی نوع نماد/بازگشایی: ' + exceptional : '');
  const losers = breadth.losers.slice(0,5).map(x => `${x.symbol} (${signedPct(x.pct)})`).join('، ') || 'داده در دسترس نیست';
  const volumes = breadth.volumes.slice(0,5).map(x => x.symbol + ' (' + fa(x.volume,0) + ')').join('، ') || 'داده در دسترس نیست';
  const leaders = sectors.leaders.map(x => x.name + ' (' + signedPct(x.change) + (x.symbolCount !== null ? '; تعداد نماد ' + fa(x.symbolCount,0) : '') + (x.value !== null ? '; ارزش معاملات ' + fa(x.value,0) : '') + ')').join('، ') || 'داده صنعت در دسترس نیست';
  const laggards = sectors.laggards.map(x => x.name + ' (' + signedPct(x.change) + (x.symbolCount !== null ? '; تعداد نماد ' + fa(x.symbolCount,0) : '') + (x.value !== null ? '; ارزش معاملات ' + fa(x.value,0) : '') + ')').join('، ') || 'داده صنعت در دسترس نیست';
  let flowText = flow.net === null
    ? 'داده جریان خرید و فروش حقیقی در دسترس نیست.'
    : flow.unit === 'volume'
      ? flow.net > 0
        ? `خالص حجم خرید حقیقی ${fa(flow.net, 0)} واحد است؛ این عدد ارزش ریالی جریان حقیقی نیست.`
        : flow.net < 0
          ? `خالص حجم فروش حقیقی ${fa(Math.abs(flow.net), 0)} واحد است؛ این عدد ارزش ریالی جریان حقیقی نیست.`
          : 'خالص حجم خرید و فروش حقیقی متعادل است.'
      : flow.net > 0
        ? `ورود خالص پول حقیقی ${fa(flow.net)} است.`
        : flow.net < 0
          ? `خروج خالص پول حقیقی ${fa(Math.abs(flow.net))} است.`
          : 'جریان خالص پول حقیقی متعادل است.';
  if (flow.coveragePercent !== null) flowText += ' پوشش داده جریان حقیقی: ' + fa(flow.coveragePercent) + '٪ از نمادهای واجد شرایط.';
  const breadthRatio = breadth.negative ? breadth.positive / breadth.negative : null;
  const technical = data.__technicalAnalysis;
  const risk = data.__riskAnalysis || technical?.risk || null;

  return [
    `۱) وضعیت کلی بازار: بازار ${state}؛ برآیند شاخص کل ${direction(overallChange)}، شاخص هم‌وزن ${direction(equalChange)} و پهنای بازار ${breadth.positive > breadth.negative ? 'مثبت' : breadth.negative > breadth.positive ? 'منفی' : 'متعادل'} است؛ سوگیری ترکیبی داده‌ها «${bias}» است.`,
    `۲) شاخص‌ها: شاخص کل ${fa(overall)} واحد با تغییر ${signedPct(overallPct)} و تغییر عددی ${fa(overallChange)} واحد؛ شاخص هم‌وزن ${fa(equal)} واحد با تغییر ${signedPct(equalPct)} و تغییر عددی ${fa(equalChange)} واحد.`,
    `۳) پهنای بازار: ${fa(breadth.positive,0)} نماد مثبت، ${fa(breadth.negative,0)} نماد منفی و ${fa(breadth.neutral,0)} نماد خنثی از ${fa(breadth.total,0)} نماد واجد شرایط تحلیل از snapshot؛ نسبت مثبت به منفی ${fa(breadthRatio)} و پوشش محاسبه ${breadth.coverage === null ? 'نامشخص' : signedPct(breadth.coverage)} است.`,
    `۴) نقدشوندگی و معاملات: تعداد معاملات ${fa(trades,0)}، حجم معاملات ${fa(volume,0)} و ارزش معاملات ${fa(value,0)} ثبت شده است؛ رتبه‌بندی نمادهای پرتراکنش از نظر حجم خام در بخش نمادهای شاخص حرکت آمده و نوع ابزار و اندازه شرکت را تعدیل نمی‌کند.`,
    `۵) جریان پول حقیقی: ${flowText}${flow.buy !== null || flow.sell !== null ? (flow.unit === 'volume' ? ` حجم خرید حقیقی ${fa(flow.buy, 0)} و حجم فروش حقیقی ${fa(flow.sell, 0)} است.` : ` ارزش خرید حقیقی ${fa(flow.buy)} و ارزش فروش حقیقی ${fa(flow.sell)} است.`) : ''}`,
    `۶) چرخش صنایع: گروه‌های با تغییر مثبت‌تر: ${leaders}؛ گروه‌های با تغییر منفی‌تر: ${laggards}.`,
    `۷) مومنتوم و روند: وضعیت جلسه بر اساس دو شاخص «${bias}» است؛ شاخص کل ${direction(overallChange)} و هم‌وزن ${direction(equalChange)} هستند. بازده پنج و ده جلسه اخیر در بخش تکنیکال محاسبه شده و برای سنجش پایداری حرکت در کنار تغییر روزانه بررسی می‌شود.`,
    `۸) ریسک و نوسان: ${risk ? `امتیاز فشار ریسک ${fa(risk.score, 0)} از ۱۰۰ (${risk.level})؛ نوسان تاریخی ${fa(risk.windowSessions, 0)} جلسه اخیر ${fa(risk.volatility)}٪؛ بیشترین افت از سقف در همین بازه ${fa(risk.maxDrawdown)}٪ است. وزن‌ها: نوسان ۲۵٪، افت از سقف ۲۰٪، حرکت اخیر ۱۰٪، فشار پهنای بازار ۱۵٪، واگرایی شاخص‌ها ۱۰٪، جریان حقیقی ۱۰٪ و کشیدگی RSI برابر ۱۰٪؛ مؤلفه فاقد داده از محاسبه کنار گذاشته و وزن سایر مؤلفه‌ها متناسب بازتوزیع می‌شود.` : 'داده تاریخی معتبر کافی برای محاسبه مستقل ریسک و نوسان در دسترس نیست.'}`,
    `۹) واگرایی‌ها و هشدارها: شاخص کل ${direction(overallChange)}، شاخص هم‌وزن ${direction(equalChange)} و پهنای بازار ${breadth.positive > breadth.negative ? 'مثبت' : breadth.negative > breadth.positive ? 'منفی' : 'متعادل'} است. ${(direction(overallChange) !== direction(equalChange) || direction(overallChange) !== (breadth.positive > breadth.negative ? 'مثبت' : breadth.negative > breadth.positive ? 'منفی' : 'متعادل')) ? 'اختلاف جهت بین مؤلفه‌ها مشاهده می‌شود و به‌عنوان واگرایی فعلی گزارش می‌شود.' : 'اختلاف جهت معناداری بین این سه مؤلفه مشاهده نمی‌شود.'}`,
    `۱۰) نمادهای شاخص حرکت: رشدهای متعارف و موارد استثنایی جداشده: ${gainers}؛ برترین افت‌ها: ${losers}؛ نمادهای پرتراکنش از نظر حجم: ${volumes}.`,
    `۱۱) شرایط تغییر وضعیت: ادامه وضعیت فعلی با حفظ جهت شاخص‌ها و پهنای بازار سنجیده می‌شود؛ هشدار نزولی زمانی تقویت می‌شود که شاخص کل و هم‌وزن هم‌زمان منفی شوند، سهم نمادهای منفی به حداقل ۵۵٪ برسد و جریان حقیقی نیز منفی باشد؛ تأیید صعودی به هم‌جهتی مثبت شاخص‌ها، سهم نمادهای مثبت حداقل ۵۵٪ و جریان حقیقی غیرمنفی نیاز دارد؛ سناریوی خنثی زمانی غالب است که شاخص‌ها واگرا باشند یا پهنای بازار و جریان حقیقی تأیید هم‌زمان ندهند. این بخش صرفاً شروط داده‌ای را توصیف می‌کند و پیش‌بینی بازار نیست.`,
    `۱۲) جمع‌بندی داده‌ای: در داده فعلی، شاخص‌ها و پهنای بازار ${bias === 'صعودی' ? 'مثبت' : bias === 'نزولی' ? 'منفی' : 'ترکیبی'} هستند؛ این عبارت صرفاً توصیف وضعیت ثبت‌شده بازار است و توصیه سرمایه‌گذاری محسوب نمی‌شود.`,
    `۱۳) شروط پایش: تغییر جهت شاخص‌ها، تغییر نسبت نمادهای مثبت و منفی، و تغییر جریان پول حقیقی باید در داده‌های بعدی پایش شود؛ در حالت ترکیبی، تغییر وضعیت تنها پس از مشاهده داده جدید گزارش می‌شود.`,
    `۱۴) کیفیت داده و محدودیت تحلیل: ${breadth.total > 0 ? `عرض بازار از ${fa(breadth.total,0)} نماد واجد شرایط تحلیل از snapshot محاسبه شده و پوشش snapshot ${breadth.coverage === null ? 'نامشخص' : signedPct(breadth.coverage)} است` : 'عرض بازار از فهرست نمادهای موجود قابل محاسبه کامل نیست'}؛ تعداد کل ردیف‌های خام snapshot ثبت نشده و تعداد دقیق نمادهای غایب قابل محاسبه نیست؛ رکوردهای فاقد شرایط معتبر تحلیل از محاسبات کنار گذاشته شده‌اند و هیچ مقدار یا نتیجه‌ای که داده معتبر برای آن وجود نداشته باشد حدس زده نشده است. منبع محاسباتی این خلاصه، داده‌های ثبت‌شده بازار و سوابق تاریخی است.`,
    technical?.text || '۱۵) تحلیل تکنیکال و چشم‌انداز کوتاه‌مدت: داده تاریخی کافی برای محاسبه معتبر شاخص‌های تکنیکال در دسترس نیست؛ پیش‌بینی روند ارائه نشد.',
  ].join('\n\n');
}

function removeLegacyFiveSessionText(value) {
  if (typeof value !== 'string' || !value) return value;
  const legacyPattern = /(?:میانگین\s+قدر\s*مطلق\s+تغییرات|(?:۵|5|پنج)\s*(?:روز|جلسه)(?:\s+معاملاتی)?\s*(?:آخر|اخیر)|(?:آخر|اخیر)\s*(?:۵|5|پنج)\s*(?:روز|جلسه)(?:\s+معاملاتی)?)/i;
  return value
    .split(/\n+/)
    .map(paragraph => paragraph
      .split(/(?<=[.!؟؛;])\s*/)
      .filter(sentence => !legacyPattern.test(sentence))
      .join(' ')
    )
    .filter(Boolean)
    .join('\n\n');
}

function normalizeSummaryRecord(record, diagnostics = null, includeRawJson = true) {
  if (!record) return null;
  const raw = parseJsonSafe(record.rawJson) || {};
  const rawData = raw?.data || {};
  const overallIndex = toNumber(record.overallIndex) ?? pickValue(rawData, FIELD_KEYS.index);
  const overallChange = toNumber(record.overallChange) ?? pickValue(rawData, FIELD_KEYS.changeIndex);
  const equalIndex = toNumber(record.equalIndex) ?? pickValue(rawData, FIELD_KEYS.equalIndex);
  const equalChange = toNumber(record.equalChange) ?? pickValue(rawData, FIELD_KEYS.equalChange);
  const overallPct = calculatePercent(overallIndex, overallChange, pickValue(rawData, FIELD_KEYS.changeIndexPercent));
  const equalPct = calculatePercent(equalIndex, equalChange, pickValue(rawData, FIELD_KEYS.equalChangePercent));
  const storedContent = firstString(record.content, record.summary, raw.content, raw.summary);
  const generatedContent = storedContent || buildDeterministicSummary({ ...rawData, overallIndex, overallChange, equalIndex, equalChange, totalTrades: record.totalTrades, totalVolume: record.totalVolume, totalValue: record.totalValue, positiveStocks: record.positiveStocks, negativeStocks: record.negativeStocks, neutralStocks: record.neutralStocks, topGainers: parseJsonSafe(record.topGainers), topLosers: parseJsonSafe(record.topLosers), topVolumes: parseJsonSafe(record.topVolumes) });
  // Strip any legacy five-day/five-session wording from stored and generated text.
  const content = removeLegacyFiveSessionText(generatedContent);
  return {
    id: record.id,
    date: toDateOnlyISO(record.summaryDate || record.date || record.createdAt),
    summaryDate: toDateOnlyISO(record.summaryDate || record.date || record.createdAt),
    overallIndex,
    overallChange,
    overallChangePercent: overallPct,
    equalIndex,
    equalChange,
    equalChangePercent: equalPct,
    displayOverallIndex: overallIndex === null ? null : fa(overallIndex),
    displayOverallChange: overallChange === null ? null : fa(overallChange),
    displayEqualIndex: equalIndex === null ? null : fa(equalIndex),
    displayEqualChange: equalChange === null ? null : fa(equalChange),
    marketStatus: record.marketStatus || rawData.marketStatus || rawData.state || null,
    totalTrades: record.totalTrades?.toString() || (pickValue(rawData, FIELD_KEYS.totalTrades) ?? null)?.toString() || null,
    totalVolume: record.totalVolume?.toString() || (pickValue(rawData, FIELD_KEYS.totalVolume) ?? null)?.toString() || null,
    totalValue: record.totalValue?.toString() || (pickValue(rawData, FIELD_KEYS.totalValue) ?? null)?.toString() || null,
    positiveStocks: record.positiveStocks ?? null,
    negativeStocks: record.negativeStocks ?? null,
    neutralStocks: record.neutralStocks ?? null,
    topGainers: parseJsonSafe(record.topGainers) || [],
    topLosers: parseJsonSafe(record.topLosers) || [],
    topVolumes: parseJsonSafe(record.topVolumes) || [],
    rawJson: includeRawJson ? (record.rawJson || null) : undefined,
    createdAt: toTehranWallClockISO(record.createdAt) || toTehranWallClockISO(new Date()),
    updatedAt: record.updatedAt ? toTehranWallClockISO(record.updatedAt) : null,
    content,
    summary: content,
    fallback: !overallIndex && !equalIndex && !record.totalValue,
    aiPending: false,
    sourceType: 'deterministic_market_data',
    diagnostics
  };
}

async function retainOnlyLastNSummaries() {
  const model = getMarketSummaryModel();
  const rows = await model.findMany({
    select: { id: true, summaryDate: true },
    orderBy: [{ summaryDate: 'desc' }, { id: 'desc' }]
  });
  if (!rows.length) return { deletedCount: 0, kept: 0, total: 0 };

  const latestRow = rows[0];
  const olderIds = rows.slice(1).map(row => row.id);
  const deleted = olderIds.length
    ? await model.deleteMany({ where: { id: { in: olderIds } } })
    : { count: 0 };

  // Clean all legacy five-day/five-session wording from the retained database record.
  const latest = await model.findUnique({ where: { id: latestRow.id } });
  const previousContent = String(latest?.content || latest?.summary || '');
  const cleanContent = removeLegacyFiveSessionText(previousContent);
  if (latest && cleanContent !== previousContent) {
    await model.update({ where: { id: latest.id }, data: { content: cleanContent, summary: cleanContent } });
  }

  return { deletedCount: deleted.count || 0, kept: 1, total: rows.length };
}

async function findLatestUsableMarketHistoryRow() {
  // Manual/admin summary generation must use the same central market source
  // as the live UI. Legacy MarketHistory is intentionally not a market-data
  // source anymore.
  const [market, breadth, industries] = await Promise.all([
    sharedMarketService.getMarketCurrent(),
    sharedMarketService.getBreadth(),
    sharedMarketService.getIndustries(50)
  ]);

  if (!market || !breadth) return null;

  // Prefer persisted industry aggregates, but fall back to the industries
  // already calculated inside the active versioned snapshot.
  const industryRows = Array.isArray(industries) && industries.length
    ? industries
    : (Array.isArray(breadth?.sectors?.rows) ? breadth.sectors.rows
      : Array.isArray(breadth?.sectors?.leaders) ? breadth.sectors.leaders : []);
  const marketData = {
    ...market,
    index: market.overallIndex,
    index_change: market.overallChange,
    indexEqualWeight: market.equalIndex,
    indexEqualWeightChange: market.equalChange,
    marketStatus: market.marketStatus,
    totalTrades: market.totalTrades,
    totalVolume: market.totalVolume,
    totalValue: market.totalValue,
    topGainers: breadth.topGainers || [],
    topLosers: breadth.topLosers || [],
    topVolumes: breadth.topVolumes || [],
    positiveStocks: breadth.positive ?? null,
    negativeStocks: breadth.negative ?? null,
    neutralStocks: breadth.neutral ?? null,
    breadthCoveragePercent: breadth.coveragePercent ?? null,
    breadthSnapshotRows: Array.isArray(breadth.snapshotRows) ? breadth.snapshotRows.length : null,
    breadthEligibleRows: breadth.total ?? null,
    industries: industryRows.map(x => ({
      name: x.industryName || x.name || x.sector || x.title,
      changePercent: x.changePercent ?? x.change,
      value: x.value,
      symbolCount: x.symbolCount
    })),
    sectors: industryRows.map(x => ({
      name: x.industryName || x.name || x.sector || x.title,
      changePercent: x.changePercent ?? x.change,
      value: x.value,
      symbolCount: x.symbolCount
    })),
    realFlow: breadth.realFlow || null
  };

  return {
    row: {
      id: market.id,
      createdAt: market.updatedAt || new Date()
    },
    marketData
  };
}

async function buildMergedMarketDataForDay(referenceDate, { take = 1500 } = {}) {
  const model = getMarketHistoryModel();
  if (!model) return { merged: null, rowsUsed: 0, inspected: 0 };
  const target = toDateOnlyISO(referenceDate);
  const rows = await model.findMany({
    where: { marketDate: target ? new Date(target + 'T00:00:00.000Z') : undefined },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    take,
  });
  let merged = null, rowsUsed = 0;
  for (const row of rows) {
    if (!row?.marketDate || toDateOnlyISO(row.marketDate) !== target) continue;
    const candidate = extractMarketDataCandidate(parseJsonSafe(row.jsonData));
    if (!candidate || isLikelySyntheticMarketData(candidate)) continue;
    merged = merged ? deepMergePreferDefined(merged, candidate) : { ...candidate };
    rowsUsed += 1;
  }
  return { merged, rowsUsed, inspected: rows.length };
}
function deepMergePreferDefined(base, extra) {
  if (!base || typeof base !== 'object') return extra;
  if (!extra || typeof extra !== 'object') return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) { if (value.length) out[key] = value; continue; }
    if (typeof value === 'object') out[key] = deepMergePreferDefined(out[key], value);
    else out[key] = value;
  }
  return out;
}

async function findBySummaryDateSafe(targetDay) {
  const model = getMarketSummaryModel();
  try { return await model.findUnique({ where: { summaryDate: targetDay } }); }
  catch { return model.findFirst({ where: { summaryDate: targetDay }, orderBy: [{ id: 'desc' }] }); }
}

async function refreshMarketSummariesCache() {
  const rows = await getMarketSummaryModel().findMany({ orderBy: [{ summaryDate: 'desc' }, { id: 'desc' }], take: SUMMARY_RETENTION_COUNT });
  const summaries = rows.map(record => normalizeSummaryRecord(record, null, false)).filter(Boolean);
  centralCache.set(MARKET_SUMMARIES_CACHE_KEY, summaries);
  if (global.io && typeof global.io.emit === 'function') global.io.emit('market-summary:updated', { summaries, latest: summaries[0] || null, count: summaries.length, updatedAt: new Date().toISOString() });
  return summaries;
}
async function getMarketSummariesFromCache() {
  return centralCache.getOrLoad(MARKET_SUMMARIES_CACHE_KEY, 300000, async () => {
    const rows = await getMarketSummaryModel().findMany({ orderBy: [{ summaryDate: 'desc' }, { id: 'desc' }], take: SUMMARY_RETENTION_COUNT });
    return rows.map(record => normalizeSummaryRecord(record, null, false)).filter(Boolean);
  });
}

async function generateMarketSummary({ marketData, fallbackDate = new Date() }) {
  const model = getMarketSummaryModel();
  if (!isUsableMarketData(marketData) || isLikelySyntheticMarketData(marketData)) {
    return { data: null, sourceType: 'invalid_input', generated: false, reason: 'INVALID_OR_SYNTHETIC_MARKET_DATA' };
  }
  const sourceDate = toDateOrNull(fallbackDate) || new Date();
  const targetDay = getTehranDayStart(sourceDate);
  const breadth = buildBreadth(marketData);
  const technical = await buildTechnicalMarketAnalysis(marketData, sourceDate);
  const summaryData = { ...marketData, __technicalAnalysis: technical, __riskAnalysis: technical?.risk || null };
  const payload = {
    summaryDate: targetDay,
    overallIndex: pickValue(marketData, FIELD_KEYS.index),
    overallChange: pickValue(marketData, FIELD_KEYS.changeIndex),
    equalIndex: pickValue(marketData, FIELD_KEYS.equalIndex),
    equalChange: pickValue(marketData, FIELD_KEYS.equalChange),
    marketStatus: firstString(pickValue(marketData, FIELD_KEYS.marketState, firstString)) || 'close',
    totalTrades: toBigIntOrNull(pickValue(marketData, FIELD_KEYS.totalTrades)),
    totalVolume: toBigIntOrNull(pickValue(marketData, FIELD_KEYS.totalVolume)),
    totalValue: toBigIntOrNull(pickValue(marketData, FIELD_KEYS.totalValue)),
    positiveStocks: breadth.positive || null,
    negativeStocks: breadth.negative || null,
    neutralStocks: breadth.neutral || null,
    topGainers: jsonStringifySafe(breadth.gainers),
    topLosers: jsonStringifySafe(breadth.losers),
    topVolumes: jsonStringifySafe(breadth.volumes),
    content: buildDeterministicSummary(summaryData),
    summary: buildDeterministicSummary(summaryData),
    rawJson: jsonStringifySafe({ data: marketData, meta: { generatedAt: new Date().toISOString(), source: 'deterministic-market-summary', ai: false } })
  };
  const existing = await findBySummaryDateSafe(targetDay);
  const record = existing ? await model.update({ where: { id: existing.id }, data: payload }) : await model.create({ data: payload });
  await retainOnlyLastNSummaries();
  const publishedSummaries = await refreshMarketSummariesCache();
  const publishedRecord = publishedSummaries.find(item => String(item.id) === String(record.id)) || normalizeSummaryRecord(record);
  return { data: publishedRecord, sourceType: 'deterministic_upsert', generated: true, reason: existing ? 'UPDATED_EXISTING_DAY' : 'CREATED_DETERMINISTIC_SUMMARY' };
}

async function ensureRecentTradingDaySummaries(daysBack = 7) {
  const model = getMarketSummaryModel();
  const ensured = [];
  const now = new Date();

  for (let offset = 0; offset <= daysBack; offset += 1) {
    const reference = new Date(now.getTime() - offset * 86400000);
    if (!isTradingDay(reference)) continue;

    const targetDay = getTehranDayStart(reference);
    const existing = await findBySummaryDateSafe(targetDay);
    if (existing) {
      // A previously saved daily summary may have been generated before the
      // canonical snapshot's money-flow and industry enrichments were attached.
      // Refresh only today's record, after the official cutoff, when those
      // sections are explicitly missing; historical summaries remain untouched.
      const savedText = String(existing.content || existing.summary || '');
      const needsEnrichment = savedText.includes('داده جریان خرید و فروش حقیقی در دسترس نیست') ||
        savedText.includes('داده صنعت در دسترس نیست');
      if (offset === 0 && needsEnrichment && !isBeforeTodaysGenerationWindow()) {
        const current = await findLatestUsableMarketHistoryRow();
        const currentDataDate = current?.row?.createdAt
          ? toDateOnlyISO(current.row.createdAt)
          : null;
        if (currentDataDate === toDateOnlyISO(reference) &&
            isUsableMarketData(current.marketData) &&
            !isLikelySyntheticMarketData(current.marketData) &&
            hasActualTradingActivity(current.marketData)) {
          const refreshed = await generateMarketSummary({
            marketData: current.marketData,
            fallbackDate: current.row.createdAt || reference
          });
          if (refreshed?.data) {
            ensured.push({ date: toDateOnlyISO(targetDay), status: 'refreshed', id: refreshed.data.id });
            break;
          }
        }
      }
      ensured.push({ date: toDateOnlyISO(targetDay), status: 'existing', id: existing.id });
      // Only the newest existing trading-day summary may remain in storage.
      break;
    }

    // Catch-up can run outside the scheduled cron (including manual/admin calls).
    // Never create today's summary before the official Tehran generation window.
    // Existing summaries are still reported above and are not hidden by this guard.
    if (offset === 0 && isBeforeTodaysGenerationWindow()) {
      ensured.push({
        date: toDateOnlyISO(targetDay),
        status: 'deferred_before_generation_window',
        reason: 'TODAY_SUMMARY_NOT_BEFORE_12_35_TEHRAN'
      });
      continue;
    }

    let marketData = null;
    let fallbackDate = reference;

    if (offset === 0) {
      const current = await findLatestUsableMarketHistoryRow();
      const currentDataDate = current?.row?.createdAt
        ? toDateOnlyISO(current.row.createdAt)
        : null;
      // Never label stale shared-market data as today's summary.
      if (currentDataDate === toDateOnlyISO(reference)) {
        marketData = current?.marketData || null;
        fallbackDate = current?.row?.createdAt || reference;
      } else {
        marketData = null;
      }
    } else {
      const merged = await buildMergedMarketDataForDay(reference);
      marketData = merged?.merged || null;
      fallbackDate = reference;
    }

    if (
      !isUsableMarketData(marketData) ||
      isLikelySyntheticMarketData(marketData) ||
      !hasActualTradingActivity(marketData)
    ) {
      // Weekdays can still be official market holidays. Only persisted data
      // with positive trades, volume, and value proves that trading occurred.
      continue;
    }

    const result = await generateMarketSummary({ marketData, fallbackDate });
    if (result?.data) {
      ensured.push({ date: toDateOnlyISO(targetDay), status: result.generated ? 'created' : 'updated', id: result.data.id });
      // Do not backfill older days: that would replace the latest summary.
      break;
    }
  }

  return ensured;
}


async function rebuildExistingTechnicalSummaries({ limit = SUMMARY_RETENTION_COUNT } = {}) {
  const model = getMarketSummaryModel();
  const rows = await model.findMany({
    orderBy: [{ summaryDate: 'asc' }, { id: 'asc' }],
    take: Math.min(50, Math.max(1, Number(limit) || SUMMARY_RETENTION_COUNT))
  });
  const updated = [];
  for (const record of rows) {
    const raw = parseJsonSafe(record.rawJson) || {};
    const rawData = raw?.data && typeof raw.data === 'object' ? raw.data : {};
    const marketData = {
      ...rawData,
      overallIndex: toNumber(record.overallIndex) ?? pickValue(rawData, FIELD_KEYS.index),
      overallChange: toNumber(record.overallChange) ?? pickValue(rawData, FIELD_KEYS.changeIndex),
      equalIndex: toNumber(record.equalIndex) ?? pickValue(rawData, FIELD_KEYS.equalIndex),
      equalChange: toNumber(record.equalChange) ?? pickValue(rawData, FIELD_KEYS.equalChange),
      marketStatus: record.marketStatus || rawData.marketStatus || rawData.state,
      totalTrades: record.totalTrades,
      totalVolume: record.totalVolume,
      totalValue: record.totalValue,
      positiveStocks: record.positiveStocks,
      negativeStocks: record.negativeStocks,
      neutralStocks: record.neutralStocks,
      topGainers: parseJsonSafe(record.topGainers) || [],
      topLosers: parseJsonSafe(record.topLosers) || [],
      topVolumes: parseJsonSafe(record.topVolumes) || []
    };
    if (!isUsableMarketData(marketData) || isLikelySyntheticMarketData(marketData)) continue;
    const technical = await buildTechnicalMarketAnalysis(marketData, record.summaryDate);
    const content = buildDeterministicSummary({ ...marketData, __technicalAnalysis: technical, __riskAnalysis: technical?.risk || null });
    const saved = await model.update({
      where: { id: record.id },
      data: { content, summary: content }
    });
    updated.push({ id: saved.id, summaryDate: toDateOnlyISO(saved.summaryDate), observations: technical?.indicators?.observations ?? null, technicalAvailable: Boolean(technical?.available) });
  }
  return { updatedCount: updated.length, updated };
}

exports.findOrGenerateLatest = async () => {
  // The latest endpoint is read-only. Daily summaries are generated exclusively
  // by the scheduled marketSummaryCron, including its retry/recovery runs.
  const summaries = await getMarketSummariesFromCache();
  const latest = summaries[0] || null;

  if (!latest) {
    return {
      data: null,
      sourceType: 'none',
      generated: false,
      cached: false,
      reason: 'NO_DAILY_SUMMARY_AVAILABLE'
    };
  }

  return {
    data: normalizeSummaryRecord(latest),
    sourceType: 'db_daily_summary',
    generated: false,
    cached: true,
    reason: 'DAILY_SUMMARY_FROM_DATABASE'
  };
};
exports.findHistory = async ({ page = 1, limit = 10 }) => {
  // History is read-only: daily summaries are generated by the scheduled cron,
  // while this endpoint only returns the persisted retention window from DB.
  const p = Math.max(1, parseInt(page, 10) || 1);
  const l = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
  const summaries = await getMarketSummariesFromCache();
  const items = summaries.slice((p - 1) * l, p * l);
  const total = summaries.length;
  return { data: items, pagination: { total, page: p, limit: l, totalPages: Math.ceil(total / l) } };
};
exports.getAvailableDates = async () => {
  const summaries = await getMarketSummariesFromCache();
  return summaries.map(r => ({ id: r.id, summaryDate: r.date || toDateOnlyISO(r.summaryDate) }));
};
exports.findByDate = async (dateInput) => {
  const target = parseDateInputToTehranDayStart(dateInput);
  if (!target) return null;
  const targetDate = toDateOnlyISO(target);
  const summaries = await getMarketSummariesFromCache();
  return summaries.find(item => (item.date || toDateOnlyISO(item.summaryDate)) === targetDate) || null;
};
exports.generateMarketSummary = generateMarketSummary;
exports.__test = { technicalRsi, technicalMacd, buildBreadth, extractMoneyFlow, extractSectorData, calculateMarketRisk, buildDeterministicSummary, buildTechnicalMarketAnalysis };
exports.estimateForwardResistance = estimateForwardResistance;
exports.findLatestUsableMarketHistoryRow = findLatestUsableMarketHistoryRow;
exports.inspectLatestMarketHistoryRows = async ({ take = 30 } = {}) => {
  const model = getMarketHistoryModel();
  if (!model) return { candidate: null, diagnostics: { reasonCode: 'MODEL_MISSING' } };
  const rows = await model.findMany({ orderBy: { createdAt: 'desc' }, take });
  for (const row of rows) {
    const marketData = extractMarketDataCandidate(parseJsonSafe(row.jsonData));
    if (marketData && !isLikelySyntheticMarketData(marketData)) return { candidate: { row, marketData }, diagnostics: { reasonCode: 'USABLE_MARKET_HISTORY_FOUND', selectedRowId: row.id } };
  }
  return { candidate: null, diagnostics: { reasonCode: 'NO_USABLE_MARKET_HISTORY', checkedRows: rows.length } };
};
exports.normalizeSummaryRecord = normalizeSummaryRecord;
exports.isUsableMarketData = isUsableMarketData;
exports.isLikelySyntheticMarketData = isLikelySyntheticMarketData;
exports.getNowInTehran = () => new Date();
exports.retainOnlyLastNSummaries = async (keep) => { const result = await retainOnlyLastNSummaries(keep); await refreshMarketSummariesCache(); return result; };
exports.refreshMarketSummariesCache = refreshMarketSummariesCache;
exports.runCatchUpForMissingSummary = async ({ daysBack = 14 } = {}) => {
  const boundedDaysBack = Math.min(30, Math.max(1, Number.parseInt(daysBack, 10) || 14));
  const results = await ensureRecentTradingDaySummaries(boundedDaysBack);
  return {
    success: true,
    daysBack: boundedDaysBack,
    generatedCount: results.filter(item => item.status === 'created').length,
    existingCount: results.filter(item => item.status === 'existing').length,
    results
  };
};
exports.findLatestUnsummarizedMarketDay = async () => null;
exports.isTradingDay = isTradingDay;
exports.buildMergedMarketDataForDay = buildMergedMarketDataForDay;
exports.rebuildExistingTechnicalSummaries = rebuildExistingTechnicalSummaries;
exports.getHistoricalIndexSeries = getHistoricalIndexSeries;
