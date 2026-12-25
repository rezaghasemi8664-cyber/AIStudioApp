import api from '../api/apiClient';
import type { PortfolioItem } from '../types';

export interface PortfolioApiItem extends PortfolioItem { name?: string; currentPrice?: number | null; lastKnownPrice?: number | null; lastTradeDate?: string | null; priceSource?: 'SNAPSHOT' | 'HISTORY' | null; priceDate?: string | null; valuationStatus?: 'LIVE' | 'HALTED' | 'NO_RECENT_TRADES' | 'UNAVAILABLE'; changePercent?: number | null; dataStatus?: 'LIVE' | 'CACHED' | 'UNAVAILABLE'; source?: string | null; fetchedAt?: string | null; stale?: boolean; }
export interface PortfolioLot extends PortfolioApiItem { availableQuantity: number; }
export interface SoldTradeAllocation { lotId: string; quantity: number; buyPrice: number; buyDate: string; costBasis: number; holdingDays: number | null; }
export interface SoldTrade { id: string; symbol: string; name?: string; soldQuantity: number; sellPrice: number; sellDate: string; allocationMethod: 'MANUAL'; allocations: SoldTradeAllocation[]; proceeds: number; costBasis: number; realizedPnl: number; realizedPnlPercent: number; createdAt: string; }
export interface SoldTradesResult { trades: SoldTrade[]; realizedPnl: number; proceeds: number; costBasis: number; }

type ApiPortfolioItem = { id: string | number; symbol?: string; stockSymbol?: string; ticker?: string; name?: string; quantity: number; buyPrice: number; entryDate: string; currentPrice?: number | null; lastKnownPrice?: number | null; lastTradeDate?: string | null; priceSource?: 'SNAPSHOT' | 'HISTORY' | null; priceDate?: string | null; valuationStatus?: 'LIVE' | 'HALTED' | 'NO_RECENT_TRADES' | 'UNAVAILABLE'; changePercent?: number | null; dataStatus?: 'LIVE' | 'CACHED' | 'UNAVAILABLE'; source?: string | null; fetchedAt?: string | null; stale?: boolean; };
function resolveSymbol(item: { symbol?: string; stockSymbol?: string; ticker?: string }): string { return String(item.symbol ?? item.stockSymbol ?? item.ticker ?? '').trim().toUpperCase(); }
function normalize(item: ApiPortfolioItem): PortfolioApiItem { const symbol = resolveSymbol(item); return { id: String(item.id), symbol, name: item.name || symbol, quantity: Number(item.quantity), entryPrice: Number(item.buyPrice), entryDate: item.entryDate, currentPrice: item.currentPrice == null ? null : Number(item.currentPrice), lastKnownPrice: item.lastKnownPrice == null ? null : Number(item.lastKnownPrice), lastTradeDate: item.lastTradeDate ?? null, priceSource: item.priceSource ?? null, priceDate: item.priceDate ?? null, valuationStatus: item.valuationStatus, changePercent: item.changePercent == null ? null : Number(item.changePercent), dataStatus: item.dataStatus, source: item.source, fetchedAt: item.fetchedAt, stale: item.stale === true }; }
function unwrap<T>(response: any): T { return (response?.data?.data ?? response?.data ?? response) as T; }

export interface AggregatedPortfolioItem extends PortfolioApiItem {
  totalCost: number;
  averageEntryPrice: number;
  firstEntryDate: string;
}

