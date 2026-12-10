export type WatchlistAlertMetric =
  | 'lastPrice'
  | 'lastChangePercent'
  | 'volume'
  | 'closePrice'
  | 'closeChangePercent'
  | 'targetPrice' | 'stopLoss' | 'profitPercent' | 'lossPercent' | 'dailyRise' | 'dailyFall'
  | 'realMoneyInflow' | 'realMoneyOutflow' | 'volumeSurge' | 'sma20Cross' | 'sma50Cross'
  | 'rsiOverbought' | 'rsiOversold' | 'macdBullish' | 'macdBearish' | 'supportBreak' | 'resistanceBreak'
  | 'radarEarly' | 'radarConfirmed' | 'radarInvalidated' | 'codalImportant';

export type WatchlistAlertOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
export type WatchlistAlertStatus = 'armed' | 'triggered' | 'disabled';
export type WatchlistAlertLogic = 'AND' | 'OR';

export interface WatchlistAlertCondition {
  metric: WatchlistAlertMetric;
  operator: WatchlistAlertOperator;
  threshold: number;
}

export interface WatchlistAlertRule {
  id: string;
  symbol: string;
  metric: WatchlistAlertMetric;
  operator: WatchlistAlertOperator;
  threshold: number;
  conditions?: WatchlistAlertCondition[];
  logic?: WatchlistAlertLogic;
  status: WatchlistAlertStatus;
  createdAt: string;
  updatedAt: string;
  triggeredAt?: string | null;
  note?: string | null;
  referencePrice?: number | null;
}

export interface WatchlistAlertSnapshot {
  symbol: string;
  metric: WatchlistAlertMetric;
  value: number | null;
  capturedAt: string;
}

export const WATCHLIST_ALERT_METRICS: ReadonlyArray<{ value: WatchlistAlertMetric; label: string }> = [
  { value: 'lastPrice', label: 'قیمت لحظه‌ای' },
  { value: 'lastChangePercent', label: 'درصد تغییر لحظه‌ای' },
  { value: 'volume', label: 'حجم معامله' },
  { value: 'closePrice', label: 'قیمت پایانی' },
  { value: 'closeChangePercent', label: 'درصد تغییر پایانی' },
  { value: 'targetPrice', label: 'قیمت هدف' }, { value: 'stopLoss', label: 'حد ضرر' },
  { value: 'profitPercent', label: 'درصد سود نسبت به قیمت مبنا' }, { value: 'lossPercent', label: 'درصد زیان نسبت به قیمت مبنا' },
  { value: 'dailyRise', label: 'رشد روزانه' }, { value: 'dailyFall', label: 'افت روزانه' },
  { value: 'realMoneyInflow', label: 'ورود پول حقیقی' }, { value: 'realMoneyOutflow', label: 'خروج پول حقیقی' },
  { value: 'volumeSurge', label: 'افزایش غیرعادی حجم' }, { value: 'sma20Cross', label: 'قیمت بالاتر از SMA20' },
  { value: 'sma50Cross', label: 'قیمت بالاتر از SMA50' }, { value: 'rsiOverbought', label: 'RSI اشباع خرید' },
  { value: 'rsiOversold', label: 'RSI اشباع فروش' }, { value: 'macdBullish', label: 'تقاطع صعودی MACD' },
  { value: 'macdBearish', label: 'تقاطع نزولی MACD' }, { value: 'supportBreak', label: 'شکست حمایت ۲۰روزه' },
  { value: 'resistanceBreak', label: 'شکست مقاومت ۲۰روزه' }, { value: 'radarEarly', label: 'فرصت زودهنگام رادار' },
  { value: 'radarConfirmed', label: 'فرصت تأییدشده رادار' }, { value: 'radarInvalidated', label: 'از بین رفتن تأیید رادار' },
  { value: 'codalImportant', label: 'اطلاعیه مهم کدال' },
];

export const WATCHLIST_ALERT_OPERATORS: ReadonlyArray<{ value: WatchlistAlertOperator; label: string }> = [
  { value: 'gt', label: 'بزرگ‌تر از' },
  { value: 'gte', label: 'بزرگ‌تر یا مساوی' },
  { value: 'lt', label: 'کوچک‌تر از' },
  { value: 'lte', label: 'کوچک‌تر یا مساوی' },
  { value: 'eq', label: 'برابر با' },
];

export function evaluateWatchlistAlert(value: number | null | undefined, operator: WatchlistAlertOperator, threshold: number): boolean {
  if (value == null || !Number.isFinite(value) || !Number.isFinite(threshold)) return false;
  switch (operator) {
    case 'gt': return value > threshold;
    case 'gte': return value >= threshold;
    case 'lt': return value < threshold;
    case 'lte': return value <= threshold;
    case 'eq': return value === threshold;
    default: return false;
  }
}
