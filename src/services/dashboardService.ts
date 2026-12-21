import { apiFetch } from './apiConfigService';
import * as watchlistService from './watchlistService';
import * as portfolioService from './portfolioService';
import { getNotifications } from './notificationService';
import type { DashboardData, DashboardIndustry, DashboardMarketIndex, DashboardMover, DashboardAlert, DashboardCodalEvent } from '../types/dashboard';

const asNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/,/g, '').replace(/٬/g, ''));
  return Number.isFinite(n) ? n : null;
};
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const unwrap = (value: unknown): unknown => { const root = record(value); return root.data ?? root.result ?? value; };
const numberFrom = (value: unknown, keys: string[], fallback: number | null = null): number | null => {
  const source = record(value);
  for (const key of keys) { const n = asNumber(source[key]); if (n !== null) return n; }
  return fallback;
};

export async function getDashboardMarket(): Promise<DashboardData['market']> {
  try {
    const response = await apiFetch('/market/index');
    const data = record(unwrap(response));
    const value = numberFrom(data, ['index', 'overallIndex', 'value', 'marketIndex', 'indexValue']);
    const changeValue = numberFrom(data, ['changeValue', 'change', 'overallChangeValue', 'indexChange'], 0) ?? 0;
    const explicitPercent = numberFrom(data, ['changePercent', 'overallChangePercent', 'indexChangePercent', 'percentChange']);
    const changePercent = explicitPercent ?? (value && value - changeValue !== 0 ? (changeValue / (value - changeValue)) * 100 : 0);
    const equalValue = numberFrom(data, ['equalWeightedValue', 'equalWeightValue', 'equalWeightedIndex', 'indexEqualWeight']);
    const equalChange = numberFrom(data, ['equalWeightedChangeValue', 'equalWeightChangeValue', 'equalWeightedChange', 'indexEqualWeightChange'], 0) ?? 0;
    const equalPercent = numberFrom(data, ['equalWeightedChangePercent', 'equalWeightChangePercent', 'equalChangePercent'], 0) ?? 0;
    const isMarketOpen = typeof data.isMarketOpen === 'boolean' ? data.isMarketOpen : (() => { const status = String(data.marketStatus ?? data.state ?? '').trim().toLowerCase(); if (!status) return false; return ['open', 'opened', 'باز', 'باز است', 'بازار باز'].some(token => status.includes(token)); })();
    const indices: DashboardMarketIndex[] = [{ name: 'شاخص کل', value, changeValue, changePercent, isMarketOpen }];
    if (equalValue !== null) indices.push({ name: 'شاخص هم‌وزن', value: equalValue, changeValue: equalChange, changePercent: equalPercent, isMarketOpen });
    return { updatedAt: new Date().toISOString(), indices, totalValue: numberFrom(data, ['totalValue', 'marketValue', 'tradeValue', 'valueTraded']), totalVolume: numberFrom(data, ['totalVolume', 'volume', 'tradeVolume']), totalTrades: numberFrom(data, ['totalTrades', 'trades', 'tradeCount']) };
  } catch (error) {
    console.warn('[Dashboard] market data unavailable:', error);
    return null;
  }
}

const normalizeMovers = (payload: unknown): DashboardMover[] => {
  const value = unwrap(payload);
  const root = record(value);
  const source: unknown[] = Array.isArray(value) ? value : Array.isArray(root.items) ? root.items : [];
  return source.map((item: unknown) => {
    const row = record(item);
    return { symbol: String(row.symbol ?? row.ticker ?? row.code ?? '—'), name: typeof row.name === 'string' ? row.name : undefined, price: numberFrom(row, ['price', 'lastPrice', 'close', 'closingPrice']), changePercent: numberFrom(row, ['changePercent', 'percentChange', 'change'], 0) ?? 0, volume: numberFrom(row, ['volume', 'tradeVolume']) };
  });
};

export async function getDashboardMovers(): Promise<{ gainers: DashboardMover[]; losers: DashboardMover[]; highVolume: DashboardMover[] }> {
  try {
    const response = await apiFetch('/market/movers?compact=1');
    const data = record(unwrap(response));
    const gainers = normalizeMovers(data.gainers ?? data.positive ?? data.topGainers ?? []).slice(0, 10);
    const losers = normalizeMovers(data.losers ?? data.negative ?? data.topLosers ?? []).slice(0, 10);
    const highVolume = normalizeMovers(data.highVolume ?? data.topVolume ?? data.mostTraded ?? []).slice(0, 10);
    return { gainers, losers, highVolume };
  } catch { return { gainers: [], losers: [], highVolume: [] }; }
}

