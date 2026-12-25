import { useEffect, useMemo, useRef, useState } from 'react';
import './StockAnalysisPremium.css';
import { ChartBarIcon, ClockIcon, MarketIcon, TrashIcon } from './Icons';
import api from '../api/apiClient';
import { getLatestSummary, getSummaryHistory } from '../services/marketSummaryService';
import { exportElementToPdf } from '../utils/exportToPdf';
import AnalysisDataQualityCard from './AnalysisDataQualityCard';
import SymbolSearchSnapshot from './SymbolSearchSnapshot';
import toast from 'react-hot-toast';
import { formatPortfolioDate } from '../utils/portfolioDate';
import * as analysisHistoryService from '../services/analysisHistoryService';
import {
  getAnalysisHistory,
  getAnalysisHistoryItem,
  deleteAnalysisFromHistory,
  getAnalysisHistoryStats,
  type AnalysisHistoryStats,
} from '../services/analysisHistoryService';


import type {
  AnalysisPoint,
  AnalysisResult,
  AnalysisUsage,
  DailySummary,
  MoneyFlowBreakdown,
  OHLCPoint,
  UnifiedMoneyFlow,
  AnalysisMarketMetrics,
} from '../types/analysis';

type AnalysisHistoryItem = {
  id: string;
  symbol: string;
  result: AnalysisResult | null;
  summary?: string;
  createdAt: string;
  dataStatus?: 'LIVE' | 'CACHED' | 'UNAVAILABLE';
  source?: string;
  fetchedAt?: string;
  stale?: boolean;
};

type MarketSummary = {
  id: number;
  date: string;
  content: string;
  createdAt: string;
  updatedAt?: string | null;
};

type ActiveTab = 'analysis' | 'symbolSearch' | 'marketSummary' | 'history';

type UnifiedMarketData = {
  closingPrice: number | null;
  lastTradedPrice: number | null;
  closingPriceChange: number | null;
  lastPriceChange: number | null;
  closingPriceChangePercent: number | null;
  lastPriceChangePercent: number | null;
  pe: number | null;
  eps: number | null;
  marketCap: number | null;
  tradedVolume: number | null;
  tradedValue: number | null;
  moneyFlow: UnifiedMoneyFlow | null;
  realMoneyFlow?: UnifiedMoneyFlow | null;
  legalMoneyFlow?: UnifiedMoneyFlow | null;
  dailyCandles: OHLCPoint[];
  adjustedDailyCandles: OHLCPoint[];
  hasAnyAdjustedDailyRawSource?: boolean;
  dailySummary: DailySummary | null;
  dailyCandle: OHLCPoint | OHLCPoint[] | null;
  adjustedDailyCandle: OHLCPoint | OHLCPoint[] | null;
  adjustedHistoryQuality?: { status?: string; aligned?: boolean; rawLatestDate?: string | null; adjustedLatestDate?: string | null; rawCount?: number; adjustedCount?: number } | null;
  marketMetrics?: AnalysisMarketMetrics;
};

type FundamentalAnalysisPayload = {
  available?: boolean;
  announcementCount?: number;
  importantAnnouncementCount?: number;
  financialAnnouncementCount?: number;
  score?: number | null;
  scoreStatus?: string;
  scoreCoverage?: number;
  scoreComponents?: unknown;
  reason?: string;
  explanation?: string;
  summary?: string;
  text?: string;
  [key: string]: unknown;
};

type UnifiedAnalysisResult = AnalysisResult & {
  // Canonical deterministic CODAL result. Keep all required AnalysisResult
  // fields so existing UI code remains type-safe; only the Fundamental payload
  // is narrowed from the legacy index-signature type.
  fundamentalAnalysis?: FundamentalAnalysisPayload | string;
  fundamentalAvailable?: boolean;
  fundamentalReason?: string;
  fundamentalData?: unknown;
  meta?: Record<string, unknown>;
  risk_level?: string;
  entryRiskLevel?: string;
  riskReasons?: Array<{ title?: string; description?: string; value?: unknown; severity?: string }>;
  entryRiskReasons?: Array<{ title?: string; description?: string; value?: unknown; severity?: string }>;
  compositeScore?: number;
  decisionBasis?: string;
  technicalExplanation?: string;
  technicalAnalysis?: string;
  ontology_version?: string;
  targets?: Record<string, number>;
  stopLoss?: number | null;
  currentPriceStopLoss?: number | null;
  currentPriceRiskReward?: number | null;
  entryScenarioAssessment?: {
    technicalConfirmedScenarioCount?: number;
    entryAllowedScenarioCount?: number;
    riskBlocksEntry?: boolean;
    riskBlockingReasons?: string[];
    status?: 'entry_allowed' | 'confirmed_but_blocked' | 'awaiting_confirmation';
  };

  // Deterministic technical-analysis metadata
  dataQuality?: unknown;
  dataQualityWarnings?: string[];
  deterministic?: boolean;
  engine?: {
    name: string;
    version: string;
    deterministic: boolean;
  };
};

type NormalizedAnalysis = {
  rawText: string;
  data: UnifiedAnalysisResult | null;
};

type AnalysisDetailState = {
  id?: string;
  symbol?: string;
  fullText?: string;
  parsedResult?: unknown;
  createdAt?: string;
};

const recommendationMap: Record<string, string> = {
  buy: 'خرید',
  sell: 'فروش',
  hold: 'نگهداری',
  strong_buy: 'خرید قوی',
  strong_sell: 'فروش قوی',
  خرید: 'خرید',
  فروش: 'فروش',
  نگهداری: 'نگهداری',
  'خرید قوی': 'خرید قوی',
  'فروش قوی': 'فروش قوی',
};

const riskMap: Record<string, string> = {
  low: 'کم',
  medium: 'متوسط',
  high: 'زیاد',
  پایین: 'کم',
  متوسط: 'متوسط',
  زیاد: 'زیاد',
  کم: 'کم',
  LOW: 'کم',
  MEDIUM: 'متوسط',
  HIGH: 'زیاد',
};

const trendMap: Record<string, string> = {
  bullish: 'صعودی',
  bearish: 'نزولی',
  neutral: 'خنثی',
  up: 'صعودی',
  down: 'نزولی',
  sideways: 'خنثی',
  صعودی: 'صعودی',
  نزولی: 'نزولی',
  خنثی: 'خنثی',
};

const sentimentMap: Record<string, string> = {
  positive: 'مثبت',
  negative: 'منفی',
  neutral: 'خنثی',
  مثبت: 'مثبت',
  منفی: 'منفی',
  خنثی: 'خنثی',
};

function formatTehranPersianDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

