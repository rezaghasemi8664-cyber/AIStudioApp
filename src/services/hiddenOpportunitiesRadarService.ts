import { getCached, invalidateCachedGet } from './apiClient';

export type RadarOpportunity = {
  symbol: string;
  name: string | null;
  sector: string | null;
  group: 'early' | 'confirmed';
  score: number;
  currentPrice: number;
  changePercent: number | null;
  rsi14: number;
  volumePaceRatio: number;
  sma20: number;
  sma50: number;
  recentHigh20: number;
  recentLow20: number;
  realBuyerNetVolume: number | null;
  reasons: string[];
  pendingConditions: string[];
  confirmation: Record<string, boolean>;
  invalidation: { belowSma20: number; belowRecentLow20: number };
  snapshotUpdatedAt: string;
  calculatedAt: string;
};

export type RadarSnapshot = {
  schemaVersion: number;
  status: 'READY' | 'INSUFFICIENT_HISTORY';
  calculatedAt: string;
  marketDate: string;
  snapshot: { id: number | null; updatedAt: string; symbolCount: number };
  coverage: {
    totalSymbols: number;
    analyzedSymbols: number;
    insufficientHistory: number;
    missingCurrent: number;
    adjustedHistorySymbols: number;
  };
  rules: {
    minAdjustedCandles: number;
    minVolumeCandles: number;
    earlyScoreThreshold: number;
    confirmedScoreThreshold: number;
    volumePaceEarly: number;
    volumePaceConfirmed: number;
    confirmationRequiresBreakout: boolean;
  };
  counts: { early: number; confirmed: number };
  opportunities: { early: RadarOpportunity[]; confirmed: RadarOpportunity[] };
  source: string;
};

export async function getHiddenOpportunitiesRadar(): Promise<{ data: RadarSnapshot; stale: boolean }> {
  const response = await getCached<RadarSnapshot>('/market/radar/opportunities', 60_000);
  if (!response.success || !response.data) {
    throw new Error(response.message || 'خروجی رادار هنوز آماده نیست.');
  }
  return { data: response.data, stale: Boolean((response as unknown as { stale?: boolean }).stale) };
}

export function invalidateHiddenOpportunitiesRadarCache(): void {
  invalidateCachedGet('/market/radar/opportunities');
}