const normalizeIndustries = (payload: unknown): DashboardIndustry[] => {
  const value = unwrap(payload); const root = record(value);
  const source: unknown[] = Array.isArray(value) ? value : Array.isArray(root.items) ? root.items : [];
  return source.slice(0, 12).map((item) => { const row = record(item); return { name: String(row.name ?? row.title ?? row.industryName ?? row.industry ?? row.group ?? '—'), changePercent: numberFrom(row, ['changePercent', 'percentChange', 'change'], 0) ?? 0, value: numberFrom(row, ['value', 'marketValue', 'tradeValue']), symbolCount: numberFrom(row, ['symbolCount', 'count', 'symbolsCount']) }; });
};
export async function getDashboardIndustries(): Promise<DashboardIndustry[]> {
  try { const response = await apiFetch('/market/industries'); return normalizeIndustries(response).sort((a, b) => b.changePercent - a.changePercent); } catch { return []; }
}

const normalizeAlerts = (payload: unknown): DashboardAlert[] => {
  const value = unwrap(payload); const root = record(value);
  const source: unknown[] = Array.isArray(value) ? value : Array.isArray(root.items) ? root.items : [];
  return source.map((item) => { const row = record(item); return { id: String(row.id ?? row._id ?? ''), message: String(row.message ?? row.title ?? row.text ?? ''), createdAt: String(row.createdAt ?? row.timestamp ?? new Date().toISOString()), read: Boolean(row.read) }; }).filter((item) => item.id && item.message).filter((item) => !item.read).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 8);
};
export async function getDashboardAlerts(): Promise<DashboardAlert[]> {
  try { const response = await getNotifications(); return response.success ? normalizeAlerts(response.data) : []; } catch { return []; }
}

const normalizeCodalEvents = (payload: unknown): DashboardCodalEvent[] => {
  const value = unwrap(payload); const root = record(value);
  const source: unknown[] = Array.isArray(value) ? value : Array.isArray(root.items) ? root.items : [];
  return source.slice(0, 8).map((item, index) => { const row = record(item); return { id: String(row.id ?? row.reportId ?? row.newsId ?? index), title: String(row.title ?? row.subject ?? row.description ?? 'اطلاعیه کدال'), symbol: typeof row.symbol === 'string' ? row.symbol : typeof row.ticker === 'string' ? row.ticker : undefined, publishedAt: typeof row.publishedAt === 'string' ? row.publishedAt : typeof row.date === 'string' ? row.date : null, url: typeof row.url === 'string' ? row.url : typeof row.link === 'string' ? row.link : null }; });
};
export async function getDashboardCodalEvents(): Promise<DashboardCodalEvent[]> {
  try { const response = await apiFetch('/codal/recent'); return normalizeCodalEvents(response); } catch { return []; }
}

export async function getDashboardPersonalSummary(unreadAlertCount: number, subscriptionDaysRemaining: number | null, subscriptionExpired: boolean): Promise<DashboardData['personal']> {
  const [watchlistsResult, portfolioResult] = await Promise.allSettled([watchlistService.getWatchlists(), portfolioService.refreshPortfolioQuotes()]);
  const watchlists = watchlistsResult.status === 'fulfilled' ? watchlistsResult.value : [];
  const portfolio = portfolioResult.status === 'fulfilled' ? portfolioResult.value : [];
  const watchlistSymbolCount = watchlists.reduce((sum, item) => sum + item.symbols.length, 0);
  const portfolioSymbols = new Set(portfolio.map(item => String(item.symbol || '').trim().toUpperCase()).filter(Boolean));
  const portfolioInvestedValue = portfolio.reduce((sum, item) => sum + (Number(item.entryPrice) || 0) * (Number(item.quantity) || 0), 0);
  const quotedItems = portfolio.filter(item => Number.isFinite(Number(item.currentPrice)) && Number(item.currentPrice) > 0 && Number(item.quantity) > 0);
  const portfolioCurrentValue = quotedItems.reduce((sum, item) => sum + Number(item.currentPrice) * Number(item.quantity), 0);
  const portfolioPnl = quotedItems.length > 0 ? portfolioCurrentValue - portfolioInvestedValue : null;
  const portfolioPnlPercent = portfolioPnl !== null && portfolioInvestedValue > 0 ? (portfolioPnl / portfolioInvestedValue) * 100 : null;
  return { watchlistCount: watchlists.length, watchlistSymbolCount, portfolioCount: portfolioSymbols.size, portfolioInvestedValue, portfolioCurrentValue: quotedItems.length > 0 ? portfolioCurrentValue : null, portfolioPnl, portfolioPnlPercent, unreadAlertCount: Math.max(0, Number(unreadAlertCount) || 0), subscriptionDaysRemaining, subscriptionExpired };
}