function faNumber(value: string | number | undefined | null) {
  if (value === undefined || value === null || value === '') return '—';
  return String(value).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

function formatTargetLabel(value: string): string {
  const normalized = value.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const match = normalized.match(/^(?:target|هدف)\s*#?\s*(\d+)$/i);
  if (match) return `سطح ${faNumber(match[1])}`;
  return faNumber(value);
}

function formatNumber(value: number | string | undefined | null) {
  if (value === undefined || value === null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return faNumber(String(value));
  return faNumber(n.toLocaleString('en-US'));
}

function formatPercent(value: number | string | undefined | null) {
  if (value === undefined || value === null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return faNumber(String(value));
  return `${faNumber(n.toLocaleString('en-US', { maximumFractionDigits: 2 }))}%`;
}
function historySummaryText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const item = value as Record<string, unknown>;
    const preferred = [
      item.text,
      item.summary,
      item.market,
      item.history,
      item.fundamental,
      item.fundamentalRequest,
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (preferred.length > 0) return preferred.join(' | ');
    try { return JSON.stringify(value); } catch { return ''; }
  }
  return String(value);
}


function extractFundamentalScore(source: Record<string, any>, scores: Record<string, any>): number | null {
  const fundamentalAnalysis = source?.fundamentalAnalysis;
  const analysisScore =
    fundamentalAnalysis && typeof fundamentalAnalysis === 'object'
      ? fundamentalAnalysis.score ?? fundamentalAnalysis.fundamentalScore
      : null;

  // The completed deterministic Fundamental result is canonical. Older
  // payload fields can contain 0 from the previous insufficient-data path,
  // so they must not override a calculated CODAL score such as 44.
  const canonicalCalculatedScore =
    fundamentalAnalysis &&
    typeof fundamentalAnalysis === 'object' &&
    fundamentalAnalysis.scoreStatus === 'calculated'
      ? analysisScore
      : null;

  const candidates = source?.deterministic === true
    ? [
        canonicalCalculatedScore,
        analysisScore,
        source?.fundamentalMeta?.score,
        source?.fundamentalMeta?.fundamentalScore,
        source?.scores?.fundamentalScore,
        scores?.fundamentalScore,
        source?.fundamentalScore,
        scores?.fundamental,
        source?.fundamental,
      ]
    : [
        source?.fundamentalScore,
        source?.scores?.fundamentalScore,
        scores?.fundamentalScore,
        analysisScore,
        source?.fundamentalMeta?.score,
        source?.fundamentalMeta?.fundamentalScore,
        scores?.fundamental,
        source?.fundamental,
      ];

  for (const value of candidates) {
    const n = toNum(value);
    if (n !== undefined && n >= 0 && n <= 100) return n;
  }

  return null;
}

function extractFundamentalExplanation(source: Record<string, any>, explanations: Record<string, any>): string {
  const fundamentalAnalysis = source?.fundamentalAnalysis;

  // Prefer the explicit deterministic Codal reason. A legacy
  // fundamentalAnalysis string can contain the old insufficient-data text.
  // The deterministic backend builds fundamentalAnalysis and
  // fundamentalReason from the same Codal result. Prefer that canonical
  // analysis text so a stale legacy explanation cannot mask it.
  const reasonCandidates = source?.deterministic === true
    ? [
        fundamentalAnalysis && typeof fundamentalAnalysis === 'object'
          ? fundamentalAnalysis.reason
          : undefined,
        fundamentalAnalysis && typeof fundamentalAnalysis === 'object'
          ? fundamentalAnalysis.explanation
          : undefined,
        typeof fundamentalAnalysis === 'string' ? fundamentalAnalysis : undefined,
        source?.fundamentalReason,
        source?.fundamentalMeta?.reason,
        explanations?.fundamental,
        source?.detailedFundamentalExplanation,
      ]
    : [
        source?.fundamentalReason,
        source?.fundamentalMeta?.reason,
        explanations?.fundamental,
        source?.detailedFundamentalExplanation,
      ];

  const explicitReason = reasonCandidates.find(
    (value) => typeof value === 'string' && value.trim()
  );

  if (typeof explicitReason === 'string') return explicitReason.trim();

  if (fundamentalAnalysis && typeof fundamentalAnalysis === 'object') {
    const reason = [
      fundamentalAnalysis.reason,
      fundamentalAnalysis.explanation,
      fundamentalAnalysis.summary,
      fundamentalAnalysis.text,
    ].find((value) => typeof value === 'string' && value.trim());

    if (typeof reason === 'string') return reason.trim();
  }

  if (typeof fundamentalAnalysis === 'string' && fundamentalAnalysis.trim()) {
    return fundamentalAnalysis.trim();
  }

  return '';
}

function toNum(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function toNullableNum(v: unknown): number | null {
  const n = toNum(v);
  return n === undefined ? null : n;
}

function toFiniteNumber(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function formatDecimal(v: unknown, digits = 2): string {
  const n = toFiniteNumber(v);
  if (n === null) return '—';
  return faNumber(n.toFixed(digits));
}

function clamp(v: unknown, min: number, max: number, fallback = 0) {
  const n = toNum(v);
  if (n === undefined) return fallback;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function normalizeConfidence(value: unknown): number {
  const n = toNum(value);
  if (n === undefined) return 0;
  const scaled = n <= 1 ? n * 100 : n;
  return Math.round(clamp(scaled, 0, 100, 0));
}

function translateValue(value: string | undefined, map: Record<string, string>) {
  if (!value) return '—';
  const raw = value.trim();
  const lower = raw.toLowerCase();
  return map[raw] ?? map[lower] ?? raw;
}

function parseJsonSafely(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

function getPropByAliases<T>(obj: any, aliases: string[], defaultValue: T | null = null): T | null {
  for (const alias of aliases) {
    const v = alias.includes('.') ? getNestedValue(obj, alias) : obj?.[alias];
    if (v !== undefined && v !== null && v !== '') return v as T;
  }
  return defaultValue;
}

function normalizePoint(input: unknown): AnalysisPoint | null {
  if (typeof input === 'number') return { price: input, reason: '' };
  if (typeof input === 'string') {
    const numeric = toNum(input);
    return numeric !== undefined ? { price: numeric, reason: '' } : null;
  }
  if (input && typeof input === 'object') {
    const point = input as Record<string, unknown>;
    const price = toNum(point.price ?? point.value ?? point.level);
    if (price === undefined) return null;
    return {
      price,
      reason:
        typeof point.reason === 'string'
          ? point.reason
          : typeof point.description === 'string'
          ? point.description
          : typeof point.note === 'string'
          ? point.note
          : '',
    };
  }
  return null;
}

function normalizePoints(input: unknown): AnalysisPoint[] {
  if (!Array.isArray(input)) return [];
  return input.map(normalizePoint).filter((item): item is AnalysisPoint => item !== null);
}

function normalizeUsage(input: unknown): AnalysisUsage | undefined {
  if (!input || typeof input !== 'object') return undefined;
  return input as AnalysisUsage;
}

function normalizeMoneyFlow(input: unknown): UnifiedMoneyFlow | null {
  if (typeof input === 'number') {
    return { inflow: null, outflow: null, net: input, buy: null, sell: null };
  }
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>) : null;
  if (!value) return null;

  const inflow = toNullableNum(value.inflow ?? value.buy ?? value.realMoneyFlowBuy ?? value.legalMoneyFlowBuy);
  const outflow = toNullableNum(value.outflow ?? value.sell ?? value.realMoneyFlowSell ?? value.legalMoneyFlowSell);
  const explicitNet = toNullableNum(value.net ?? value.realMoneyFlow ?? value.legalMoneyFlow);
  const buy = toNullableNum(value.buy ?? value.inflow);
  const sell = toNullableNum(value.sell ?? value.outflow);

  const net = explicitNet !== null ? explicitNet : inflow !== null && outflow !== null ? inflow - outflow : null;

  if (inflow === null && outflow === null && net === null && buy === null && sell === null) return null;
  return { inflow: inflow ?? 0, outflow: outflow ?? 0, net: net ?? 0, buy, sell };
}

function normalizeBreakdown(input: unknown): MoneyFlowBreakdown | null {
  if (!input || typeof input !== 'object') return null;
  const item = input as Record<string, unknown>;
  const inflow = toNullableNum(item.inflow);
  const outflow = toNullableNum(item.outflow);
  const net = toNullableNum(item.net);
  // A net-only record is not a buy/sell breakdown. Let the volume-based
  // fallback derive both sides instead of displaying fabricated zero values.
  if (inflow === null || outflow === null) return null;
  return { inflow, outflow, net: net ?? inflow - outflow };
}

function pickFirstNumber(...values: unknown[]): number | null {
  for (const v of values) {
    const n = toNum(v);
    if (n !== undefined) return n;
  }
  return null;
}

function normalizeCandle(input: unknown): OHLCPoint | null {
  if (!input || typeof input !== 'object') return null;
  const item = input as Record<string, unknown>;

  const date = String(
    getPropByAliases<string>(item, ['date', 'dEven', 'time', 'timestamp', 'dt'], '') ?? ''
  ).trim();

  const open = toNum(getPropByAliases(item, ['open', 'o', 'openPrice', 'first', 'firstPrice', 'pOpen']));
  const high = toNum(getPropByAliases(item, ['high', 'h', 'highPrice', 'max', 'pMax']));
  const low = toNum(getPropByAliases(item, ['low', 'l', 'lowPrice', 'min', 'pMin']));
  const close = toNum(
    getPropByAliases(item, [
      'close',
      'c',
      'closePrice',
      'lastPrice',
      'lastTradedPrice',
      'finalPrice',
      'closingPrice',
      'pDrCotVal',
      'pClosing',
    ])
  );
  const volume = toNum(getPropByAliases(item, ['volume', 'vol', 'qTotTran5J', 'qTotTran']));

  const o = open ?? close;
  const h = high ?? close ?? open;
  const l = low ?? close ?? open;
  const c = close ?? open ?? high ?? low;

  if (o === undefined || h === undefined || l === undefined || c === undefined) return null;

  return {
    date: date || '—',
    open: o,
    high: h,
    low: l,
    close: c,
    ...(volume !== undefined ? { volume } : {}),
  };
}

function normalizeCandleArray(input: unknown): OHLCPoint[] {
  if (!Array.isArray(input)) return [];
  return input.map(normalizeCandle).filter((item): item is OHLCPoint => item !== null);
}

function getArrayLength(input: unknown): number {
  return Array.isArray(input) ? input.length : 0;
}

function getFirstArrayItem<T = unknown>(input: unknown): T | undefined {
  return Array.isArray(input) && input.length > 0 ? (input[0] as T) : undefined;
}

function debugArraySource(label: string, input: unknown, normalized?: OHLCPoint[]): void {
  if (typeof console === 'undefined') return;

  console.log(`[StockAnalysis] ${label}`, {
    isArray: Array.isArray(input),
    rawLength: getArrayLength(input),
    rawFirst: getFirstArrayItem(input),
    normalizedLength: normalized?.length,
    normalizedFirst: normalized?.[0],
  });
}

function normalizeDailySummary(input: unknown): DailySummary | null {
  const item = input && typeof input === 'object' ? (input as Record<string, unknown>) : null;
  if (!item) return null;

  const high = toNullableNum(getPropByAliases(item, ['high', 'highPrice', 'maxPrice', 'max', 'pMax']));
  const low = toNullableNum(getPropByAliases(item, ['low', 'lowPrice', 'minPrice', 'min', 'pMin']));
  const averageDirect = toNullableNum(
    getPropByAliases(item, ['average', 'averagePrice', 'avgPrice', 'meanPrice', 'pAvg'])
  );
  const open = toNum(getPropByAliases(item, ['open', 'o', 'openPrice', 'first', 'firstPrice', 'pOpen']));
  const close = toNum(
    getPropByAliases(item, [
      'close',
      'c',
      'closePrice',
      'lastPrice',
      'lastTradedPrice',
      'finalPrice',
      'closingPrice',
      'pDrCotVal',
      'pClosing',
    ])
  );

  const averageFromOHLC =
    open !== undefined && high !== null && low !== null && close !== undefined
      ? (open + high + low + close) / 4
      : null;

  const average = averageDirect ?? averageFromOHLC;

  const value = toNullableNum(
    getPropByAliases(item, ['value', 'tradedValue', 'tradeValue', 'qTotCap', 'tval'])
  );

  if (high === null && low === null && average === null && value === null) return null;
  return { high, low, average, value };
}

function normalizeMarketMetrics(input: unknown): AnalysisMarketMetrics | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const mm = input as Record<string, unknown>;

  return {
    pe: pickFirstNumber(mm.pe, mm.peRatio, mm.priceToEarnings),
    eps: pickFirstNumber(mm.eps, mm.earningsPerShare),
    marketCap: pickFirstNumber(
      mm.marketCap,
      mm.market_capitalization,
      mm.capitalization,
      mm.marketCapitalization,
      mm.qTotCap,
      mm.tval
    ),
    priceChangePercent: pickFirstNumber(mm.priceChangePercent, mm.pctChange, mm.changePercent),
    tradedValue: pickFirstNumber(mm.tradedValue, mm.tradeValue, mm.value, mm.qTotCap, mm.tval),
    realMoneyFlow: pickFirstNumber(mm.realMoneyFlow),
    legalMoneyFlow: pickFirstNumber(mm.legalMoneyFlow),
    highPrice: pickFirstNumber(mm.highPrice, mm.high, mm.pMax),
    lowPrice: pickFirstNumber(mm.lowPrice, mm.low, mm.pMin),
    averagePrice: pickFirstNumber(mm.averagePrice, mm.avgPrice, mm.average, mm.pAvg),
    lastPrice: pickFirstNumber(mm.lastPrice, mm.lastTradedPrice, mm.closePrice, mm.finalPrice, mm.closingPrice, mm.pDrCotVal, mm.pClosing),
    realMoneyFlowBreakdown: normalizeBreakdown(mm.realMoneyFlowBreakdown),
    legalMoneyFlowBreakdown: normalizeBreakdown(mm.legalMoneyFlowBreakdown),
  };
}

function getLastHistoryRecord(history: unknown): Record<string, any> | null {
  if (Array.isArray(history) && history.length > 0) {
    const last = history[history.length - 1];
    return last && typeof last === 'object' ? (last as Record<string, any>) : null;
  }
  if (history && typeof history === 'object') return history as Record<string, any>;
  return null;
}

function hasSufficientMarketData(analysis: UnifiedAnalysisResult | null | undefined): boolean {
  if (!analysis?.marketData) return false;

  const md = analysis.marketData;
  const mm = analysis.marketMetrics ?? md.marketMetrics;

  const hasPrice =
    toNum(md.closingPrice) !== undefined ||
    toNum(md.lastTradedPrice) !== undefined ||
    toNum(mm?.lastPrice) !== undefined;

  const hasHistory =
    (md.dailyCandles?.length ?? 0) > 0 ||
    !!md.dailyCandle ||
    (md.adjustedDailyCandles?.length ?? 0) > 0 ||
    !!md.adjustedDailyCandle;

  return hasPrice || hasHistory;
}

function normalizeAnalysisShape(input: unknown): UnifiedAnalysisResult | null {
  if (!input || typeof input !== 'object') return null;

  const source = input as Record<string, any>;
  // Quote fields may be returned in `market`, `marketData.market`, or the
  // canonical `marketData` object depending on the analysis endpoint/version.
  // Merge them so an empty wrapper cannot hide the actual price fields.
  const marketData = {
    ...(source.marketData?.market ?? {}),
    ...(source.market ?? {}),
    ...(source.marketData ?? {}),
  };
  const rawHistory = source.marketHistory ?? marketData.marketHistory ?? [];
  const lastHistoryRecord = getLastHistoryRecord(rawHistory) ?? {};
  const scores = source.scores ?? {};
  const signals = source.signals ?? {};
  const explanations = source.explanations ?? {};

  const sourceMetrics = normalizeMarketMetrics(source.marketMetrics ?? source.market ?? source);
  const mdMetrics = normalizeMarketMetrics(marketData.marketMetrics ?? marketData);
  const mhMetrics = normalizeMarketMetrics(lastHistoryRecord.marketMetrics ?? lastHistoryRecord.metrics ?? lastHistoryRecord);

  const mergedMetrics: AnalysisMarketMetrics | undefined =
    sourceMetrics || mdMetrics || mhMetrics
      ? { ...(sourceMetrics ?? {}), ...(mdMetrics ?? {}), ...(mhMetrics ?? {}) }
      : undefined;

  const rawCanonicalMoneyFlow =
    marketData.moneyFlow ?? lastHistoryRecord.moneyFlow ?? source.moneyFlow;
  const nestedMoneyFlow =
    rawCanonicalMoneyFlow && typeof rawCanonicalMoneyFlow === 'object'
      ? (rawCanonicalMoneyFlow as Record<string, unknown>)
      : null;
  const normalizeParticipantFlow = (participant: unknown) => {
    if (typeof participant === 'number') return { net: participant };
    if (!participant || typeof participant !== 'object') return null;
    const item = participant as Record<string, unknown>;
    const inflow = toNullableNum(item.inflow ?? item.buyValue ?? item.buy);
    const outflow = toNullableNum(item.outflow ?? item.sellValue ?? item.sell);
    const explicitNet = toNullableNum(item.net ?? item.netValue);
    return {
      ...item,
      inflow,
      outflow,
      net: explicitNet ?? (inflow !== null && outflow !== null ? inflow - outflow : null),
    };
  };
  const hasNestedMoneyFlow = Boolean(
    nestedMoneyFlow &&
      ['real', 'legal', 'individual', 'institutional'].some((key) =>
        Object.prototype.hasOwnProperty.call(nestedMoneyFlow, key)
      )
  );
  // Keep the participant-level BRS objects intact: buyVolume/sellVolume are
  // required by the display fallback when direct monetary values are absent.
  const canonicalMoneyFlow = hasNestedMoneyFlow
    ? ({
        ...nestedMoneyFlow!,
        real: normalizeParticipantFlow(nestedMoneyFlow!.real ?? nestedMoneyFlow!.individual),
        individual: normalizeParticipantFlow(nestedMoneyFlow!.individual ?? nestedMoneyFlow!.real),
        legal: normalizeParticipantFlow(nestedMoneyFlow!.legal ?? nestedMoneyFlow!.institutional),
        institutional: normalizeParticipantFlow(nestedMoneyFlow!.institutional ?? nestedMoneyFlow!.legal),
      } as unknown as UnifiedMoneyFlow)
    : normalizeMoneyFlow(rawCanonicalMoneyFlow) ??
      normalizeMoneyFlow({
        net: pickFirstNumber(source.realMoneyFlow, source.legalMoneyFlow, mergedMetrics?.realMoneyFlow),
      });

  const rawRealMoneyFlow =
    marketData.realMoneyFlow ?? lastHistoryRecord.realMoneyFlow ?? source.realMoneyFlow;
  const realMoneyFlowAliases = {
    realMoneyFlowBuy: pickFirstNumber(
      marketData.realMoneyFlowBuy, lastHistoryRecord.realMoneyFlowBuy, source.realMoneyFlowBuy
    ),
    realMoneyFlowSell: pickFirstNumber(
      marketData.realMoneyFlowSell, lastHistoryRecord.realMoneyFlowSell, source.realMoneyFlowSell
    ),
  };
  const realMoneyFlow =
    normalizeMoneyFlow(
      rawRealMoneyFlow && typeof rawRealMoneyFlow === 'object'
        ? { ...realMoneyFlowAliases, ...(rawRealMoneyFlow as Record<string, unknown>) }
        : {
            ...realMoneyFlowAliases,
            net: toNullableNum(rawRealMoneyFlow) ?? pickFirstNumber(mergedMetrics?.realMoneyFlow),
          }
    ) ?? null;

  const rawLegalMoneyFlow =
    marketData.legalMoneyFlow ?? lastHistoryRecord.legalMoneyFlow ?? source.legalMoneyFlow;
  const legalMoneyFlowAliases = {
    legalMoneyFlowBuy: pickFirstNumber(
      marketData.legalMoneyFlowBuy, lastHistoryRecord.legalMoneyFlowBuy, source.legalMoneyFlowBuy
    ),
    legalMoneyFlowSell: pickFirstNumber(
      marketData.legalMoneyFlowSell, lastHistoryRecord.legalMoneyFlowSell, source.legalMoneyFlowSell
    ),
  };
  const legalMoneyFlow =
    normalizeMoneyFlow(
      rawLegalMoneyFlow && typeof rawLegalMoneyFlow === 'object'
        ? { ...legalMoneyFlowAliases, ...(rawLegalMoneyFlow as Record<string, unknown>) }
        : {
            ...legalMoneyFlowAliases,
            net: toNullableNum(rawLegalMoneyFlow) ?? pickFirstNumber(mergedMetrics?.legalMoneyFlow),
          }
    ) ?? null;

  const historyArray = Array.isArray(rawHistory) ? rawHistory : [];

  const dailySourceCandidates = [
    { label: 'marketData.dailyCandles', value: marketData.dailyCandles },
    { label: 'source.dailyCandles', value: source.dailyCandles },
    { label: 'historyArray', value: historyArray },
    { label: 'marketData.dailyCandle', value: marketData.dailyCandle ? [marketData.dailyCandle] : [] },
    { label: 'lastHistoryRecord.dailyCandle', value: lastHistoryRecord.dailyCandle ? [lastHistoryRecord.dailyCandle] : [] },
    { label: 'source.dailyCandle', value: source.dailyCandle ? [source.dailyCandle] : [] },
  ];

  const adjustedDailySourceCandidates = [
    { label: 'marketData.adjustedDailyCandles', value: marketData.adjustedDailyCandles },
    { label: 'source.adjustedDailyCandles', value: source.adjustedDailyCandles },
    { label: 'marketData.priceHistory.adjustedDaily', value: marketData.priceHistory?.adjustedDaily },
    { label: 'source.priceHistory.adjustedDaily', value: source.priceHistory?.adjustedDaily },
    { label: 'marketData.adjustedCandles', value: marketData.adjustedCandles },
    { label: 'source.adjustedCandles', value: source.adjustedCandles },
    { label: 'marketData.adjustedDailyCandle', value: marketData.adjustedDailyCandle ? [marketData.adjustedDailyCandle] : [] },
    { label: 'source.adjustedDailyCandle', value: source.adjustedDailyCandle ? [source.adjustedDailyCandle] : [] },
  ];

  const dailyCandlesSource =
  dailySourceCandidates.find(({ value }) => Array.isArray(value) && value.length > 0)?.value ?? [];

const adjustedDailyCandlesSource =
  adjustedDailySourceCandidates.find(({ value }) => Array.isArray(value) && value.length > 0)?.value ?? [];

const hasAnyAdjustedDailyRawSource = adjustedDailySourceCandidates.some(
  ({ value }) => Array.isArray(value) && value.length > 0
);

const dailyCandles = normalizeCandleArray(dailyCandlesSource);
const adjustedDailyCandles = normalizeCandleArray(adjustedDailyCandlesSource);

const dailyCandle =
  normalizeCandle(
    marketData.dailyCandle ??
      lastHistoryRecord.dailyCandle ??
      source.dailyCandle
  ) ??
  (dailyCandles.length > 0 ? dailyCandles[dailyCandles.length - 1] : null);

const adjustedDailyCandle =
  normalizeCandle(
    marketData.adjustedDailyCandle ??
      source.adjustedDailyCandle
  ) ??
  (adjustedDailyCandles.length > 0 ? adjustedDailyCandles[adjustedDailyCandles.length - 1] : null);

const hasAdjustedDailyDisplayData =
  adjustedDailyCandles.length > 0 || !!adjustedDailyCandle;

const showAdjustedDailyCandle = hasAdjustedDailyDisplayData;


  if (typeof console !== 'undefined') {
    console.groupCollapsed('[StockAnalysis] candle source debug');

    dailySourceCandidates.forEach(({ label, value }) => {
      debugArraySource(label, value, label === 'historyArray' ? dailyCandles : undefined);
    });

    adjustedDailySourceCandidates.forEach(({ label, value }) => {
      const selected = value === adjustedDailyCandlesSource;
      debugArraySource(label, value, selected ? adjustedDailyCandles : undefined);
    });

    console.log('[StockAnalysis] candle resolution', {
      selectedDailySource:
        dailySourceCandidates.find(({ value }) => value === dailyCandlesSource)?.label ?? 'none',
      selectedAdjustedSource:
        adjustedDailySourceCandidates.find(({ value }) => value === adjustedDailyCandlesSource)?.label ?? 'none',
      dailyCandlesLength: dailyCandles.length,
      adjustedDailyCandlesLength: adjustedDailyCandles.length,
      hasAnyAdjustedDailyRawSource,
      hasAdjustedDailyCandles: adjustedDailyCandles.length > 0,
      dailyFirst: dailyCandles[0],
      adjustedFirst: adjustedDailyCandles[0],
    });

    console.groupEnd();
  }

  const dailySummary = normalizeDailySummary(
    marketData.dailySummary ??
      lastHistoryRecord.dailySummary ??
      source.dailySummary ??
      lastHistoryRecord
  );

  // Canonical TSETMC/BRS mapping
  // closing price = pClosing / pc
  // last traded price = pDrCotVal / pl

  const closingPrice = pickFirstNumber(
    marketData.closingPrice,
    marketData.pClosing,
    marketData.pc,
    marketData.close,

    lastHistoryRecord.closingPrice,
    lastHistoryRecord.pClosing,
    lastHistoryRecord.pc,
    lastHistoryRecord.close,

    source.closingPrice,
    source.pClosing,
    source.pc,
    source.close
  );

  const lastTradedPrice = pickFirstNumber(
    marketData.lastTradedPrice,
    marketData.price?.last,
    marketData.pDrCotVal,
    marketData.pl,
    marketData.last,

    lastHistoryRecord.lastTradedPrice,
    lastHistoryRecord.price?.last,
    lastHistoryRecord.pDrCotVal,
    lastHistoryRecord.pl,
    lastHistoryRecord.last,

    source.lastTradedPrice,
    source.price?.last,
    source.pDrCotVal,
    source.pl,
    source.last
  );


  const lastPriceChange = pickFirstNumber(
    marketData.lastChange,
    marketData.price?.lastChange,
    marketData.plc,
    lastHistoryRecord.lastChange,
    lastHistoryRecord.price?.lastChange,
    lastHistoryRecord.plc,
    source.lastChange,
    source.price?.lastChange,
    source.plc,
    (mergedMetrics as any)?.lastChange,
  );

  const lastPriceChangePercent = pickFirstNumber(
    marketData.lastPriceChangePercent,
    marketData.price?.lastChangePercent,
    marketData.lastChangePercent,
    marketData.plp,

    lastHistoryRecord.lastPriceChangePercent,
    lastHistoryRecord.price?.lastChangePercent,
    lastHistoryRecord.lastChangePercent,
    lastHistoryRecord.plp,

    source.lastPriceChangePercent,
    source.price?.lastChangePercent,
    source.lastChangePercent,
    source.plp,

    mergedMetrics?.lastPriceChangePercent,
    (mergedMetrics as any)?.priceChangePercent,
  );

  const closingPriceChange = pickFirstNumber(
    marketData.closingChange,
    marketData.price?.closingChange,
    marketData.pcc,
    lastHistoryRecord.closingChange,
    lastHistoryRecord.price?.closingChange,
    lastHistoryRecord.pcc,
    source.closingChange,
    source.price?.closingChange,
    source.pcc,
    (mergedMetrics as any)?.closingChange,
  );

  const calculatedClosingPriceChangePercent =
    closingPrice !== null &&
    lastTradedPrice !== null &&
    lastPriceChangePercent !== null &&
    Number.isFinite(closingPrice) &&
    Number.isFinite(lastTradedPrice) &&
    Number.isFinite(lastPriceChangePercent) &&
    lastTradedPrice > 0 &&
    1 + lastPriceChangePercent / 100 > 0
      ? (() => {
          const referencePrice =
            lastTradedPrice / (1 + lastPriceChangePercent / 100);

          if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
            return null;
          }

          const percent =
            ((closingPrice - referencePrice) / referencePrice) * 100;

          return Number.isFinite(percent)
            ? Number(percent.toFixed(2))
            : null;
        })()
      : null;

  const explicitClosingPriceChangePercent = pickFirstNumber(
    marketData.closingPriceChangePercent,
    marketData.closeChangePercent,
    marketData.pcp,

    lastHistoryRecord.closingPriceChangePercent,
    lastHistoryRecord.closeChangePercent,
    lastHistoryRecord.pcp,

    source.closingPriceChangePercent,
    source.closeChangePercent,
    source.pcp
  );

  const closingPriceChangePercent =
    explicitClosingPriceChangePercent ??
    calculatedClosingPriceChangePercent;

  const pe = pickFirstNumber(marketData.pe, lastHistoryRecord.pe, mergedMetrics?.pe, source.pe);
  const eps = pickFirstNumber(marketData.eps, lastHistoryRecord.eps, mergedMetrics?.eps, source.eps);

  const marketCap = pickFirstNumber(
    marketData.marketCap, marketData.marketValue, marketData.qTotCap, marketData.tval,
    lastHistoryRecord.marketCap, lastHistoryRecord.marketValue, lastHistoryRecord.qTotCap, lastHistoryRecord.tval,
    mergedMetrics?.marketCap, source.marketCap, source.marketValue, source.qTotCap, source.tval
  );

  const tradedVolume = pickFirstNumber(
    marketData.tradedVolume, marketData.volume, marketData.vol, marketData.qTotTran5J,
    lastHistoryRecord.tradedVolume, lastHistoryRecord.volume, lastHistoryRecord.vol, lastHistoryRecord.qTotTran5J,
    source.tradedVolume, source.volume, source.vol, source.qTotTran5J
  );

  const tradedValue = pickFirstNumber(
    marketData.tradedValue, marketData.tradeValue, marketData.value, marketData.qTotCap, marketData.tval,
    lastHistoryRecord.tradedValue, lastHistoryRecord.tradeValue, lastHistoryRecord.value, lastHistoryRecord.qTotCap, lastHistoryRecord.tval, lastHistoryRecord.qTotTran5J,
    mergedMetrics?.tradedValue, source.tradedValue, source.tradeValue, source.value, source.qTotCap, source.tval, source.qTotTran5J, dailySummary?.value
  );

  const normalized: UnifiedAnalysisResult = {
    symbol: renderableText(source.symbol, 'نامشخص'),
    summary: historySummaryText(source.summary) || historySummaryText(source.explanations) || '',
    recommendation: normalizeEnum(
      source.recommendation ?? source.recommendationFa,
      recommendationValues,
      'hold'
    ),
    riskLevel: normalizeEnum(source.riskLevel ?? source.risk_level, riskValues, 'medium'),
    entryRiskLevel: source.entryRiskLevel == null && source.entry_risk_level == null
      ? undefined
      : normalizeEnum(source.entryRiskLevel ?? source.entry_risk_level, riskValues, 'medium'),
    riskReasons: Array.isArray(source.riskReasons) ? source.riskReasons : [],
    entryRiskReasons: Array.isArray(source.entryRiskReasons) ? source.entryRiskReasons : [],
    shortTermTrend: normalizeEnum(source.shortTermTrend ?? source.short_term_trend, trendValues, 'neutral'),
    mediumTermTrend: normalizeEnum(source.mediumTermTrend ?? source.medium_term_trend, trendValues, 'neutral'),
    sentiment: normalizeEnum(source.sentiment, sentimentValues, 'neutral'),
    confidence: normalizeConfidence(source.confidence),
    analysisDate: source.analysisDate ?? source.analysis_date ?? source.createdAt ?? new Date().toISOString(),
    meta: source.meta ?? {},
    model: historySummaryText(source.model) || undefined,
    usage: normalizeUsage(source.usage) ?? null,
    rawData: source.rawData,
    ontology_version: source.ontology_version,
    risk_level: source.risk_level,
    compositeScore: toNullableNum(source.compositeScore ?? source.finalScore ?? source.scoreBreakdown?.compositeScore) ?? undefined,
    decisionBasis: historySummaryText(source.decisionBasis) || undefined,
    // Use the canonical deterministic technical explanation when available.
    // Without this normalization the UI falls back to the legacy one-line
    // technicalAnalysis field, which makes the formatted explanation appear
    // collapsed into a single paragraph.
    technicalExplanation:
      historySummaryText(
        source.technicalExplanation ??
          source.technicalAnalysis ??
          source.detailedTechnicalExplanation ??
          source.technicalReason ??
          explanations.technical ??
          (source.deterministic === true && Array.isArray(source.reasons)
            ? source.reasons.join('\\n')
            : '')
      ) || undefined,
    marketMetrics: mergedMetrics,
    // Preserve deterministic analysis metadata from the backend
    dataQuality: source.dataQuality,
    dataQualityWarnings: Array.isArray(source.dataQualityWarnings)
      ? source.dataQualityWarnings.filter((item: unknown): item is string => typeof item === 'string')
      : [],
    deterministic: source.deterministic,
    engine: source.engine,

    recommendationFa: source.recommendationFa,
    indicators: source.indicators,
    supportResistance: source.supportResistance,
    riskWarnings: source.riskWarnings,
    scoreBreakdown: source.scoreBreakdown,
    reasons: source.reasons,
    source: source.source,

    // Preserve the canonical Fundamental object in normalized state as well.
    // Scalar score/reason fields remain derived aliases for legacy UI/history code.
    fundamentalAnalysis: source.fundamentalAnalysis,
    fundamentalAvailable:
      source.fundamentalAvailable ??
      (
        source.fundamentalAnalysis &&
        typeof source.fundamentalAnalysis === 'object'
          ? source.fundamentalAnalysis.available === true &&
            source.fundamentalAnalysis.scoreStatus === 'calculated' &&
            toNum(source.fundamentalAnalysis.score) !== undefined
          : false
      ),
    fundamentalReason: extractFundamentalExplanation(source, explanations) || undefined,

    marketData: {
      closingPrice,
      lastTradedPrice,
      closingPriceChange,
      lastPriceChange,
      closingPriceChangePercent,
      lastPriceChangePercent,
      pe,
      eps,
      marketCap,
      tradedVolume,
      tradedValue,
      moneyFlow: canonicalMoneyFlow,
      realMoneyFlow,
      legalMoneyFlow,
      dailyCandles,
      adjustedDailyCandles,
      hasAnyAdjustedDailyRawSource,
      dailySummary,
      dailyCandle,
      adjustedDailyCandle,
      adjustedHistoryQuality: source.adjustedHistoryQuality ?? marketData.adjustedHistoryQuality ?? null,
      marketMetrics: mergedMetrics,
    },

    // Always derive the displayed Fundamental score from the canonical CODAL payload first.\n    // This prevents a legacy scalar value of 0 from masking a calculated nested score.\n    fundamentalScore: extractFundamentalScore(\n      {\n        ...source,\n        fundamentalAnalysis: source.fundamentalAnalysis,\n        fundamentalScore:\n          source?.fundamentalAnalysis &&\n          typeof source.fundamentalAnalysis === 'object' &&\n          source.fundamentalAnalysis.scoreStatus === 'calculated'\n            ? source.fundamentalAnalysis.score\n            : source.fundamentalScore,\n      },\n      scores\n    ),
    technicalScore: (() => {
      const value = source?.technicalScore ?? scores?.technicalScore ?? source?.score ?? scores?.technical ?? source?.technical;
      return value === null || value === undefined || value === '' ? null : clamp(value, 0, 100, 0);
    })(),
    scores: {
      fundamentalScore: extractFundamentalScore(source, scores),
      technicalScore: (() => {
        const value = source?.technicalScore ?? scores?.technicalScore ?? source?.score ?? scores?.technical ?? source?.technical;
        return value === null || value === undefined || value === '' ? null : clamp(value, 0, 100, 0);
      })(),
    },

    signals: {
      entryPoints: normalizePoints(signals.entryPoints ?? source.entryPoints),
      exitPoints: normalizePoints(signals.exitPoints ?? source.exitPoints),
      stopLoss: toNum(signals.stopLoss ?? source.stopLoss) ?? null,
      currentPriceStopLoss: toNum(signals.currentPriceStopLoss ?? source.currentPriceStopLoss) ?? null,
      currentPriceTarget: toNum(signals.currentPriceTarget ?? source.currentPriceTarget) ?? null,
      currentPriceRiskReward: toNum(signals.currentPriceRiskReward ?? source.currentPriceRiskReward) ?? null,
      entryDistancePercent: toNum(signals.entryDistancePercent ?? source.entryDistancePercent) ?? null,
      entryDistanceLimit: toNum(signals.entryDistanceLimit ?? source.entryDistanceLimit) ?? null,
      entryScenarios: Array.isArray(signals.entryScenarios ?? source.entryScenarios) ? (signals.entryScenarios ?? source.entryScenarios) : [],
      targets:
        signals.targets && typeof signals.targets === 'object'
          ? signals.targets
          : source.targets && typeof source.targets === 'object'
          ? source.targets
          : {},
      timeframe: historySummaryText(signals.timeframe ?? source.timeframe) || 'روزانه',
    },

    explanations: {
      // Historical analysis payloads may contain nested objects instead of renderable text.
      // Normalize every explanation field before it reaches JSX.
      fundamental:
        extractFundamentalExplanation(source, explanations) || '—',
      technical:
        historySummaryText(
          explanations.technical ??
            source.technicalReason ??
            source.detailedTechnicalExplanation ??
            source.technicalAnalysis ??
            (source.deterministic === true && Array.isArray(source.reasons) ? source.reasons.join(' ') : '')
        ) || '—',
      additional:
        historySummaryText(
          explanations.additional ??
            source.additionalExplanation ??
            source.details ??
            ''
        ) || '',
    },

    targets:
      signals.targets && typeof signals.targets === 'object'
        ? signals.targets
        : source.targets && typeof source.targets === 'object'
        ? source.targets
        : {},
    stopLoss: toNum(signals.stopLoss ?? source.stopLoss),
  };

  return normalized;
}

function normalizeAnalysisResponse(payload: any): NormalizedAnalysis {
  const root = payload?.data ?? payload?.result ?? payload?.analysis ?? payload?.message ?? payload;

  if (!root) return { rawText: 'پاسخ تحلیل دریافت نشد.', data: null };

  if (root && typeof root === 'object' && root.data && typeof root.data === 'object') {
    const nested = normalizeAnalysisShape(root.data);
    return {
      rawText: typeof root.content === 'string' ? root.content : JSON.stringify(root.data, null, 2),
      data: nested,
    };
  }

  if (typeof root === 'string') {
    const parsed = parseJsonSafely(root);
    if (parsed && typeof parsed === 'object') return { rawText: root, data: normalizeAnalysisShape(parsed) };
    return { rawText: root, data: null };
  }

  if (typeof root === 'object') return { rawText: JSON.stringify(root, null, 2), data: normalizeAnalysisShape(root) };

  return { rawText: String(root), data: null };
}

function getRecommendationTone(recommendation?: string) {
  const value = (recommendation || '').toLowerCase();
  if (value.includes('buy') || value.includes('خرید')) {
    return { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200' };
  }
  if (value.includes('sell') || value.includes('فروش')) {
    return { text: 'text-rose-800', bg: 'bg-rose-50', border: 'border-rose-200' };
  }
  return { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200' };
}

function getRiskTone(risk?: string) {
  const value = (risk || '').toLowerCase();
  if (value.includes('کم') || value.includes('low')) return 'text-emerald-700';
  if (value.includes('زیاد') || value.includes('high')) return 'text-rose-700';
  return 'text-amber-700';
}

function getPercentToneClass(value: number | null | undefined) {
  if ((value ?? 0) > 0) return 'text-emerald-700';
  if ((value ?? 0) < 0) return 'text-rose-700';
  return 'text-slate-900';
}

function SectionHeader({
  title,
  subtitle,
  tone = 'slate',
}: {
  title: string;
  subtitle?: string;
  tone?: 'slate' | 'blue' | 'emerald' | 'rose' | 'indigo';
}) {
  const toneMap: Record<string, string> = {
    slate: 'text-slate-900',
    blue: 'text-blue-900',
    emerald: 'text-emerald-900',
    rose: 'text-rose-900',
    indigo: 'text-indigo-900',
  };

  return (
    <div className="mb-3" data-pdf-heading="true">
      <div className={`text-[15px] font-bold leading-6 ${toneMap[tone]}`}>{title}</div>
      {subtitle ? <div className="mt-1 text-[12px] font-medium leading-5 text-slate-500">{subtitle}</div> : null}
    </div>
  );
}

function renderableText(value: unknown, fallback = '—'): string {
  const text = historySummaryText(value);
  return text.trim() ? text : fallback;
}

function normalizeEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = historySummaryText(value).trim();
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  const aliases: Record<string, string> = {
    buy: 'buy',
    'خرید': 'buy',
    sell: 'sell',
    'فروش': 'sell',
    hold: 'hold',
    'نگهداری': 'hold',
    bullish: 'bullish',
    'صعودی': 'bullish',
    bearish: 'bearish',
    'نزولی': 'bearish',
    neutral: 'neutral',
    'خنثی': 'neutral',
    positive: 'positive',
    'مثبت': 'positive',
    negative: 'negative',
    'منفی': 'negative',
    low: 'low',
    'کم': 'low',
    medium: 'medium',
    'متوسط': 'medium',
    high: 'high',
    'زیاد': 'high',
  };
  const canonical = aliases[raw] ?? aliases[lower] ?? lower;
  return allowed.includes(canonical as T) ? (canonical as T) : fallback;
}

const recommendationValues = ['buy', 'hold', 'sell'] as const;
const riskValues = ['low', 'medium', 'high'] as const;
const trendValues = ['bullish', 'neutral', 'bearish'] as const;
const sentimentValues = ['positive', 'neutral', 'negative'] as const;

function MetricCard({
  label,
  value,
  tone = 'slate',
  valueClassName,
}: {
  label: string;
  value: unknown;
  tone?: 'slate' | 'blue' | 'emerald' | 'rose' | 'amber' | 'indigo' | 'violet';
  valueClassName?: string;
}) {
  const toneClasses: Record<string, string> = {
    slate: 'border-slate-200 bg-slate-50 text-slate-900',
    blue: 'border-blue-200 bg-blue-50 text-blue-900',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    rose: 'border-rose-200 bg-rose-50 text-rose-900',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    indigo: 'border-indigo-200 bg-indigo-50 text-indigo-900',
    violet: 'border-violet-200 bg-violet-50 text-violet-900',
  };

  return (
    <div className={`rounded-xl border p-3 ${toneClasses[tone]}`}>
      <div className="text-[11px] font-semibold leading-5 text-slate-500">{label}</div>
      <div className={`mt-1 text-[17px] font-extrabold leading-7 ${valueClassName ?? ''}`}>
        {renderableText(value)}
      </div>
    </div>
  );
}

function DetailRow({
  label,
  value,
  valueClassName = 'text-slate-900',
}: {
  label: string;
  value: unknown;
  valueClassName?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <span className="text-[13px] font-medium leading-6 text-slate-500">{label}</span>
      <span className={`text-left text-[14px] font-semibold leading-6 ${valueClassName}`}>
        {renderableText(value)}
      </span>
    </div>
  );
}

type ChartLevel = {
  price: number;
  label: string;
  tone: 'support' | 'resistance' | 'entry' | 'target' | 'stop';
};

function collectChartPrices(input: unknown, aliases: string[]): number[] {
  if (input === undefined || input === null) return [];
  if (Array.isArray(input)) return input.flatMap((item) => collectChartPrices(item, aliases));
  if (typeof input === 'number' && Number.isFinite(input)) return [input];
  if (typeof input === 'string') {
    const n = toNum(input);
    return n === undefined ? [] : [n];
  }
  if (typeof input === 'object') {
    const item = input as Record<string, unknown>;
    for (const key of aliases) {
      if (key in item) {
        const found = collectChartPrices(item[key], aliases);
        if (found.length) return found;
      }
    }
    const direct = toNum(item.price ?? item.value ?? item.level ?? item.levelPrice);
    return direct === undefined ? [] : [direct];
  }
  return [];
}

function uniquePrices(values: number[]): number[] {
  return Array.from(new Set(values.filter((v) => Number.isFinite(v) && v > 0)));
}

function buildChartLevels(
  supportResistance: unknown,
  entryPoints: AnalysisPoint[],
  exitPoints: AnalysisPoint[],
  targets: number[] | Record<string, number>,
  stopLoss: number | null | undefined,
): ChartLevel[] {
  const sr = supportResistance && typeof supportResistance === 'object'
    ? supportResistance as Record<string, unknown>
    : {};

  const supports = uniquePrices(collectChartPrices(
    sr.support ?? sr.supports ?? sr.supportLevels ?? sr.supportLevel ?? sr.supportsLevels,
    ['price', 'value', 'level', 'levelPrice']
  )).slice(0, 3);

  const resistances = uniquePrices(collectChartPrices(
    sr.resistance ?? sr.resistances ?? sr.resistanceLevels ?? sr.resistanceLevel ?? sr.resistancesLevels,
    ['price', 'value', 'level', 'levelPrice']
  )).slice(0, 3);

  const levels: ChartLevel[] = [
    ...supports.map((price, i) => ({ price, label: i === 0 ? 'حمایت' : `حمایت ${i + 1}`, tone: 'support' as const })),
    ...resistances.map((price, i) => ({ price, label: i === 0 ? 'مقاومت' : `مقاومت ${i + 1}`, tone: 'resistance' as const })),
    ...entryPoints.slice(0, 3).map((p, i) => ({ price: p.price, label: i === 0 ? 'ورود' : `ورود ${i + 1}`, tone: 'entry' as const })),
    ...exitPoints.slice(0, 3).map((p, i) => ({ price: p.price, label: i === 0 ? 'خروج' : `خروج ${i + 1}`, tone: 'target' as const })),
  ];

  if (Array.isArray(targets)) {
    levels.push(...targets.slice(0, 3).map((price, i) => ({
      price,
      label: i === 0 ? 'هدف خروج' : `هدف خروج ${i + 1}`,
      tone: 'target' as const,
    })));
  } else if (targets && typeof targets === 'object') {
    levels.push(...Object.entries(targets).slice(0, 3).map(([label, price]) => ({
      price,
      label: formatTargetLabel(label || 'هدف خروج'),
      tone: 'target' as const,
    })));
  }

  const sl = toNum(stopLoss);
  if (sl !== undefined) levels.push({ price: sl, label: 'حد ضرر', tone: 'stop' });

  const seen = new Set<string>();
  return levels.filter((level) => {
    const key = `${level.tone}:${level.price}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function CandleChart({
  data,
  theme,
  supportResistance,
  entryPoints = [],
  exitPoints = [],
  targets = {},
  stopLoss,
}: {
  data: OHLCPoint[];
  theme?: string;
  supportResistance?: unknown;
  entryPoints?: AnalysisPoint[];
  exitPoints?: AnalysisPoint[];
  targets?: number[] | Record<string, number>;
  stopLoss?: number | null;
}) {
  const candles = data.filter(
    (item) =>
      Number.isFinite(Number(item.open)) &&
      Number.isFinite(Number(item.high)) &&
      Number.isFinite(Number(item.low)) &&
      Number.isFinite(Number(item.close))
  );

  const levels = buildChartLevels(supportResistance, entryPoints, exitPoints, targets, stopLoss);

  if (!candles.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-[13px] font-medium text-slate-500">
        داده‌ای برای نمایش نمودار موجود نیست.
      </div>
    );
  }

  // Keep the level-label rail compact and center every value/title inside its box.
  const width = 1420;
  const height = 660;
  const left = 124;
  const right = 260;
  const top = 32;
  const bottom = 64;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const allValues = [...candles.flatMap((c) => [Number(c.high), Number(c.low)]), ...levels.map((l) => l.price)].filter(Number.isFinite);
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const padding = Math.max((rawMax - rawMin) * 0.08, rawMax * 0.005, 1);
  const minPrice = rawMin - padding;
  const maxPrice = rawMax + padding;
  const priceRange = Math.max(maxPrice - minPrice, 1);
  const xFor = (index: number) => left + ((index + 0.5) / candles.length) * plotWidth;
  const yFor = (price: number) => top + ((maxPrice - price) / priceRange) * plotHeight;
  const candleWidth = Math.max(4, Math.min(16, (plotWidth / candles.length) * 0.62));
  const gridCount = 5;
  const isDark = theme === 'dark';

  // Two clearly separated lines, vertically centered in a compact label box.
  const labelHalfHeight = 25;
  const labelGap = labelHalfHeight * 2 + 7;
  const labelMinY = top + labelHalfHeight;
  const labelMaxY = top + plotHeight - labelHalfHeight;
  const positionedLevels = levels.map((level, index) => ({ level, index, actualY: yFor(level.price), labelY: yFor(level.price) }))
    .filter((item) => item.actualY >= top - 2 && item.actualY <= top + plotHeight + 2)
    .sort((a, b) => a.actualY - b.actualY);
  positionedLevels.forEach((item, index) => {
    item.labelY = Math.max(item.actualY, index === 0 ? labelMinY : positionedLevels[index - 1].labelY + labelGap);
  });
  if (positionedLevels.length) {
    positionedLevels[positionedLevels.length - 1].labelY = Math.min(positionedLevels[positionedLevels.length - 1].labelY, labelMaxY);
    for (let index = positionedLevels.length - 2; index >= 0; index -= 1) {
      positionedLevels[index].labelY = Math.min(positionedLevels[index].labelY, positionedLevels[index + 1].labelY - labelGap);
    }
    positionedLevels.forEach((item) => { item.labelY = Math.max(labelMinY, Math.min(labelMaxY, item.labelY)); });
  }
  const levelLabelY = new Map(positionedLevels.map((item) => [item.index, item.labelY]));

  const levelStyle: Record<ChartLevel['tone'], { stroke: string; dash: string }> = {
    support: { stroke: '#059669', dash: '8 5' },
    resistance: { stroke: '#dc2626', dash: '8 5' },
    entry: { stroke: '#2563eb', dash: '4 4' },
    target: { stroke: '#7c3aed', dash: '10 5' },
    stop: { stroke: '#d97706', dash: '3 5' },
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[14px] font-bold text-slate-700">نمودار کندلی + سطوح تکنیکال</div>
        <div className="flex flex-wrap gap-2 text-[12px] font-bold">
          <span className="rounded-full bg-emerald-50 px-2 py-1 text-emerald-700">حمایت</span>
          <span className="rounded-full bg-rose-50 px-2 py-1 text-rose-700">مقاومت</span>
          <span className="rounded-full bg-blue-50 px-2 py-1 text-blue-700">ورود</span>
          <span className="rounded-full bg-violet-50 px-2 py-1 text-violet-700">هدف خروج</span>
          <span className="rounded-full bg-amber-50 px-2 py-1 text-amber-700">حد ضرر</span>
        </div>
      </div>
      <div className="w-full overflow-x-auto rounded-lg" style={{ WebkitOverflowScrolling: "touch" }}>
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto min-w-[1120px] w-full" role="img" aria-label="نمودار کندلی با خطوط حمایت، مقاومت، نقاط ورود، اهداف خروج و حد ضرر">
          <rect x="0" y="0" width={width} height={height} rx="12" fill={isDark ? '#0f172a' : '#ffffff'} />
          {Array.from({ length: gridCount + 1 }, (_, i) => {
            const y = top + (i / gridCount) * plotHeight;
            const price = maxPrice - (i / gridCount) * priceRange;
            return (
              <g key={`grid-${i}`}>
                <line x1={left} x2={left + plotWidth} y1={y} y2={y} stroke={isDark ? '#334155' : '#e2e8f0'} strokeWidth="1" />
                <text x={left - 8} y={y + 4} textAnchor="end" fontSize="13" fontWeight="600" fill={isDark ? '#e2e8f0' : '#334155'}>{formatNumber(Math.round(price))}</text>
              </g>
            );
          })}
          {candles.map((candle, index) => {
            const x = xFor(index);
            const open = Number(candle.open);
            const high = Number(candle.high);
            const low = Number(candle.low);
            const close = Number(candle.close);
            const bullish = close >= open;
            const bodyTop = yFor(Math.max(open, close));
            const bodyBottom = yFor(Math.min(open, close));
            const bodyHeight = Math.max(1.5, bodyBottom - bodyTop);
            const stroke = bullish ? '#059669' : '#dc2626';
            const fill = bullish ? '#10b981' : '#ef4444';
            return (
              <g key={`candle-${index}-${candle.date}`}>
                <line x1={x} x2={x} y1={yFor(high)} y2={yFor(low)} stroke={stroke} strokeWidth="1.5" />
                <rect x={x - candleWidth / 2} y={bodyTop} width={candleWidth} height={bodyHeight} rx="1" fill={fill} stroke={stroke} strokeWidth="1" />
              </g>
            );
          })}
          {levels.map((level, index) => {
            const y = yFor(level.price);
            const labelY = levelLabelY.get(index);
            if (y < top - 2 || y > top + plotHeight + 2 || labelY === undefined) return null;
            const style = levelStyle[level.tone];
            const labelX = left + plotWidth + 12;
            const labelWidth = right - 28;
            return (
              <g key={`level-${level.tone}-${level.price}-${index}`}>
                <line x1={left} x2={left + plotWidth + 8} y1={y} y2={y} stroke={style.stroke} strokeWidth={level.tone === 'entry' ? 2.4 : 2} strokeDasharray={style.dash} opacity="0.95" />
                {Math.abs(labelY - y) > 3 && <line x1={labelX} x2={labelX} y1={y} y2={labelY} stroke={style.stroke} strokeWidth="1.5" opacity="0.9" />}
                <rect x={labelX} y={labelY - labelHalfHeight} width={labelWidth} height={labelHalfHeight * 2} rx="8" fill={isDark ? '#020617' : '#ffffff'} stroke={style.stroke} strokeWidth="2" />
                <text x={labelX + labelWidth / 2} y={labelY - 5} textAnchor="middle" dominantBaseline="middle" fontSize="18" fontWeight="800" fill={isDark ? '#f8fafc' : '#0f172a'}>{faNumber(Math.round(level.price).toLocaleString('en-US'))}</text>
                <text x={labelX + labelWidth / 2} y={labelY + 16} textAnchor="middle" dominantBaseline="middle" direction="rtl" unicodeBidi="plaintext" fontSize="17" fontWeight="800" fill={style.stroke}>{level.label}</text>
              </g>
            );
          })}
          {candles.map((candle, index) => {
            const step = candles.length <= 12 ? 1 : Math.ceil(candles.length / 12);
            if (index % step !== 0 && index !== candles.length - 1) return null;
            return (
              <text key={`date-${index}-${candle.date}`} x={xFor(index)} y={height - 12} textAnchor="middle" fontSize="12" fontWeight="600" fill={isDark ? '#e2e8f0' : '#334155'}>
                {formatPortfolioDate(candle.date)}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}


export default function StockAnalysis() {
  const reportRef = useRef<HTMLDivElement | null>(null);

  const [analysisUsage, setAnalysisUsage] = useState<AnalysisUsage | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('analysis');
  const [selectedSymbol, setSelectedSymbol] = useState('');
  const [analysisResult, setAnalysisResult] = useState<string | null>(null);
  const [analysisData, setAnalysisData] = useState<UnifiedAnalysisResult | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);

  // The analysis endpoint does not expose server-side progress events, so this
  // is a conservative visual estimate that advances while the request runs and
  // stays below completion until the request actually finishes.
  useEffect(() => {
    if (!isAnalyzing) {
      setAnalysisProgress(0);
      return;
    }

    setAnalysisProgress(4);
    const progressTimer = window.setInterval(() => {
      setAnalysisProgress((current) => Math.min(94, current + (current < 55 ? 2 : current < 80 ? 0.8 : 0.25)));
    }, 500);

    return () => window.clearInterval(progressTimer);
  }, [isAnalyzing]);
  const [analysisHistory, setAnalysisHistory] = useState<AnalysisHistoryItem[]>([]);
  const [analysisHistoryStats, setAnalysisHistoryStats] = useState<AnalysisHistoryStats | null>(null);
  const [showHistoryLimitWarning, setShowHistoryLimitWarning] = useState(false);
  const [marketSummary, setMarketSummary] = useState<MarketSummary | null>(null);
  const [marketSummaryHistory, setMarketSummaryHistory] = useState<MarketSummary[]>([]);
  const [selectedMarketSummaryId, setSelectedMarketSummaryId] = useState<number | null>(null);
  const [isLoadingMarketSummary, setIsLoadingMarketSummary] = useState(false);
  const [isLoadingMarketSummaryHistory, setIsLoadingMarketSummaryHistory] = useState(false);
  const [hasUnreadMarketSummary, setHasUnreadMarketSummary] = useState(false);
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(null);
  const [selectedAnalysisDetail, setSelectedAnalysisDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

useEffect(() => {
  let cancelled = false;

  const loadHistory = async () => {
    try {
      const [items, stats] = await Promise.all([getAnalysisHistory('', 10, 0), getAnalysisHistoryStats('')]);

      if (cancelled) return;

      setAnalysisHistoryStats(stats);

      setAnalysisHistory(
        items
          .filter((item) => item.id)
          .map((item) => ({
            id: String(item.id),
            symbol: item.symbol || item.stock || '',
            result:
              item.parsedResult ??
              item.result ??
              null,
            createdAt:
              item.createdAt ??
              item.created_at ??
              new Date(item.timestamp).toISOString(),
            dataStatus:
        item.dataStatus ??
        (item.parsedResult ?? item.result ? 'CACHED' : 'UNAVAILABLE'),
            source: item.source,
            fetchedAt: item.fetchedAt,
            stale: item.stale === true,
          }))
      );
    } catch (error) {
      console.error(
        '[StockAnalysis] failed to load history:',
        error
      );
    }
  };

  loadHistory();

  return () => {
    cancelled = true;
  };
}, []);

   // تابع فراخوانی جزئیات از سرور
  const fetchAnalysisDetail = async (id: string) => {
  if (!id) return;

  setLoadingDetail(true);
  setDetailError(null);
  setSelectedAnalysisId(id);

  try {
    const item = await getAnalysisHistoryItem('', id);

    const fullResult =
      item.parsedResult ??
      item.result ??
      (
        typeof item.resultJson === 'string'
          ? parseJsonSafely(item.resultJson)
          : item.resultJson
      );

    if (!fullResult || typeof fullResult !== 'object') {
      throw new Error(
        'نسخه کامل تحلیل در تاریخچه موجود نیست.'
      );
    }

    const normalized =
      normalizeAnalysisShape(fullResult);

    if (!normalized) {
      throw new Error(
        'ساختار تحلیل ذخیره‌شده قابل پردازش نیست.'
      );
    }

    setSelectedSymbol(
      item.symbol ||
      item.stock ||
      (normalized as any).symbol ||
      ''
    );

    setAnalysisData(normalized);

    setAnalysisResult(
      typeof fullResult === 'string'
        ? fullResult
        : JSON.stringify(fullResult, null, 2)
    );

    setSelectedAnalysisDetail({
      ...item,
      parsedResult: fullResult,
    });

    setAnalysisError(null);

    // بعد از کلیک، مستقیماً صفحه کامل تحلیل نمایش داده شود
    setActiveTab('analysis');

    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  } catch (error) {
    console.error(
      '[StockAnalysis] failed to open history detail:',
      error
    );

    const message =
      error instanceof Error
        ? error.message
        : 'دریافت تحلیل کامل ناموفق بود.';

    setDetailError(message);
    toast.error(message);
  } finally {
    setLoadingDetail(false);
  }
};

  const analyzeStock = async (symbol: string) => {
    const trimmedSymbol = symbol.trim();

    if (!trimmedSymbol) {
      throw new Error('نماد سهم الزامی است.');
    }

    const response = await api.post('/analyze/stock', { symbol: trimmedSymbol }, { timeout: 60000 });
    return normalizeAnalysisResponse(response.data);
  };


const toMarketSummaryView = (item: any): MarketSummary | null => {
  if (!item || typeof item !== 'object') return null;

  const content =
    typeof item.content === 'string' && item.content.trim()
      ? item.content.trim()
      : typeof item.summary === 'string' && item.summary.trim()
        ? item.summary.trim()
        : '';

  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt
      ? item.createdAt
      : typeof item.updatedAt === 'string' && item.updatedAt
        ? item.updatedAt
        : '';

  const id = Number(item.id);
  if (!Number.isFinite(id) || !createdAt) return null;

  return {
    id,
    date: typeof item.date === 'string' ? item.date : createdAt,
    content: content || 'محتوای خلاصه بازار در دسترس نیست.',
    createdAt,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : null,
  };
};

const MarketSummaryContent = ({ content }: { content: string }) => {
  const normalized = String(content ?? '')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();

  const paragraphs = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!paragraphs.length) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-right text-[15px] font-medium leading-8 text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
        محتوای خلاصه بازار در دسترس نیست.
      </div>
    );
  }

  const getSectionParts = (line: string) => {
    const match = line.match(/^([۰-۹\d]+[)\.]\s*)(.*)$/);
    if (!match) return { heading: '', body: line };
    const colonIndex = match[2].indexOf(':');
    if (colonIndex < 0) return { heading: match[1].trim(), body: match[2] };
    return {
      heading: `${match[1].trim()} ${match[2].slice(0, colonIndex).trim()}`,
      body: match[2].slice(colonIndex + 1).trim(),
    };
  };

  const renderSectionText = (line: string, className: string) => {
    const { heading, body } = getSectionParts(line);
    return (
      <div className={className}>
        {heading ? <span className="font-extrabold">{heading}: </span> : null}
        <span className="font-medium">{body}</span>
      </div>
    );
  };

  const renderMetricLine = (line: string) => {
    const parts = line.split('؛').map((part) => part.trim()).filter(Boolean);
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {parts.map((part, index) => (
          <div
            key={`metric-${index}`}
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-right text-[15px] font-semibold leading-8 text-slate-800 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {part}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="stock-analysis-market-summary-content space-y-4 text-right text-[15px] leading-8 text-slate-800 dark:text-slate-100">
      {paragraphs.map((line, index) => {
        const isTitle = index === 0 && line.includes('تحلیل تکنیکال');
        const isMetrics = line.includes('SMA5:') || line.includes('SMA10:') || line.includes('EMA5:');
        const isRange = line.includes('محدوده ۲۰ جلسه') || line.includes('محدوده 20 جلسه');
        const isOutlook =
          line.includes('برآیند ابزارهای تکنیکال') ||
          line.includes('سناریوی پایه');
        const isSignals = line.startsWith('سیگنال‌های اصلی:');
        const isDataCount = line.startsWith('تعداد جلسات تاریخی واقعی');
        const isRisk = line.startsWith('ریسک و نوسان:');

        if (isTitle) {
          return (
            <div key={`summary-${index}`} className="rounded-xl border border-blue-200 bg-gradient-to-l from-blue-50 to-slate-50 p-5 dark:border-blue-800 dark:from-blue-950/50 dark:to-slate-900">
              <h3 className="text-[17px] font-extrabold leading-8 text-blue-950 dark:text-blue-100">
                {line}
              </h3>
            </div>
          );
        }

        if (isMetrics) {
          return (
            <section key={`summary-${index}`} className="space-y-2">
              <h4 className="text-[15px] font-extrabold text-slate-800 dark:text-slate-100">شاخص‌های تکنیکال</h4>
              {renderMetricLine(line)}
            </section>
          );
        }

        if (isRange) {
          return (
            <div key={`summary-${index}`} className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-[15px] leading-8 text-slate-800 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100">
              {renderSectionText(line, '')}
            </div>
          );
        }

        if (isOutlook) {
          return (
            <div key={`summary-${index}`} className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-[15px] leading-8 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
              {renderSectionText(line, '')}
            </div>
          );
        }

        if (isSignals) {
          const signalText = line.replace(/^سیگنال‌های اصلی:\s*/, '');
          const signals = signalText.split('؛').map((part) => part.trim()).filter(Boolean);
          return (
            <section key={`summary-${index}`} className="space-y-2">
              <h4 className="text-[15px] font-extrabold text-slate-800 dark:text-slate-100">سیگنال‌های اصلی</h4>
              <div className="flex flex-wrap gap-2">
                {signals.map((signal, signalIndex) => (
                  <span
                    key={`signal-${signalIndex}`}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[14px] font-bold leading-7 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
                  >
                    {signal}
                  </span>
                ))}
              </div>
            </section>
          );
        }

        if (isDataCount || isRisk) {
          return (
            <div key={`summary-${index}`} className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-[15px] leading-8 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              {renderSectionText(line, '')}
            </div>
          );
        }

        return (
          <p key={`summary-${index}`} className="text-[15px] leading-8 text-slate-800 dark:text-slate-100">
            {renderSectionText(line, '')}
          </p>
        );
      })}
    </div>
  );
};

const fetchMarketSummaryHistory = async () => {
  const response = await getSummaryHistory(1, 5);
  const items = (response?.data ?? [])
    .map(toMarketSummaryView)
    .filter((item): item is MarketSummary => item !== null)
    .sort((a, b) => {
      const at = new Date(a.createdAt).getTime();
      const bt = new Date(b.createdAt).getTime();
      return bt - at;
    })
    .slice(0, 5);

  return items;
};

const fetchMarketSummary = async () => {
  try {
    const response = await getLatestSummary();
    return toMarketSummaryView(response);
  } catch (error) {
    console.error('[MarketSummary] Error fetching market summary:', error);
    return null;
  }
};


  const renderAnalysisHistory = () => {
  if (false) {
    return (
      <div className="flex justify-center items-center py-8">
        <div className="text-center">در حال بارگذاری...</div>
      </div>
    );
  }

  if (analysisHistory.length === 0) {
    return (
      <div className="text-center py-8 text-gray-400">
        تاریخچه تحلیلی یافت نشد.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {analysisHistory.map((item) => (
  <div
    key={item.id}
    onClick={() => openHistoryItem(item.id)}
    role="button"
    tabIndex={0}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openHistoryItem(item.id);
      }
    }}
    className="bg-gray-800 p-4 rounded-lg border border-gray-700 relative group cursor-pointer hover:border-blue-500 hover:bg-gray-750 transition-all duration-200"
  >
    <div className="flex justify-between items-start mb-2">
      <div>
        <span className="text-lg font-bold text-white ml-2">
          {item.symbol}
        </span>
      </div>
    </div>
  </div>
))}
    </div>
  );
};


  const handleExportPdf = async () => {
  if (isExportingPdf) return;
  const reportEl = reportRef.current;

  if (!analysisData || !reportEl) {
    toast.error('محتوای گزارش برای خروجی PDF آماده نیست.');
    return;
  }

  const rect = reportEl.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    toast.error('گزارش هنوز کامل رندر نشده است.');
    return;
  }

  setIsExportingPdf(true);
  const toastId = toast.loading('در حال آماده سازی فایل PDF...');

  try {
    const symbol =
      String(analysisData.symbol ?? selectedSymbol ?? 'UNKNOWN').trim() || 'UNKNOWN';

    const formattedAnalysisDate = analysisData.analysisDate
      ? (() => {
          const date = new Date(analysisData.analysisDate);
          return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('fa-IR');
        })()
      : '';

    await exportElementToPdf({
      element: reportEl,
      fileName: `stock-analysis-${symbol}.pdf`,
      title: `گزارش تحلیل نماد ${symbol}`,
      subtitle: formattedAnalysisDate ? `تاریخ تحلیل: ${formattedAnalysisDate}` : undefined,
      logoSrc: '/roniya-growth-logo-v2.webp',
      paginationMode: 'stock-analysis',
    });

    toast.success('فایل PDF با موفقیت دانلود شد.', { id: toastId });
  } catch (error) {
    console.error('PDF export failed:', error);
    toast.error(
      error instanceof Error ? error.message : 'دریافت خروجی PDF ناموفق بود.',
      { id: toastId }
    );
  } finally {
    setIsExportingPdf(false);
  }
};
  const startAnalysis = async () => {
    if (isAnalyzing) return;

    const trimmedSymbol = selectedSymbol.trim();

    if (!trimmedSymbol) {
      setAnalysisError('نماد سهم را وارد کنید.');
      return;
    }

    setIsAnalyzing(true);
    setAnalysisError(null);
    setShowHistoryLimitWarning(false);

    try {
      const response = await analyzeStock(trimmedSymbol);

      const rawAnalysisData = response.data;
      if (!rawAnalysisData || !hasSufficientMarketData(rawAnalysisData)) {
        throw new Error('خطای تحلیل داده بازار برای این نماد کافی و قابل اتکا نیست؛ تحلیل متوقف شد');
      }

      // API responses can contain legacy nested objects in renderable text fields
      // (notably summary/explanations). Always pass the same normalized shape to
      // React state and history so no arbitrary object can reach JSX.
      const analysisData = normalizeAnalysisShape(rawAnalysisData);
      if (!analysisData) {
        throw new Error('ساختار پاسخ تحلیل قابل پردازش نیست.');
      }

      setAnalysisResult(response.rawText);
      setAnalysisData(analysisData);

      try {
        await analysisHistoryService.addAnalysisToHistory('', {
          symbol: trimmedSymbol,
          recommendation: analysisData.recommendation,
          riskLevel: analysisData.riskLevel,
          summary: analysisData.summary,
          result: analysisData,
        });
      } catch (historySaveError) {
        console.error('[StockAnalysis] failed to save analysis history:', historySaveError);
      }

try {
  const latestHistory = await getAnalysisHistory('', 10, 0);

  setAnalysisHistory(
    latestHistory
      .filter((item) => item.id)
      .map((item) => ({
        id: String(item.id),
        symbol: item.symbol || item.stock || '',
        result:
          item.parsedResult ??
          item.result ??
          null,
        createdAt:
          item.createdAt ??
          item.created_at ??
          new Date(item.timestamp).toISOString(),
        dataStatus:
          item.dataStatus ??
          (item.parsedResult ?? item.result ? 'CACHED' : 'UNAVAILABLE'),
      }))
  );
} catch (historyError) {
  console.error(
    '[StockAnalysis] failed to refresh history:',
    historyError
  );
}

    } catch (e: any) {
      setAnalysisResult(null);
      setAnalysisData(null);
      setAnalysisError(e?.response?.data?.message || e?.message || 'خطا در تحلیل');
    } finally {
      setIsAnalyzing(false);
    }
  };

const clearCurrentAnalysis = () => {
  setAnalysisResult(null);
  setAnalysisData(null);
  setAnalysisError(null);
};

  useEffect(() => {
    if (activeTab !== 'marketSummary') return;

    let isMounted = true;

    const loadMarketSummary = async () => {
      setIsLoadingMarketSummaryHistory(true);

      try {
        const [latest, history] = await Promise.all([
          fetchMarketSummary(),
          fetchMarketSummaryHistory(),
        ]);

        if (!isMounted) return;

        setMarketSummaryHistory(history);

        // ????? ???? ????? ????? ???? ???? ?? ????? ?????.
        // ??????? ??? ?? ?????? ???? ????? ????? ???? ?????.
        if (latest?.content?.trim()) {
          setMarketSummary(latest);
          setSelectedMarketSummaryId(null);
        } else if (selectedMarketSummaryId !== null) {
          const selected = history.find(
            (item) => item.id === selectedMarketSummaryId
          );

          if (selected) {
            setMarketSummary(selected);
          } else {
            setSelectedMarketSummaryId(null);
            setMarketSummary(null);
          }
        } else {
          setMarketSummary(null);
        }

        setHasUnreadMarketSummary(false);
      } catch (error) {
        console.error(
          '[MarketSummary] failed to load latest/history:',
          error
        );
      } finally {
        if (isMounted) {
          setIsLoadingMarketSummaryHistory(false);
        }
      }
    };

    void loadMarketSummary();

    return () => {
      isMounted = false;
    };
  }, [activeTab]);



  const removeHistoryItem = async (id: string) => {
  if (!window.confirm('این تحلیل حذف شود؟')) {
    return;
  }

  try {
    await deleteAnalysisFromHistory('', id);

    setAnalysisHistory((prev) =>
      prev.filter((item) => item.id !== id)
    );

    toast.success('تحلیل از تاریخچه حذف شد.');
  } catch (error) {
    console.error(
      '[StockAnalysis] failed to delete history item:',
      error
    );

    toast.error(
      error instanceof Error
        ? error.message
        : 'حذف تحلیل ناموفق بود.'
    );
  }
};

  const openHistoryItem = async (id: string) => {
  try {
    const item = await getAnalysisHistoryItem('', id);

    const fullResult =
      item.parsedResult ??
      item.result;

    if (!fullResult) {
      throw new Error(
        'نسخه کامل تحلیل در تاریخچه موجود نیست.'
      );
    }

    const normalized = normalizeAnalysisShape(fullResult);

    setSelectedSymbol(
      item.symbol || normalized?.symbol || ''
    );

    setAnalysisData(normalized);
    setAnalysisResult(
      JSON.stringify(fullResult, null, 2)
    );

    setAnalysisError(null);
    setActiveTab('analysis');
  } catch (error) {
    console.error(
      '[StockAnalysis] failed to open history item:',
      error
    );

    toast.error(
      error instanceof Error
        ? error.message
        : 'دریافت تحلیل کامل ناموفق بود.'
    );
  }
};

  const analysisMeta = useMemo(() => {
    if (!analysisData) return null;

    return {
      recommendation: translateValue(
        typeof analysisData.recommendation === 'string' ? analysisData.recommendation : undefined,
        recommendationMap
      ),
      riskLevel: translateValue(
        typeof analysisData.riskLevel === 'string' ? analysisData.riskLevel : undefined,
        riskMap
      ),
      entryRiskLevel: translateValue(
        typeof analysisData.entryRiskLevel === 'string' ? analysisData.entryRiskLevel : undefined,
        riskMap
      ),
      shortTermTrend: translateValue(
        typeof analysisData.shortTermTrend === 'string' ? analysisData.shortTermTrend : undefined,
        trendMap
      ),
      mediumTermTrend: translateValue(
        typeof analysisData.mediumTermTrend === 'string' ? analysisData.mediumTermTrend : undefined,
        trendMap
      ),
      sentiment: translateValue(
        typeof analysisData.sentiment === 'string' ? analysisData.sentiment : undefined,
        sentimentMap
      ),
      confidence: analysisData.confidence ?? 0,
      // The canonical CODAL Fundamental object is the single source of truth.
      // Never let a legacy scalar 0 mask a calculated nested score.
      fundamentalScore:
        analysisData.fundamentalAnalysis &&
        typeof analysisData.fundamentalAnalysis === 'object' &&
        analysisData.fundamentalAnalysis.scoreStatus === 'calculated' &&
        toNum(analysisData.fundamentalAnalysis.score) !== undefined
          ? toNum(analysisData.fundamentalAnalysis.score) ?? null
          : analysisData.fundamentalScore ??
            analysisData.scores?.fundamentalScore ??
            null,
      technicalScore:
        analysisData.technicalScore ??
        analysisData.scores?.technicalScore ??
        null,
    };
  }, [analysisData]);

  const entryPoints = analysisData?.signals?.entryPoints ?? [];
  const entryScenarios = Array.isArray((analysisData?.signals as any)?.entryScenarios)
    ? (analysisData?.signals as any).entryScenarios as Array<Record<string, any>>
    : [];
  const currentPriceStopLoss = toNum((analysisData?.signals as any)?.currentPriceStopLoss);
  const currentPriceRiskReward = toNum((analysisData?.signals as any)?.currentPriceRiskReward);
  const exitPoints = analysisData?.signals?.exitPoints ?? [];
  const targets = analysisData?.signals?.targets ?? analysisData?.targets ?? {};
  const stopLoss = analysisData?.signals?.stopLoss ?? analysisData?.stopLoss;
  const stopLossBasis = 'حد ضرر از سطوح تکنیکال موجود در تحلیل نمودار و نوسان‌سنجی محاسبه شده است.';
  const technicalLevels = analysisData?.signals?.technicalLevels;

  const recommendationTone = getRecommendationTone(
    typeof analysisData?.recommendation === 'string' ? analysisData.recommendation : undefined
  );

  const riskToneClass = getRiskTone(
    typeof analysisData?.riskLevel === 'string' ? analysisData.riskLevel : undefined
  );

  const resolvedMarketMetrics = useMemo<AnalysisMarketMetrics | null | undefined>(() => {
    return analysisData?.marketData?.marketMetrics ?? analysisData?.marketMetrics;
  }, [analysisData]);

  const dailyCandles = analysisData?.marketData?.dailyCandles ?? [];
  const adjustedDailyCandles = analysisData?.marketData?.adjustedDailyCandles ?? [];
  const hasAnyAdjustedDailyRawSource =
  analysisData?.marketData?.hasAnyAdjustedDailyRawSource ?? false;
  const dailyCandleToShow = analysisData?.marketData?.dailyCandle ?? dailyCandles[dailyCandles.length - 1] ?? null;
  const adjustedCandleToShow =
    analysisData?.marketData?.adjustedDailyCandle ??
    adjustedDailyCandles[adjustedDailyCandles.length - 1] ??
    null;

  const hasAdjustedDailyDisplayData = adjustedDailyCandles.length > 0 || !!adjustedCandleToShow;
  const showAdjustedDailyCandle = hasAdjustedDailyDisplayData;
  const theme = typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light';

  const chartData = useMemo<OHLCPoint[]>(() => {
    // Candle fields may arrive either as a single OHLCPoint or as arrays
    // (including nested arrays) from legacy API payloads. Flatten and retain
    // only valid candle objects before passing data to CandleChart.
    const flattenCandles = (value: unknown): OHLCPoint[] => {
      if (!Array.isArray(value)) {
        return value && typeof value === 'object' ? [value as OHLCPoint] : [];
      }
      return value.flatMap((item) => flattenCandles(item));
    };

    // Use unadjusted daily candles for the technical chart so the latest
    // candle matches the actual traded/current market price. Adjusted candles
    // can legitimately differ after corporate actions.
    const preferred =
      dailyCandles.length > 0
        ? dailyCandles
        : dailyCandleToShow
        ? [dailyCandleToShow]
        : adjustedDailyCandles.length > 0
        ? adjustedDailyCandles
        : adjustedCandleToShow
        ? [adjustedCandleToShow]
        : [];

    return flattenCandles(preferred).filter((item) =>
      item && typeof item === 'object' &&
      typeof item.date === 'string' &&
      Number.isFinite(item.open) &&
      Number.isFinite(item.high) &&
      Number.isFinite(item.low) &&
      Number.isFinite(item.close)
    );
  }, [
    hasAdjustedDailyDisplayData,
    adjustedDailyCandles,
    adjustedCandleToShow,
    dailyCandles,
    dailyCandleToShow,
  ]);

  const marketDataResolved = useMemo(() => {
    const md = (analysisData?.marketData ?? {}) as any;
    const mm = (resolvedMarketMetrics ?? {}) as any;
    const raw = (analysisData?.rawData ?? analysisData) as any;
    const rawMarketData = {
      ...(raw?.marketData?.market ?? {}),
      ...(raw?.market ?? {}),
      ...(raw?.marketData ?? {}),
    };
    const rawPayload = raw?.analysisPayload ?? {};

    // Canonical TSETMC/BRS mapping
    // closing price = pClosing / pc
    // last traded price = pDrCotVal / pl

    const closingPrice = pickFirstNumber(
      md?.closingPrice,
      (md as any)?.price?.closing,
      (md as any)?.pClosing,
      (md as any)?.pc,
      (md as any)?.close,

      rawMarketData?.closingPrice,
      rawMarketData?.price?.closing,
      rawMarketData?.pClosing,
      rawMarketData?.pc,
      rawMarketData?.close,

      rawPayload?.closingPrice,
      rawPayload?.price?.closing,
      rawPayload?.pClosing,
      rawPayload?.pc,
      rawPayload?.close,

      raw?.price?.closing,
      raw?.pClosing,
      raw?.pc,
      raw?.close
    );

    const lastTradedPrice = pickFirstNumber(
      md?.lastTradedPrice,
      (md as any)?.price?.last,
      (md as any)?.pDrCotVal,
      (md as any)?.pl,
      (md as any)?.last,

      rawMarketData?.lastTradedPrice,
      rawMarketData?.price?.last,
      rawMarketData?.pDrCotVal,
      rawMarketData?.pl,
      rawMarketData?.last,

      rawPayload?.lastTradedPrice,
      rawPayload?.price?.last,
      rawPayload?.pDrCotVal,
      rawPayload?.pl,
      rawPayload?.last,

      raw?.price?.last,
      raw?.pDrCotVal,
      raw?.pl,
      raw?.last
    );

    const closingPriceChange = pickFirstNumber(
      md?.closingChange,
      md?.price?.closingChange,
      md?.pcc,
      mm?.closingChange,
      rawMarketData?.closingChange,
      rawMarketData?.price?.closingChange,
      rawMarketData?.pcc,
      rawPayload?.closingChange,
      rawPayload?.price?.closingChange,
      rawPayload?.pcc,
      raw?.closingChange,
      raw?.pcc
    );

    const lastPriceChange = pickFirstNumber(
      md?.lastChange,
      md?.price?.lastChange,
      md?.plc,
      mm?.lastChange,
      rawMarketData?.lastChange,
      rawMarketData?.price?.lastChange,
      rawMarketData?.plc,
      rawPayload?.lastChange,
      rawPayload?.price?.lastChange,
      rawPayload?.plc,
      raw?.lastChange,
      raw?.plc
    );

    const closingPriceChangePercent = pickFirstNumber(
      md?.closingPriceChangePercent,
      (md as any)?.price?.closingChangePercent,
      (md as any)?.closeChangePercent,
      (md as any)?.pcp,

      mm?.closingPriceChangePercent,

      rawMarketData?.closingPriceChangePercent,
      rawMarketData?.price?.closingChangePercent,
      rawMarketData?.closeChangePercent,
      rawMarketData?.pcp,

      rawPayload?.closingPriceChangePercent,
      rawPayload?.price?.closingChangePercent,
      rawPayload?.closeChangePercent,
      rawPayload?.pcp,

      raw?.price?.closingChangePercent,
      raw?.closingPriceChangePercent,
      raw?.closeChangePercent,
      raw?.pcp
    );

    const lastPriceChangePercent = pickFirstNumber(
      md?.lastPriceChangePercent,
      (md as any)?.lastChangePercent,
      (md as any)?.priceChangePercent,
      (md as any)?.changePercent,
      (md as any)?.plp,
      (md as any)?.chp,
      mm?.lastPriceChangePercent,
      mm?.priceChangePercent,
      rawMarketData?.lastPriceChangePercent,
      rawMarketData?.priceChangePercent,
      rawMarketData?.lastChangePercent,
      rawMarketData?.plp,
      rawMarketData?.chp,
      rawPayload?.lastPriceChangePercent,
      rawPayload?.priceChangePercent,
      rawPayload?.lastChangePercent,
      rawPayload?.plp,
      rawPayload?.chp,
      raw?.lastPriceChangePercent,
      raw?.priceChangePercent
    );

    const pe = pickFirstNumber(md?.pe, mm?.pe, rawMarketData?.pe, rawPayload?.pe, raw?.pe);

    const eps = pickFirstNumber(md?.eps, mm?.eps, rawMarketData?.eps, rawPayload?.eps, raw?.eps);

    const marketCap = pickFirstNumber(
      md?.marketCap,
      (md as any)?.qTotCap,
      (md as any)?.tval,
      mm?.marketCap,
      rawMarketData?.marketCap,
      rawMarketData?.qTotCap,
      rawPayload?.marketCap,
      raw?.qTotCap
    );

    const tradedVolume = pickFirstNumber(
      md?.tradedVolume,
      (md as any)?.volume,
      (md as any)?.qTotTran,
      rawMarketData?.tradedVolume,
      rawMarketData?.qTotTran,
      rawPayload?.volume,
      raw?.qTotTran
    );

    const tradedValue = pickFirstNumber(
      md?.tradedValue,
      (md as any)?.tradeValue,
      (md as any)?.value,
      (md as any)?.qTotTran5J,
      mm?.tradedValue,
      rawMarketData?.tradedValue,
      rawMarketData?.tradeValue,
      rawMarketData?.value,
      rawPayload?.tradedValue,
      rawPayload?.value,
      raw?.tradedValue
    );

    const high = pickFirstNumber(
      (md as any)?.high,
      (md as any)?.highPrice,
      mm?.highPrice,
      rawMarketData?.high,
      rawMarketData?.highPrice,
      rawPayload?.high,
      raw?.high
    );

    const low = pickFirstNumber(
      (md as any)?.low,
      (md as any)?.lowPrice,
      mm?.lowPrice,
      rawMarketData?.low,
      rawMarketData?.lowPrice,
      rawPayload?.low,
      raw?.low
    );

    const averagePrice = pickFirstNumber(
      (md as any)?.averagePrice,
      mm?.averagePrice,
      rawMarketData?.averagePrice,
      rawPayload?.averagePrice,
      raw?.averagePrice
    );

    if (typeof console !== 'undefined') {
      console.groupCollapsed('[StockAnalysis] market metrics debug');
      console.log('analysisData', analysisData);
      console.log('marketData', md);
      console.log('resolvedMarketMetrics', mm);
      console.log('rawData', raw);
      console.log('rawData.marketData', rawMarketData);
      console.log('rawData.analysisPayload', rawPayload);
      console.log('marketDataResolved.base', {
        closingPrice,
        lastTradedPrice,
        closingPriceChangePercent,
        lastPriceChangePercent,
        pe,
        eps,
        marketCap,
        tradedVolume,
        tradedValue,
        high,
        low,
        averagePrice,
      });
      console.groupEnd();
    }

    const moneyFlowNet = pickFirstNumber(
      (md?.moneyFlow as any)?.net,
      md?.moneyFlow as any
    );

    const candleForDaily = md?.dailyCandle ?? md?.dailyCandles?.[md.dailyCandles.length - 1] ?? null;

    const dailyHigh = pickFirstNumber(
      md?.dailySummary?.high,
      mm?.highPrice,
      candleForDaily?.high,
      high
    );

    const dailyLow = pickFirstNumber(
      md?.dailySummary?.low,
      mm?.lowPrice,
      candleForDaily?.low,
      low
    );

    const averageDirect = pickFirstNumber(md?.dailySummary?.average, mm?.averagePrice, averagePrice);

    const averageFromCandle =
      candleForDaily &&
      [candleForDaily.open, candleForDaily.high, candleForDaily.low, candleForDaily.close].every((x) => toNum(x) !== undefined)
        ? (Number(candleForDaily.open) +
            Number(candleForDaily.high) +
            Number(candleForDaily.low) +
            Number(candleForDaily.close)) / 4
        : null;

    const dailyAverage = averageDirect ?? averageFromCandle;


    const realFlow = md?.moneyFlow?.real ?? md?.moneyFlow?.individual ?? {};
    const legalFlow = md?.moneyFlow?.legal ?? md?.moneyFlow?.institutional ?? {};

    const realMoneyNet = pickFirstNumber(
      md?.realMoneyFlow?.net,
      md?.realMoneyFlow,
      mm?.realMoneyFlow,
      realFlow?.net,
      realFlow?.netValue,
      md?.realMoneyFlowNet
    );

    const legalMoneyNet = pickFirstNumber(
      md?.legalMoneyFlow?.net,
      md?.legalMoneyFlow,
      mm?.legalMoneyFlow,
      legalFlow?.net,
      legalFlow?.netValue,
      md?.legalMoneyFlowNet,
      md?.instMoneyFlow
    );

    const deriveBreakdown = (
      flow: any,
      aliases: Record<string, unknown>,
      net: number | null
    ) => {
      const source = flow && typeof flow === 'object' ? flow : {};

      const buyVolume = pickFirstNumber(
        source.buyVolume,
        source.buyVol,
        source.inflowVolume,
        aliases.buyVolume,
        aliases.buyQty,
        aliases.inVolume
      );

      const sellVolume = pickFirstNumber(
        source.sellVolume,
        source.sellVol,
        source.outflowVolume,
        aliases.sellVolume,
        aliases.sellQty,
        aliases.outVolume
      );

      const buyValue = pickFirstNumber(
        source.buyValue,
        source.inflow,
        source.buy,
        aliases.buyValue,
        aliases.inflow
      );

      const sellValue = pickFirstNumber(
        source.sellValue,
        source.outflow,
        source.sell,
        aliases.sellValue,
        aliases.outflow
      );

      const referencePrice = lastTradedPrice ?? closingPrice ?? averagePrice;

      const inflow = buyValue ?? (
        buyVolume !== null && referencePrice !== null
          ? buyVolume * referencePrice
          : null
      );

      const outflow = sellValue ?? (
        sellVolume !== null && referencePrice !== null
          ? sellVolume * referencePrice
          : null
      );

      const resolvedNet = net ?? (
        inflow !== null && outflow !== null
          ? inflow - outflow
          : null
      );

      if (inflow === null && outflow === null && resolvedNet === null) {
        return null;
      }

      return { inflow, outflow, net: resolvedNet };
    };

    const realBreakdown = mm?.realMoneyFlowBreakdown ??
      deriveBreakdown(realFlow, {
        buyVolume: md?.realBuyVolume,
        sellVolume: md?.realSellVolume,
        buyValue: md?.realBuyValue,
        sellValue: md?.realSellValue,
      }, realMoneyNet);

    const legalBreakdown = mm?.legalMoneyFlowBreakdown ??
      deriveBreakdown(legalFlow, {
        buyVolume: md?.instBuyVolume ?? md?.legalBuyVolume,
        sellVolume: md?.instSellVolume ?? md?.legalSellVolume,
        buyValue: md?.instBuyValue ?? md?.legalBuyValue,
        sellValue: md?.instSellValue ?? md?.legalSellValue,
      }, legalMoneyNet);

    const resolvedLastPriceChange = lastPriceChange ?? (
      lastTradedPrice !== null && lastPriceChangePercent !== null && 1 + lastPriceChangePercent / 100 > 0
        ? Number((lastTradedPrice - lastTradedPrice / (1 + lastPriceChangePercent / 100)).toFixed(2))
        : null
    );
    const resolvedClosingPriceChange = closingPriceChange ?? (
      closingPrice !== null && closingPriceChangePercent !== null && 1 + closingPriceChangePercent / 100 > 0
        ? Number((closingPrice - closingPrice / (1 + closingPriceChangePercent / 100)).toFixed(2))
        : null
    );

    return {
      closingPrice,
      lastTradedPrice,
      closingPriceChange: resolvedClosingPriceChange,
      lastPriceChange: resolvedLastPriceChange,
      priceChangePercent: lastPriceChangePercent,
      closingPriceChangePercent,
      lastPriceChangePercent,
      pe,
      eps,
      marketCap,
      tradedVolume,
      tradedValue,
      high,
      low,
      averagePrice,
      moneyFlowNet,
      dailyHigh,
      dailyLow,
      dailyAverage,
      realMoneyNet,
      legalMoneyNet,
      realBreakdown,
      legalBreakdown,
    };
  }, [analysisData, resolvedMarketMetrics]);

  return (
    <div className="page-shell stock-analysis-page space-y-5">
     <div className="flex flex-wrap gap-2">
  <button
    type="button"
    onClick={() => setActiveTab('analysis')}
    className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-[13px] font-bold transition-colors ${
      activeTab === 'analysis'
        ? 'border-blue-500 bg-blue-50 text-blue-800'
        : 'border-slate-300 text-slate-700 hover:bg-slate-50'
    }`}
  >
    <ChartBarIcon className="h-4 w-4" />
    تحلیل
  </button>

  <button
    type="button"
    onClick={() => setActiveTab('symbolSearch')}
    className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-[13px] font-bold transition-colors ${
      activeTab === 'symbolSearch'
        ? 'border-blue-500 bg-blue-50 text-blue-800'
        : 'border-slate-300 text-slate-700 hover:bg-slate-50'
    }`}
  >
    <MarketIcon size={16} />
    جستجوی نماد
  </button>

  <button
    type="button"
    onClick={() => setActiveTab('marketSummary')}
    className={`relative flex items-center gap-2 rounded-lg border px-4 py-2 text-[13px] font-bold transition-colors ${
      activeTab === 'marketSummary'
        ? 'border-blue-500 bg-blue-50 text-blue-800'
        : 'border-slate-300 text-slate-700 hover:bg-slate-50'
    } ${hasUnreadMarketSummary ? 'animate-pulse' : ''}`}
  >
    <MarketIcon size={16} />
    خلاصه بازار

    {hasUnreadMarketSummary ? (
      <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-emerald-500" />
    ) : null}
  </button>

  <button
    type="button"
    onClick={() => setActiveTab('history')}
    className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-[13px] font-bold transition-colors ${
      activeTab === 'history'
        ? 'border-blue-500 bg-blue-50 text-blue-800'
        : 'border-slate-300 text-slate-700 hover:bg-slate-50'
    }`}
  >
    <ClockIcon className="h-4 w-4" />
    تاریخچه

    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
        analysisHistory.length >= 10
          ? 'bg-rose-100 text-rose-700'
          : 'bg-emerald-100 text-emerald-700'
      }`}
    >
      {faNumber(Math.min(analysisHistory.length, 10))} / {faNumber(10)}
    </span>
  </button>
</div>

      {activeTab === 'symbolSearch' && <SymbolSearchSnapshot />}

      {activeTab === 'marketSummary' && (
  <div
    dir="rtl"
    className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900"
  >
    {isLoadingMarketSummaryHistory ? (
      <div className="py-6 text-center text-[13px] font-medium text-slate-500">
        در حال دریافت ۵ خلاصه بازار آخر...
      </div>
    ) : marketSummaryHistory.length === 0 ? (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-right text-[13px] font-medium leading-7 text-amber-700">
        هنوز خلاصه بازار ثبت‌شده‌ای وجود ندارد.
      </div>
    ) : (
      <>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {marketSummaryHistory.map((item) => {
              const isSelected = item.id === selectedMarketSummaryId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setSelectedMarketSummaryId(item.id); setMarketSummary(item); }}
                  className={`rounded-xl border p-3 text-right transition-colors ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-100'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="text-[12px] font-extrabold">
                    {new Date(item.date).toLocaleDateString('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran' })}
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    {new Date(item.createdAt).toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {isLoadingMarketSummary ? (
          <div className="py-4 text-center text-[13px] font-medium text-slate-500">
            در حال دریافت خلاصه انتخاب‌شده...
          </div>
        ) : marketSummary ? (
          <>
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950/40">
              <div className="text-[11px] font-bold text-blue-700 dark:text-blue-300">تاریخ بازار</div>
              <div className="mt-1 text-[15px] font-extrabold text-blue-950 dark:text-blue-100">
                {new Date(marketSummary.date).toLocaleDateString('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', dateStyle: 'full' })}
              </div>
              <div className="mt-2 text-[11px] font-medium text-blue-700/80 dark:text-blue-300">
                ثبت در پایگاه داده: {new Date(marketSummary.createdAt).toLocaleString('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', dateStyle: 'short', timeStyle: 'medium' })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5 dark:border-slate-700 dark:bg-slate-800">
              <MarketSummaryContent content={marketSummary.content} />
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-right text-[13px] font-medium leading-7 text-amber-700">
            خلاصه انتخاب‌شده برای نمایش دریافت نشد.
          </div>
        )}
      </>
    )}
  </div>
)}

      {activeTab === 'analysis' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void startAnalysis();
                }
              }}
              placeholder="نماد سهم"
              aria-label="نماد سهم برای تحلیل"
              className="w-44 rounded-lg border border-slate-300 px-3 py-2 text-[14px] font-semibold text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />

            <button
              onClick={startAnalysis}
              disabled={isAnalyzing}
              className="rounded-lg bg-blue-600 px-5 py-2 text-[13px] font-bold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isAnalyzing ? 'در حال تحلیل...' : 'شروع تحلیل'}
            </button>

            {analysisData ? (
  <button
    type="button"
    onClick={handleExportPdf}
    disabled={isExportingPdf}
    aria-busy={isExportingPdf}
    className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-[13px] font-bold text-indigo-700 transition-colors hover:bg-indigo-100"
  >
    {isExportingPdf ? (
      <>
        <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-300 border-t-indigo-700" />
        در حال تهیه خروجی PDF…
      </>
    ) : 'خروجی PDF'}
  </button>
) : null}


            {analysisResult ? (
              <button
                onClick={clearCurrentAnalysis}
                className="flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-2 text-[13px] font-bold text-rose-700 transition-colors hover:bg-rose-50"
              >
                <TrashIcon className="h-4 w-4" />
                حذف تحلیل
              </button>
            ) : null}
          </div>

          {isAnalyzing ? (
            <div
              role="status"
              aria-live="polite"
              className="relative overflow-hidden rounded-2xl border border-blue-200 bg-gradient-to-l from-blue-50 via-white to-cyan-50 px-5 py-6 shadow-sm dark:border-blue-800 dark:from-slate-900 dark:via-slate-900 dark:to-blue-950/50 sm:px-8 sm:py-8"
            >
              <div className="absolute inset-x-0 top-0 h-1 overflow-hidden bg-blue-100 dark:bg-slate-800">
                <div className="h-full w-1/3 animate-[analysis-progress_1.6s_ease-in-out_infinite] rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-indigo-500" />
              </div>
              <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:justify-center sm:gap-5 sm:text-right">
                <div
                  className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full"
                  role="progressbar"
                  aria-label="پیشرفت تخمینی تحلیل"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(analysisProgress)}
                >
                  <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                    <circle cx="32" cy="32" r="27" stroke="currentColor" strokeWidth="4" className="text-blue-100 dark:text-slate-700" />
                    <circle
                      cx="32"
                      cy="32"
                      r="27"
                      stroke="currentColor"
                      strokeWidth="4"
                      strokeLinecap="round"
                      className="text-blue-600 transition-[stroke-dashoffset] duration-500 ease-out dark:text-cyan-300"
                      strokeDasharray={2 * Math.PI * 27}
                      strokeDashoffset={(2 * Math.PI * 27) * (1 - analysisProgress / 100)}
                    />
                  </svg>
                  <span className="text-xs font-extrabold tabular-nums text-blue-700 dark:text-cyan-200">{Math.round(analysisProgress)}٪</span>
                </div>
                <div>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white">در حال تحلیل هوشمند نماد {selectedSymbol.trim() || 'انتخاب‌شده'}</div>
                  <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">در حال بررسی داده‌های بازار و آماده‌سازی نتیجه تحلیل هستیم.</p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-blue-700 dark:text-blue-300 sm:justify-start">
                    <span className="rounded-full bg-blue-100 px-3 py-1 dark:bg-blue-900/60">دریافت داده‌ها</span>
                    <span className="text-blue-300 dark:text-blue-700">•</span>
                    <span className="rounded-full bg-cyan-100 px-3 py-1 text-cyan-800 dark:bg-cyan-950/70 dark:text-cyan-200">محاسبه شاخص‌ها</span>
                    <span className="text-blue-300 dark:text-blue-700">•</span>
                    <span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200">آماده‌سازی گزارش</span>
                  </div>
                </div>
              </div>
              <style>{`@keyframes analysis-progress { 0% { transform: translateX(300%); } 100% { transform: translateX(-300%); } }`}</style>
            </div>
          ) : null}

          {analysisError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700">
              {analysisError}
            </div>
          ) : null}

          {showHistoryLimitWarning ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-700">
              تاریخچه پر است (۳ تحلیل)
            </div>
          ) : null}

          <div ref={reportRef} className="stock-analysis-report">
            {analysisData && analysisMeta ? (
              <div className="stock-analysis-result space-y-5">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <MetricCard label="نماد" value={analysisData.symbol ?? selectedSymbol} tone="slate" />

                  <div className={`rounded-xl border p-3 ${recommendationTone.bg} ${recommendationTone.border}`}>
                    <div className="text-[11px] font-semibold leading-5 text-slate-500">پیشنهاد</div>
                    <div className={`mt-1 text-[17px] font-extrabold leading-7 ${recommendationTone.text}`}>
                      {analysisMeta.recommendation}
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <div className="text-[11px] font-semibold leading-5 text-slate-500">ریسک کلی سهم</div>
                    <div className={`mt-1 text-[17px] font-extrabold leading-7 ${riskToneClass}`}>
                      {faNumber(analysisMeta.riskLevel)}
                    </div>
                  </div>

                  <MetricCard
                    label="اطمینان مدل"
                    value={`${faNumber(analysisMeta.confidence)}%`}
                    tone="blue"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                    <SectionHeader
                      title="ریسک کلی سهم"
                      subtitle="ارزیابی وضعیت خود سهم بر پایه تکنیکال، بنیادی، روند و کیفیت داده"
                      tone="slate"
                    />
                    <div className={`mb-2 text-[18px] font-extrabold ${riskToneClass}`}>{faNumber(analysisMeta.riskLevel)}</div>
                    {analysisData.riskReasons?.length ? (
                      <div className="space-y-2">
                        {analysisData.riskReasons.map((reason, index) => (
                          <div key={`overall-risk-${index}`} className="rounded-lg border border-amber-100 bg-white p-3">
                            <div className="text-[13px] font-bold text-slate-800">{faNumber(renderableText(reason?.title, 'عامل ارزیابی'))}</div>
                            <div className="mt-1 text-[12px] leading-6 text-slate-600">{faNumber(renderableText(reason?.description))}</div>
                            {reason?.value !== null && reason?.value !== undefined ? (
                              <div className="mt-1 text-[11px] font-semibold text-slate-500">مقدار: {faNumber(renderableText(reason.value))}</div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[12px] leading-6 text-slate-500">جزئیات ریسک در پاسخ این تحلیل موجود نیست.</div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4">
                    <SectionHeader
                      title="ریسک ورود در قیمت فعلی"
                      subtitle="میزان مناسب‌بودن خرید در نرخ جاری، مستقل از وضعیت کلی سهم"
                      tone="rose"
                    />
                    <div className={`mb-2 text-[18px] font-extrabold ${getRiskTone(typeof analysisData.entryRiskLevel === 'string' ? analysisData.entryRiskLevel : undefined)}`}>
                      {faNumber(analysisMeta.entryRiskLevel || 'نامشخص')}
                    </div>
                    {analysisData.entryRiskReasons?.length ? (
                      <div className="space-y-2">
                        {analysisData.entryRiskReasons.map((reason, index) => (
                          <div key={`entry-risk-${index}`} className="rounded-lg border border-rose-100 bg-white p-3">
                            <div className="text-[13px] font-bold text-slate-800">{faNumber(renderableText(reason?.title, 'عامل ارزیابی'))}</div>
                            <div className="mt-1 text-[12px] leading-6 text-slate-600">{faNumber(renderableText(reason?.description))}</div>
                            {reason?.value !== null && reason?.value !== undefined ? (
                              <div className="mt-1 text-[11px] font-semibold text-slate-500">مقدار: {faNumber(renderableText(reason.value))}</div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[12px] leading-6 text-slate-500">جزئیات ریسک ورود در پاسخ این تحلیل موجود نیست.</div>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-violet-200 bg-violet-50 p-4">
                  <SectionHeader
                    title="امتیاز نهایی ترکیبی"
                    subtitle={analysisData.decisionBasis || "جمع‌بندی نتیجه تحلیل تکنیکال و بنیادی"}
                    tone="blue"
                  />
                  <div className="text-[30px] font-black leading-none text-violet-800">
                    {analysisData.compositeScore == null || !Number.isFinite(Number(analysisData.compositeScore)) ? '—' : faNumber(Math.round(Number(analysisData.compositeScore)))}
                    <span className="mr-2 text-[15px] font-bold text-violet-700">از ۱۰۰</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                    <SectionHeader
                      title="امتیاز بنیادی"
                      subtitle="قدرت فاندامنتال و کیفیت متغیرهای بنیادی"
                      tone="emerald"
                    />
                    <div className="text-[30px] font-black leading-none text-emerald-800">
                      {faNumber(analysisMeta.fundamentalScore)}
                      <span className="mr-2 text-[15px] font-bold text-emerald-700">از ۱۰۰</span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4">
                    <SectionHeader
                      title="امتیاز تکنیکال"
                      subtitle="کیفیت روند، سطوح و قدرت سیگنال‌های نموداری"
                      tone="indigo"
                    />
                    <div className="text-[30px] font-black leading-none text-indigo-800">
                      {faNumber(analysisMeta.technicalScore)}
                      <span className="mr-2 text-[15px] font-bold text-indigo-700">از ۱۰۰</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4">
                  <SectionHeader
                    title="جمع‌بندی تحلیل"
                    subtitle="برداشت سریع از وضعیت نماد و تصمیم پیشنهادی"
                    tone="blue"
                  />
                  <div className="whitespace-pre-wrap text-[14px] font-medium leading-8 text-slate-900">
                    {historySummaryText(analysisData.summary) || historySummaryText(analysisResult) || '—'}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 p-4">
                  <SectionHeader
                    title="مشخصات معاملاتی سهم"
                    subtitle="قیمت پایانی و لحظه‌ای همراه با درصد تغییر، P/E، EPS، ارزش بازار و حجم معاملات"
                  />
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="text-[11px] font-semibold leading-5 text-slate-500">قیمت پایانی</div>
                      <div className="mt-1 text-[17px] font-extrabold leading-7 text-slate-900">
                        {formatNumber(marketDataResolved.closingPrice)}
                      </div>
                      <div className={`mt-1 text-[12px] font-bold ${getPercentToneClass(marketDataResolved.closingPriceChange)}`}>
                        مقدار تغییر: {formatNumber(marketDataResolved.closingPriceChange)}
                      </div>
                      <div className={`mt-1 text-[12px] font-bold ${getPercentToneClass(marketDataResolved.closingPriceChangePercent)}`}>
                        {formatPercent(marketDataResolved.closingPriceChangePercent)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                      <div className="text-[11px] font-semibold leading-5 text-slate-500">قیمت لحظه‌ای</div>
                      <div className="mt-1 text-[17px] font-extrabold leading-7 text-blue-900">
                        {formatNumber(marketDataResolved.lastTradedPrice)}
                      </div>
                      <div className={`mt-1 text-[12px] font-bold ${getPercentToneClass(marketDataResolved.lastPriceChange)}`}>
                        مقدار تغییر: {formatNumber(marketDataResolved.lastPriceChange)}
                      </div>
                      <div className={`mt-1 text-[12px] font-bold ${getPercentToneClass(marketDataResolved.lastPriceChangePercent)}`}>
                        {formatPercent(marketDataResolved.lastPriceChangePercent)}
                      </div>
                    </div>
                    <MetricCard label="P/E" value={formatDecimal(marketDataResolved.pe, 2)} tone="indigo" />
                    <MetricCard label="EPS" value={formatNumber(marketDataResolved.eps)} tone="emerald" />
                    <MetricCard label="ارزش بازار" value={formatNumber(marketDataResolved.marketCap)} tone="violet" />
                    <MetricCard label="حجم معامله" value={formatNumber(marketDataResolved.tradedVolume)} tone="rose" />
                    <MetricCard label="ارزش معاملات" value={formatNumber(marketDataResolved.tradedValue)} tone="blue" />
                    <MetricCard label="جریان نقدینگی خالص" value={formatNumber(marketDataResolved.moneyFlowNet)} tone="emerald" />
                    <MetricCard label="جریان نقدینگی حقیقی (خالص)" value={formatNumber(marketDataResolved.realMoneyNet)} tone="emerald" />
                    <MetricCard label="جریان نقدینگی حقوقی (خالص)" value={formatNumber(marketDataResolved.legalMoneyNet)} tone="indigo" />
                  </div>
                </div>

                                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
                      <SectionHeader title="جزئیات جریان نقدینگی حقیقی" tone="emerald" />
                      <div className="divide-y divide-emerald-100">
                        <DetailRow label="ورود" value={formatNumber(marketDataResolved.realBreakdown?.inflow)} />
                        <DetailRow label="خروج" value={formatNumber(marketDataResolved.realBreakdown?.outflow)} />
                        <DetailRow label="خالص" value={formatNumber(marketDataResolved.realBreakdown?.net)} />
                      </div>
                    </div>

                    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4">
                      <SectionHeader title="جزئیات جریان نقدینگی حقوقی" tone="indigo" />
                      <div className="divide-y divide-indigo-100">
                        <DetailRow label="ورود" value={formatNumber(marketDataResolved.legalBreakdown?.inflow)} />
                        <DetailRow label="خروج" value={formatNumber(marketDataResolved.legalBreakdown?.outflow)} />
                        <DetailRow label="خالص" value={formatNumber(marketDataResolved.legalBreakdown?.net)} />
                      </div>
                    </div>
                  </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <SectionHeader title="کندل روزانه تعدیل شده" subtitle="روز جاری یا آخرین روز معاملاتی" />
                    {analysisData.marketData.adjustedHistoryQuality ? (
                      <div className={`mb-3 rounded-lg border p-3 text-[11px] leading-6 ${analysisData.marketData.adjustedHistoryQuality.status === 'aligned' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : analysisData.marketData.adjustedHistoryQuality.status === 'stale' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
                        <div className="font-bold">
                          {analysisData.marketData.adjustedHistoryQuality.status === 'aligned'
                            ? 'تاریخ آخرین کندل‌های خام و تعدیل‌شده هم‌تراز است.'
                            : analysisData.marketData.adjustedHistoryQuality.status === 'stale'
                              ? 'هشدار: آخرین کندل تاریخچه تعدیل‌شده از تاریخچه تکنیکال عقب‌تر است.'
                              : analysisData.marketData.adjustedHistoryQuality.status === 'ahead'
                                ? 'تاریخ آخرین کندل تعدیل‌شده از تاریخچه تکنیکال جلوتر است؛ منبع داده باید بررسی شود.'
                                : 'هم‌ترازی تاریخچه تعدیل‌شده قابل تأیید نیست.'}
                        </div>
                        <div>آخرین کندل تکنیکال: {formatTehranPersianDateTime(analysisData.marketData.adjustedHistoryQuality.rawLatestDate)} | آخرین کندل تعدیل‌شده: {formatTehranPersianDateTime(analysisData.marketData.adjustedHistoryQuality.adjustedLatestDate)}</div>
                      </div>
                    ) : null}

{!hasAdjustedDailyDisplayData && !hasAnyAdjustedDailyRawSource && (
  <div className="flex h-[200px] items-center justify-center">
    <div className="text-[13px] font-medium text-slate-500">
      داده‌ای برای کندل روزانه تعدیل‌شده موجود نیست.
    </div>
  </div>
)}

{!hasAdjustedDailyDisplayData && hasAnyAdjustedDailyRawSource && (
  <div className="flex h-[200px] items-center justify-center">
    <div className="text-[13px] font-medium text-amber-600">
      داده تعدیل‌شده از API دریافت شده اما در مرحله نرمال‌سازی قابل استفاده نشده است. جزئیات را در Console بررسی کنید.
    </div>
  </div>
)}

  {!showAdjustedDailyCandle && !hasAnyAdjustedDailyRawSource && dailyCandles.length === 0 && (
  <div className="flex h-[200px] items-center justify-center">
    <div className="text-[13px] font-medium text-slate-500">
      داده‌ای برای کندل روزانه موجود نیست.
    </div>
  </div>
)}
                    {chartData.length > 0 && (
                      <>
                        {(() => {
                          if (typeof console !== 'undefined') {
                            console.log('[StockAnalysis] chart render debug', {
                              showAdjustedDailyCandle,
                              chartDataLength: chartData.length,
                              chartDataFirst: chartData[0],
                              dailyCandlesLength: dailyCandles.length,
                              adjustedDailyCandlesLength: adjustedDailyCandles.length,
                            });
                          }
                          return null;
                        })()}

                        <div className="p-2">
                          <CandleChart
                            data={chartData}
                            theme={theme}
                            supportResistance={analysisData?.supportResistance}
                            entryPoints={entryPoints}
                            exitPoints={exitPoints}
                            targets={targets}
                            stopLoss={stopLoss}
                          />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200 p-4">
                    <SectionHeader
                      title="خلاصه روزانه سهم"
                      subtitle="بیشینه، کمینه، میانگین قیمت و ارزش معاملات"
                    />
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                      <MetricCard label="قیمت بیشینه" value={formatNumber(marketDataResolved.dailyHigh)} tone="emerald" />
                      <MetricCard label="قیمت کمینه" value={formatNumber(marketDataResolved.dailyLow)} tone="rose" />
                      <MetricCard label="میانگین قیمت" value={formatNumber(marketDataResolved.dailyAverage)} tone="blue" />
                      <MetricCard label="ارزش معاملات" value={formatNumber(marketDataResolved.tradedValue)} tone="indigo" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <SectionHeader
                      title="روند و احساس بازار"
                      subtitle="جهت حرکت سهم در دو بازه و برداشت کلی از فضای معامله"
                    />
                    <div className="divide-y divide-slate-100">
                      <DetailRow label="روند کوتاه‌مدت" value={analysisMeta.shortTermTrend} />
                      <DetailRow label="روند میان‌مدت" value={analysisMeta.mediumTermTrend} />
                      <DetailRow label="احساس بازار" value={analysisMeta.sentiment} />
                      <DetailRow label="بازه تحلیل" value={historySummaryText(analysisData.signals?.timeframe) || '—'} />
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 p-4">
                    <SectionHeader
                      title="سطوح کلیدی"
                      subtitle="اهداف قیمتی و حد ضرر برای تصمیم‌گیری سریع‌تر"
                    />
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {Object.entries(targets).map(([key, value]) => (
                        <div key={key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
                          <div className="text-[11px] font-semibold leading-5 text-slate-500">{formatTargetLabel(key)}</div>
                          <div className="mt-1 text-[16px] font-extrabold leading-7 text-slate-900">
                            {formatNumber(value)}
                          </div>
                        </div>
                      ))}

                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3">
                        <div className="text-[11px] font-semibold leading-5 text-slate-500">حد ضرر</div>
                        <div className="mt-1 text-[16px] font-extrabold leading-7 text-rose-700">
                          {formatNumber(stopLoss)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4">
                  <SectionHeader
                    title="سناریوهای مستقل ورود"
                    subtitle="هر روش ورود، قیمت، حد ضرر، هدف و نسبت سود به زیان مخصوص خود را دارد."
                    tone="blue"
                  />
                  {analysisData.entryScenarioAssessment?.status === 'confirmed_but_blocked' ? (
                    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[12px] leading-6 text-amber-800">
                      <div>
                        حداقل یک محرک تکنیکال تأیید شده است، اما ورود نهایی هنوز مجاز نیست؛ تأیید سناریو با مجازبودن خرید یکسان نیست.
                      </div>
                      {analysisData.entryScenarioAssessment?.riskBlockingReasons?.length ? (
                        <ul className="mt-2 list-disc space-y-1 pr-5">
                          {analysisData.entryScenarioAssessment.riskBlockingReasons.map((reason, index) => (
                            <li key={`entry-risk-block-${index}`}>{faNumber(reason)}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : analysisData.entryScenarioAssessment?.status === 'awaiting_confirmation' ? (
                    <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12px] leading-6 text-slate-700">
                      هنوز هیچ محرک تکنیکالی برای ورود تأیید نشده است.
                    </div>
                  ) : null}
                  {entryScenarios.length === 0 ? (
                    <div className="text-[13px] text-slate-500">جزئیات سناریوهای ورود در پاسخ این تحلیل موجود نیست.</div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                      {entryScenarios.map((scenario, index) => (
                        <div key={scenario.type || index} className="rounded-xl border border-sky-100 bg-white p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[13px] font-extrabold text-slate-800">{renderableText(scenario.title, 'سناریوی ورود')}</div>
                            <div className="flex flex-wrap gap-1">
                              <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${scenario.trigger === 'confirmed' ? 'bg-sky-100 text-sky-700' : 'bg-amber-100 text-amber-700'}`}>
                                {scenario.trigger === 'confirmed' ? 'محرک تکنیکال تأیید شد' : 'در انتظار تأیید تکنیکال'}
                              </span>
                              <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${scenario.eligible ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                                {scenario.eligible ? 'ورود مجاز' : 'ورود مجاز نیست'}
                              </span>
                            </div>
                          </div>
                          <div className="mt-3 space-y-2 text-[12px]">
                            <DetailRow label="قیمت ورود" value={formatNumber(scenario.entryPrice)} />
                            <DetailRow label="حد ضرر مستقل" value={formatNumber(scenario.stopLoss)} />
                            <DetailRow label="هدف اول" value={formatNumber(scenario.targetPrice)} />
                            <DetailRow label="نسبت سود به زیان" value={scenario.riskReward == null ? '—' : formatDecimal(scenario.riskReward, 2)} />
                          </div>
                          <div className="mt-2 text-[11px] leading-6 text-slate-600">{renderableText(scenario.reason)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 rounded-lg border border-rose-100 bg-white p-3">
                    <div className="text-[12px] font-bold text-rose-700">ارزیابی مستقل خرید در قیمت فعلی</div>
                    <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <DetailRow label="حد ضرر خرید در نرخ جاری" value={formatNumber(currentPriceStopLoss)} />
                      <DetailRow label="هدف خرید در نرخ جاری" value={formatNumber((analysisData?.signals as any)?.currentPriceTarget)} />
                      <DetailRow label="نسبت سود به زیان" value={currentPriceRiskReward == null ? '—' : formatDecimal(currentPriceRiskReward, 2)} />
                      <DetailRow label="فاصله از محدوده ورود" value={formatPercent((analysisData?.signals as any)?.entryDistancePercent)} />
                      <DetailRow label="حد مجاز فاصله ورود" value={formatPercent((analysisData?.signals as any)?.entryDistanceLimit)} />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                    <SectionHeader
                      title="نقاط ورود"
                      subtitle="محدوده‌های ورود پیشنهادی همراه با منطق هر سطح"
                      tone="emerald"
                    />
                    {entryPoints.length === 0 ? (
                      <div className="text-[13px] font-medium text-slate-500">نقطه ورود مشخص نشده است.</div>
                    ) : (
                      <div className="space-y-3">
                        {entryPoints.map((p, i) => (
                          <div key={`entry-${i}`} className="rounded-xl border border-emerald-200 bg-white p-3">
                            <div className="text-[14px] font-extrabold leading-6 text-emerald-700">
                              قیمت: {formatNumber(p?.price)}
                            </div>
                            <div className="mt-1 whitespace-pre-wrap text-[13px] font-medium leading-7 text-slate-700">
                              {renderableText(p?.reason)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4">
                    <SectionHeader
                      title="نقاط خروج"
                      subtitle="سطوح خروج و دلایل مدیریت سود یا کاهش ریسک"
                      tone="rose"
                    />
                    {exitPoints.length === 0 ? (
                      <div className="text-[13px] font-medium text-slate-500">نقطه خروج مشخص نشده است.</div>
                    ) : (
                      <div className="space-y-3">
                        {exitPoints.map((p, i) => (
                          <div key={`exit-${i}`} className="rounded-xl border border-rose-200 bg-white p-3">
                            <div className="text-[14px] font-extrabold leading-6 text-rose-700">
                              قیمت: {formatNumber(p?.price)}
                            </div>
                            <div className="mt-1 whitespace-pre-wrap text-[13px] font-medium leading-7 text-slate-700">
                              {p?.reason || '—'}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <SectionHeader
                      title="توضیحات بنیادی"
                      subtitle="تحلیل مرتبط با کیفیت متغیرهای مالی، ارزش‌گذاری و وضعیت سهم"
                    />
                    <div className="whitespace-pre-wrap text-[14px] font-medium leading-8 text-slate-800">
                      {faNumber(historySummaryText(
                        analysisData.fundamentalAnalysis &&
                        typeof analysisData.fundamentalAnalysis === 'object' &&
                        analysisData.fundamentalAnalysis.scoreStatus === 'calculated'
                          ? analysisData.fundamentalAnalysis.reason ??
                            analysisData.fundamentalAnalysis.explanation ??
                            analysisData.explanations?.fundamental
                          : analysisData.explanations?.fundamental
                      ) || '—')}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 p-4">
              <AnalysisDataQualityCard
                dataQuality={analysisData.dataQuality}
                warnings={analysisData.dataQualityWarnings}
              />
                    <SectionHeader
                      title="توضیحات تکنیکال"
                      subtitle="برداشت تحلیلی از ساختار نمودار، روند، حمایت و مقاومت"
                    />
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 text-[15px] font-medium leading-9 text-slate-800 whitespace-pre-wrap break-words">
                      {historySummaryText(analysisData.technicalExplanation) ||
                        historySummaryText(analysisData.technicalAnalysis) ||
                        historySummaryText(analysisData.explanations?.technical) ||
                        '—'}
                    </div>
                  </div>
                </div>

                {analysisData.explanations?.additional ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <SectionHeader
                      title="نکات تکمیلی"
                      subtitle="موارد مکملی که در تصمیم نهایی باید دیده شوند"
                    />
                    <div className="whitespace-pre-wrap text-[14px] font-medium leading-8 text-slate-800">
                      {historySummaryText(analysisData.explanations.additional)}
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <SectionHeader title="اطلاعات تحلیل" subtitle="زمان تولید تحلیل و مدل مورد استفاده" />
                    <div className="divide-y divide-slate-100">
                      <DetailRow
                        label="تاریخ تحلیل"
                        value={
                          analysisData.analysisDate
                            ? new Date(analysisData.analysisDate).toLocaleString('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran' })
                            : '—'
                        }
                      />
                      <DetailRow label="مدل" value={renderableText(analysisData.model)} />
                    </div>
                  </div>

                </div>
              </div>
            ) : analysisResult ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <SectionHeader title="نتیجه تحلیل" subtitle="خروجی خام یا پاسخ متنی دریافت‌شده از سرویس" />
                <div className="whitespace-pre-wrap text-[14px] font-medium leading-8 text-slate-800">
                  {analysisResult}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
      {activeTab === 'history' && (
        <div
          dir="rtl"
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-semibold text-slate-500">کل تحلیل‌ها</div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">{faNumber(analysisHistoryStats?.total ?? analysisHistory.length)}</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
              <div className="text-[11px] font-semibold text-emerald-700">خرید</div>
              <div className="mt-1 text-lg font-extrabold text-emerald-800">{faNumber(analysisHistoryStats?.buyCount ?? 0)}</div>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
              <div className="text-[11px] font-semibold text-rose-700">فروش</div>
              <div className="mt-1 text-lg font-extrabold text-rose-800">{faNumber(analysisHistoryStats?.sellCount ?? 0)}</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <div className="text-[11px] font-semibold text-amber-700">نگهداری</div>
              <div className="mt-1 text-lg font-extrabold text-amber-800">{faNumber(analysisHistoryStats?.holdCount ?? 0)}</div>
            </div>
          </div>
          {analysisHistoryStats?.total && analysisHistory.length < analysisHistoryStats.total ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-[12px] font-medium leading-6 text-blue-800">
              ۱۰ رکورد اخیر نمایش داده می‌شود؛ تعداد کل ذخیره‌شده: {faNumber(analysisHistoryStats.total)}
            </div>
          ) : null}
          <div className="space-y-3">
          {analysisHistory.length === 0 ? (
            <div className="text-[13px] font-medium text-slate-500">
              تحلیلی ذخیره نشده است
            </div>
          ) : (
            analysisHistory.map((item) => {
              const formatHistoryDateTime = (value: string) => {
                const date = new Date(value);
                if (Number.isNaN(date.getTime())) return '—';
                return date.toLocaleString('fa-IR-u-ca-persian', {
                  timeZone: 'Asia/Tehran',
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }).replace(',', ' -');
              };

              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => fetchAnalysisDetail(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fetchAnalysisDetail(item.id);
                    }
                  }}
                  className="flex cursor-pointer justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-900 transition hover:border-blue-300 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:bg-slate-700/60"
                >
                  <div className="min-w-0">
                    <div className="text-[15px] font-extrabold text-blue-700 dark:text-blue-300">
                      {item.symbol}
                    </div>

                    <div className="mt-1 text-[11px] font-medium text-slate-500">
                      {formatHistoryDateTime(item.createdAt)}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          item.dataStatus === 'LIVE'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : item.dataStatus === 'CACHED'
                              ? 'border-amber-200 bg-amber-50 text-amber-700'
                              : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.dataStatus === 'LIVE'
                          ? 'داده زنده'
                          : item.dataStatus === 'CACHED'
                            ? 'داده ذخیره‌شده'
                            : 'داده در دسترس نیست'}
                      </span>
                      {item.stale ? (
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">قدیمی</span>
                      ) : null}
                    </div>

                    <div className="mt-2 line-clamp-2 text-[13px] font-medium leading-7 text-slate-800 dark:text-slate-100">
                      {historySummaryText(item.result?.summary) || 'تحلیل ذخیره شده'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeHistoryItem(item.id);
                    }}
                    className="shrink-0 rounded p-1 text-rose-600 transition-colors hover:bg-rose-50"
                    aria-label="حذف"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              );
            })
          )}
          </div>
        </div>
      )}
    </div>
  );
}