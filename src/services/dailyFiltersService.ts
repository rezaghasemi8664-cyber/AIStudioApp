import api from '../api/apiClient';

export interface DailyFilterRow {
  symbol: string;
  name?: string;
  buyPower: number;
  lastPrice: number;
  closingPrice: number;
  lastChangePercent: number;
  volume: number;
  value: number;
  realBuyVolume: number;
  realSellVolume: number;
  realBuyValue: number;
  realSellValue: number;
  legalBuyVolume: number;
  legalSellVolume: number;
  legalBuyValue: number;
  legalSellValue: number;
  realMoneyFlow: number;
  realVolumeFlow: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  freeFloatPercent: number;
  baseVolume: number;
  volumeToBaseRatio: number;
  marketCap: number;
  sector: string;
  realBuyCount: number;
  realSellCount: number;
  legalBuyCount: number;
  legalSellCount: number;
  pe: number;
  eps: number;
  volumeAvg1m?: number;
  volumeRatio1m?: number;
  buyQueueVolume: number;
  buyQueueCount: number;
  sellQueueVolume: number;
  sellQueueCount: number;
  technicalCacheAvailable?: boolean;
  technicalTrend?: 'صعودی' | 'نزولی' | 'خنثی' | null;
  technicalScore?: number | null;
  rsi?: number | null;
  sma20?: number | null;
  sma50?: number | null;
  ema20?: number | null;
  ema50?: number | null;
  macdLine?: number | null;
  macdSignal?: number | null;
  macdHistogram?: number | null;
  macdCrossover?: 'صعودی' | 'نزولی' | 'بدون کراس' | 'نامشخص' | null;
  atr14?: number | null;
  bollingerPosition?: string | null;
}

export interface DailyFilter {
  id: string;
  label: string;
  count: number;
  updatedAt: string | null;
  rows: DailyFilterRow[];
}

export interface DailyFiltersResponse {
  success: boolean;
  meta?: {
    status: 'LIVE' | 'CACHED' | 'UNAVAILABLE';
    source?: string;
    fetchedAt?: string | null;
    cachedAt?: string | null;
    stale?: boolean;
  };
  marketStatus: {
    isOpen: boolean;
    reason?: string;
    source?: string;
  };
  filters: DailyFilter[];
}

export async function getDailyFilters(force = false): Promise<DailyFiltersResponse> {
  const response = await api.get('/daily-filters', {
    params: force ? { force: 1 } : undefined,
  });
  return response.data || response;
}


export interface DailyScreenerUniverseResponse {
  success: boolean;
  status: 'AVAILABLE' | 'UNAVAILABLE';
  message?: string;
  rows: DailyFilterRow[];
  meta?: {
    source?: string;
    symbolCount?: number;
    snapshotDate?: string | null;
    snapshotUpdatedAt?: string | null;
    technicalCache?: { versionId?: string | null; marketDate?: string | null; publishedAt?: string | null; expectedSymbols?: number; technicalReadyCount?: number; missingCount?: number };
  };
}

export async function getDailyScreenerUniverse(): Promise<DailyScreenerUniverseResponse> {
  const response = await api.get('/daily-filters/universe');
  return response.data || response;
}