// Refresh only the portfolio card after a new AllSymbols snapshot is published.
// The backend portfolio state is already cached by the initial dashboard load;
// /portfolio/quotes joins that state with the in-memory central snapshot and does
// not need a SQL read or a full dashboard reload.
export async function refreshDashboardPortfolioSummary(): Promise<Pick<DashboardData['personal'], 'portfolioCount' | 'portfolioInvestedValue' | 'portfolioCurrentValue' | 'portfolioPnl' | 'portfolioPnlPercent'>> {
  const portfolio = await portfolioService.refreshPortfolioQuotes();
  const portfolioSymbols = new Set(portfolio.map(item => String(item.symbol || '').trim().toUpperCase()).filter(Boolean));
  const portfolioInvestedValue = portfolio.reduce((sum, item) => sum + (Number(item.entryPrice) || 0) * (Number(item.quantity) || 0), 0);
  const quotedItems = portfolio.filter(item => Number.isFinite(Number(item.currentPrice)) && Number(item.currentPrice) > 0 && Number(item.quantity) > 0);
  const portfolioCurrentValue = quotedItems.reduce((sum, item) => sum + Number(item.currentPrice) * Number(item.quantity), 0);
  const portfolioPnl = quotedItems.length > 0 ? portfolioCurrentValue - portfolioInvestedValue : null;
  const portfolioPnlPercent = portfolioPnl !== null && portfolioInvestedValue > 0 ? (portfolioPnl / portfolioInvestedValue) * 100 : null;
  return {
    portfolioCount: portfolioSymbols.size,
    portfolioInvestedValue,
    portfolioCurrentValue: quotedItems.length > 0 ? portfolioCurrentValue : null,
    portfolioPnl,
    portfolioPnlPercent,
  };
}

const DASHBOARD_REQUEST_TIMEOUT_MS = 2500;
const DASHBOARD_MOVERS_TIMEOUT_MS = 2500;
const DASHBOARD_INDUSTRIES_TIMEOUT_MS = 2500;
const DASHBOARD_CODAL_TIMEOUT_MS = 2500;

async function withDashboardTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs = DASHBOARD_REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function getDashboardData(unreadAlertCount = 0, subscriptionDaysRemaining: number | null = null, subscriptionExpired = false): Promise<DashboardData> {
  const results = await Promise.allSettled([
    withDashboardTimeout(getDashboardMarket(), null, DASHBOARD_REQUEST_TIMEOUT_MS),
    withDashboardTimeout(getDashboardMovers(), { gainers: [], losers: [], highVolume: [] }, DASHBOARD_MOVERS_TIMEOUT_MS),
    withDashboardTimeout(getDashboardIndustries(), [], DASHBOARD_INDUSTRIES_TIMEOUT_MS),
    withDashboardTimeout(getDashboardAlerts(), []),
    withDashboardTimeout(getDashboardCodalEvents(), [], DASHBOARD_CODAL_TIMEOUT_MS),
    withDashboardTimeout(getDashboardPersonalSummary(unreadAlertCount, subscriptionDaysRemaining, subscriptionExpired), {
      watchlistCount: 0, watchlistSymbolCount: 0, portfolioCount: 0, portfolioInvestedValue: 0,
      portfolioCurrentValue: null, portfolioPnl: null, portfolioPnlPercent: null,
      unreadAlertCount: Math.max(0, Number(unreadAlertCount) || 0), subscriptionDaysRemaining, subscriptionExpired,
    }),
  ]);
  const [marketResult, moversResult, industriesResult, alertsResult, codalResult, personalResult] = results;
  const movers = moversResult.status === 'fulfilled' ? moversResult.value : { gainers: [], losers: [], highVolume: [] };
  const personal = personalResult.status === 'fulfilled' ? personalResult.value : {
    watchlistCount: 0, watchlistSymbolCount: 0, portfolioCount: 0, portfolioInvestedValue: 0,
    portfolioCurrentValue: null, portfolioPnl: null, portfolioPnlPercent: null,
    unreadAlertCount: Math.max(0, Number(unreadAlertCount) || 0), subscriptionDaysRemaining, subscriptionExpired,
  };
  return {
    market: marketResult.status === 'fulfilled' ? marketResult.value : null,
    ...movers,
    industries: industriesResult.status === 'fulfilled' ? industriesResult.value : [],
    alerts: alertsResult.status === 'fulfilled' ? alertsResult.value : [],
    codalEvents: codalResult.status === 'fulfilled' ? codalResult.value : [],
    personal,
    fetchedAt: new Date().toISOString(),
  };
}
