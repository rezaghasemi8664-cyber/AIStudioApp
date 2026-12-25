import { getPortfolioAnalytics } from './portfolioAnalyticsService';
import { buildSynchronizedPortfolioSeries } from './portfolioSynchronizedAnalyticsService';

export interface RiskContributionRow {
  symbol: string; weightPercent: number; volatilityPercent: number | null;
  contributionPercent: number | null; standaloneRiskPercent: number | null; observations: number;
}
export interface PortfolioRiskContributionResult {
  portfolioVolatilityPercent: number | null; totalContributionPercent: number | null;
  rows: RiskContributionRow[];
}
const stddev = (values: number[]): number | null => {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
};

export async function getPortfolioRiskContribution(): Promise<PortfolioRiskContributionResult> {
  const analytics = await getPortfolioAnalytics();
  const series = buildSynchronizedPortfolioSeries(analytics);
  const names = new Map<string, string>();
  (analytics.portfolio?.items || []).forEach(item => {
    const symbol = String(item.symbol || '').trim().toUpperCase();
    if (symbol && item.name && !names.has(symbol)) names.set(symbol, item.name);
  });
  const rows: RiskContributionRow[] = series.symbols.map(symbol => {
    const values = series.alignedDates
      .map(day => series.returnsBySymbol.get(symbol)?.get(day))
      .filter((value): value is number => value != null);
    const volatility = stddev(values);
    return {
      symbol,
      weightPercent: (series.weights.get(symbol) || 0) * 100,
      volatilityPercent: volatility == null ? null : volatility * 100,
      // Euler contribution: w_i * Cov(R_i, R_p) / sigma_p.
      // Expressed as a share of total portfolio volatility; all valid shares sum to 100%.
      contributionPercent: series.contributions.get(symbol) ?? null,
      standaloneRiskPercent: volatility == null ? null : volatility * 100,
      observations: values.length,
    };
  });
  rows.sort((left, right) => (right.contributionPercent ?? -Infinity) - (left.contributionPercent ?? -Infinity));
  const valid = rows.filter(row => row.contributionPercent != null);
  const totalContributionPercent = valid.length
    ? valid.reduce((sum, row) => sum + (row.contributionPercent || 0), 0)
    : null;
  return {
    portfolioVolatilityPercent: !series.valuationComplete || series.portfolioVolatility == null ? null : series.portfolioVolatility * 100,
    totalContributionPercent,
    rows,
  };
}
