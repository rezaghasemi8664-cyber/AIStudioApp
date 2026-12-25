import { getPortfolioAnalytics } from './portfolioAnalyticsService';
import { buildSynchronizedPortfolioSeries } from './portfolioSynchronizedAnalyticsService';

export interface PortfolioRiskPoint { date: string; dailyReturnPercent: number; }
export interface HoldingRisk {
  symbol: string; name?: string; volatilityPercent: number | null;
  downsideDeviationPercent: number | null; maxDrawdownPercent: number | null; observations: number;
}
export interface PortfolioRiskResult {
  points: PortfolioRiskPoint[]; volatilityPercent: number | null;
  downsideDeviationPercent: number | null; maxDrawdownPercent: number | null;
  returnToRisk: number | null; positiveDays: number; negativeDays: number;
  holdingRisks: HoldingRisk[];
}
const stddev = (values: number[]): number | null => {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
};
const downsideDeviation = (values: number[]): number | null => values.length
  ? Math.sqrt(values.reduce((sum, value) => sum + Math.min(0, value) ** 2, 0) / values.length)
  : null;
const maxDrawdown = (returns: number[]): number | null => {
  if (!returns.length) return null;
  let wealth = 1; let peak = 1; let worst = 0;
  returns.forEach(value => {
    wealth *= 1 + value;
    peak = Math.max(peak, wealth);
    if (peak > 0) worst = Math.min(worst, (wealth / peak - 1) * 100);
  });
  return worst;
};

export async function getPortfolioRisk(): Promise<PortfolioRiskResult> {
  const analytics = await getPortfolioAnalytics();
  const series = buildSynchronizedPortfolioSeries(analytics);
  const returns = series.valuationComplete ? series.portfolioReturns : [];
  const points = series.alignedDates.map((date, index) => ({
    date, dailyReturnPercent: returns[index] * 100,
  }));
  const volatility = stddev(returns);
  const downside = downsideDeviation(returns);
  const totalReturn = returns.reduce((factor, value) => factor * (1 + value), 1) - 1;
  const groupedNames = new Map<string, string>();
  (analytics.portfolio?.items || []).forEach(item => {
    const symbol = String(item.symbol || '').trim().toUpperCase();
    if (symbol && item.name && !groupedNames.has(symbol)) groupedNames.set(symbol, item.name);
  });
  const holdingRisks: HoldingRisk[] = series.symbols.map(symbol => {
    const values = series.alignedDates
      .map(day => series.returnsBySymbol.get(symbol)?.get(day))
      .filter((value): value is number => value != null);
    let wealth = 1; let peak = 1; let drawdown = 0;
    values.forEach(value => { wealth *= 1 + value; peak = Math.max(peak, wealth); if (peak > 0) drawdown = Math.min(drawdown, (wealth / peak - 1) * 100); });
    return {
      symbol, name: groupedNames.get(symbol) || undefined,
      volatilityPercent: stddev(values) == null ? null : (stddev(values) as number) * 100,
      downsideDeviationPercent: downsideDeviation(values) == null ? null : (downsideDeviation(values) as number) * 100,
      maxDrawdownPercent: values.length ? drawdown : null,
      observations: values.length,
    };
  });
  return {
    points,
    volatilityPercent: volatility == null ? null : volatility * 100,
    downsideDeviationPercent: downside == null ? null : downside * 100,
    maxDrawdownPercent: maxDrawdown(returns),
    // Custom cumulative-return / daily-volatility ratio; it is not a Sharpe ratio.
    returnToRisk: volatility != null && volatility > 0 ? totalReturn * 100 / (volatility * 100) : null,
    positiveDays: returns.filter(value => value > 0).length,
    negativeDays: returns.filter(value => value < 0).length,
    holdingRisks,
  };
}