export function aggregatePortfolioItems(items: PortfolioApiItem[]): AggregatedPortfolioItem[] {
  const grouped = new Map<string, AggregatedPortfolioItem>();

  items.forEach(item => {
    const symbol = resolveSymbol(item);
    if (!symbol) return;

    const quantity = Number(item.quantity);
    const entryPrice = Number(item.entryPrice);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) return;

    const cost = entryPrice * quantity;
    const existing = grouped.get(symbol);

    if (existing) {
      existing.quantity += quantity;
      existing.totalCost += cost;
      existing.averageEntryPrice = existing.totalCost / existing.quantity;
      if (item.entryDate && (!existing.firstEntryDate || item.entryDate < existing.firstEntryDate)) {
        existing.firstEntryDate = item.entryDate;
        existing.entryDate = item.entryDate;
      }
      if (existing.currentPrice == null && item.currentPrice != null) existing.currentPrice = item.currentPrice;
      if (existing.lastKnownPrice == null && item.lastKnownPrice != null) existing.lastKnownPrice = item.lastKnownPrice;
      if (!existing.lastTradeDate && item.lastTradeDate) existing.lastTradeDate = item.lastTradeDate;
      if (existing.valuationStatus !== 'LIVE' && item.valuationStatus) existing.valuationStatus = item.valuationStatus;
      if (existing.changePercent == null && item.changePercent != null) existing.changePercent = item.changePercent;
      if (!existing.name && item.name) existing.name = item.name;
      if (!existing.priceSource && item.priceSource) existing.priceSource = item.priceSource;
      if (!existing.priceDate && item.priceDate) existing.priceDate = item.priceDate;
    } else {
      grouped.set(symbol, {
        ...item,
        symbol,
        quantity,
        entryPrice,
        totalCost: cost,
        averageEntryPrice: entryPrice,
        firstEntryDate: item.entryDate || '',
      });
    }
  });

  return Array.from(grouped.values());
}

export async function getPortfolio(): Promise<PortfolioApiItem[]> {
  const response = await api.get('/portfolio');
  const data = unwrap<{ items?: ApiPortfolioItem[] }>(response);
  return Array.isArray(data?.items) ? data.items.map(normalize).filter(item => Boolean(item.symbol)) : [];
}

export async function refreshPortfolioQuotes(): Promise<PortfolioApiItem[]> {
  const response = await api.get('/portfolio/quotes', { timeout: 12000 });
  const data = unwrap<{ items?: ApiPortfolioItem[] }>(response);
  return Array.isArray(data?.items) ? data.items.map(normalize).filter(item => Boolean(item.symbol)) : [];
}

export async function addPortfolioItem(item: Omit<PortfolioApiItem, 'id'>): Promise<PortfolioApiItem> {
  const symbol = resolveSymbol(item);
  if (!symbol) throw new Error('نماد سهم برای ذخیره مشخص نشده است.');
  const response = await api.post('/portfolio', { symbol, name: item.name || symbol, quantity: item.quantity, buyPrice: item.entryPrice, entryDate: item.entryDate });
  return normalize(unwrap<ApiPortfolioItem>(response));
}

export async function updatePortfolioItem(id: string, item: Partial<Omit<PortfolioApiItem, 'id'>>): Promise<PortfolioApiItem> {
  const symbol = item.symbol !== undefined ? resolveSymbol(item) : undefined;
  const response = await api.put(`/portfolio/${encodeURIComponent(id)}`, { ...(symbol !== undefined ? { symbol } : {}), ...(item.name !== undefined ? { name: item.name } : {}), ...(item.quantity !== undefined ? { quantity: item.quantity } : {}), ...(item.entryPrice !== undefined ? { buyPrice: item.entryPrice } : {}), ...(item.entryDate !== undefined ? { entryDate: item.entryDate } : {}) });
  return normalize(unwrap<ApiPortfolioItem>(response));
}

export async function deletePortfolioItem(id: string): Promise<void> { await api.delete(`/portfolio/${encodeURIComponent(id)}`); }

export async function getSoldTrades(): Promise<SoldTradesResult> {
  const response = await api.get('/portfolio/trades');
  return unwrap<SoldTradesResult>(response);
}

export async function recordSale(input: {
  symbol: string;
  name?: string;
  soldQuantity: number;
  sellPrice: number;
  sellDate: string;
  allocations: Array<{ lotId: string; quantity: number }>;
}): Promise<SoldTrade> {
  const response = await api.post('/portfolio/sales', { ...input, allocationMethod: 'MANUAL' });
  return unwrap<SoldTrade>(response);
}

export async function deleteSoldTrade(id: string): Promise<void> { await api.delete(`/portfolio/sales/${encodeURIComponent(id)}`); }
