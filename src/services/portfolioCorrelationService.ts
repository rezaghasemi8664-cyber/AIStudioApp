import { getPortfolioAnalytics } from './portfolioAnalyticsService';
import { buildSynchronizedPortfolioSeries } from './portfolioSynchronizedAnalyticsService';

export interface CorrelationPair { left: string; right: string; correlation: number; observations: number; }
export interface PortfolioCorrelationResult {
  symbols: string[]; pairs: CorrelationPair[]; averageAbsoluteCorrelation: number | null;
  highCorrelationPairs: CorrelationPair[];
}
function correlation(left: number[], right: number[]): number | null {
  if (left.length < 3 || left.length !== right.length) return null;
  const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
  const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
  let cross = 0; let leftVariance = 0; let rightVariance = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] - leftMean;
    const b = right[index] - rightMean;
    cross += a * b; leftVariance += a * a; rightVariance += b * b;
  }
  if (leftVariance <= 0 || rightVariance <= 0) return null;
  return cross / Math.sqrt(leftVariance * rightVariance);
}

export async function getPortfolioCorrelation(): Promise<PortfolioCorrelationResult> {
  const analytics = await getPortfolioAnalytics();
  const series = buildSynchronizedPortfolioSeries(analytics);
  const pairs: CorrelationPair[] = [];
  for (let leftIndex = 0; leftIndex < series.symbols.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < series.symbols.length; rightIndex += 1) {
      const left = series.symbols[leftIndex];
      const right = series.symbols[rightIndex];
      const leftValues: number[] = [];
      const rightValues: number[] = [];
      series.alignedDates.forEach(day => {
        const a = series.returnsBySymbol.get(left)?.get(day);
        const b = series.returnsBySymbol.get(right)?.get(day);
        if (a != null && b != null) { leftValues.push(a); rightValues.push(b); }
      });
      const value = correlation(leftValues, rightValues);
      if (value != null) pairs.push({ left, right, correlation: value, observations: leftValues.length });
    }
  }
  pairs.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));
  return {
    symbols: series.symbols,
    pairs,
    averageAbsoluteCorrelation: pairs.length
      ? pairs.reduce((sum, pair) => sum + Math.abs(pair.correlation), 0) / pairs.length
      : null,
    highCorrelationPairs: pairs.filter(pair => Math.abs(pair.correlation) >= 0.7),
  };
}
