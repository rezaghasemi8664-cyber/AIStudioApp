import type { PortfolioAnalyticsPayload } from './portfolioAnalyticsService';
import { normalizePortfolioDate } from '../utils/portfolioDate';

export interface SynchronizedPortfolioSeries {
  symbols: string[];
  dates: string[];
  returnsBySymbol: Map<string, Map<string, number>>;
  alignedDates: string[];
  portfolioReturns: number[];
  weights: Map<string, number>;
  portfolioVolatility: number | null;
  contributions: Map<string, number | null>;
  observationsBySymbol: Map<string, number>;
}

const finitePositive = (value: unknown): number | null => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const stddev = (values: number[]): number | null => {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
};
const covariance = (left: number[], right: number[]): number | null => {
  if (left.length < 2 || left.length !== right.length) return null;
  const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
  const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
  return left.reduce((sum, value, index) => sum + (value - leftMean) * (right[index] - rightMean), 0) / (left.length - 1);
};
const calendarDaysBetween = (left: string, right: string) =>
  Math.max(0, (Date.parse(right + 'T00:00:00Z') - Date.parse(left + 'T00:00:00Z')) / 86400000);

/**
 * Builds one adjusted-price, common-date return matrix for all portfolio analytics.
 * Missing sessions are forward-filled only while the last quote is at most 7
 * calendar days old. Returns are emitted only for dates shared by every holding.
 */
export function buildSynchronizedPortfolioSeries(
  analytics: PortfolioAnalyticsPayload,
  maxStaleCalendarDays = 7
): SynchronizedPortfolioSeries {
  const grouped = new Map<string, { quantity: number; entryDate: string | null }>();
  (Array.isArray(analytics.portfolio?.items) ? analytics.portfolio.items : []).forEach(item => {
    const symbol = String(item.symbol || '').trim().toUpperCase();
    const quantity = Number(item.quantity);
    if (!symbol || !Number.isFinite(quantity) || quantity <= 0) return;
    const entryDate = normalizePortfolioDate(item.entryDate);
    const existing = grouped.get(symbol);
    if (existing) {
      existing.quantity += quantity;
      if (entryDate && (!existing.entryDate || entryDate < existing.entryDate)) existing.entryDate = entryDate;
    } else grouped.set(symbol, { quantity, entryDate });
  });

  // All portfolio risk metrics must use adjusted history, never raw candles.
  const history = analytics.adjustedHistoryBySymbol || {};
  const symbols = Array.from(grouped.keys()).sort();
  const quotes = new Map<string, Map<string, number>>();
  const allDates = new Set<string>();
  symbols.forEach(symbol => {
    const rows = (history[symbol] || [])
      .map(row => ({ date: normalizePortfolioDate(row.date), close: finitePositive(row.close) }))
      .filter((row): row is { date: string; close: number } => Boolean(row.date) && row.close != null)
      .sort((a, b) => a.date.localeCompare(b.date));
    const byDate = new Map<string, number>();
    rows.forEach(row => { byDate.set(row.date, row.close); allDates.add(row.date); });
    quotes.set(symbol, byDate);
  });

  const dates = Array.from(allDates).sort();
  const priceBySymbol = new Map<string, Map<string, number>>();
  const firstUsableDate = new Map<string, string>();
  symbols.forEach(symbol => {
    const source = quotes.get(symbol) || new Map<string, number>();
    const aligned = new Map<string, number>();
    let lastDate: string | null = null;
    let lastPrice: number | null = null;
    dates.forEach(day => {
      const exact = source.get(day);
      if (exact != null) { lastDate = day; lastPrice = exact; }
      if (lastDate && lastPrice != null && calendarDaysBetween(lastDate, day) <= maxStaleCalendarDays) {
        aligned.set(day, lastPrice);
        if (!firstUsableDate.has(symbol)) firstUsableDate.set(symbol, day);
      }
    });
    priceBySymbol.set(symbol, aligned);
  });

  const latestValues = new Map<string, number>();
  const valuationDate = dates.length ? dates[dates.length - 1] : null;
  symbols.forEach(symbol => {
    const item = grouped.get(symbol)!;
    const latest = valuationDate && (!item.entryDate || valuationDate >= item.entryDate)
      ? priceBySymbol.get(symbol)?.get(valuationDate)
      : null;
    if (latest != null) latestValues.set(symbol, latest * item.quantity);
  });
  const allHoldingsValued = symbols.length > 0 && symbols.every(symbol => latestValues.has(symbol));
  const totalLatestValue = allHoldingsValued
    ? Array.from(latestValues.values()).reduce((sum, value) => sum + value, 0)
    : 0;
  // Never silently renormalize weights after dropping a holding with a stale/missing quote.
  const weights = new Map(symbols.map(symbol => [
    symbol, totalLatestValue > 0 ? (latestValues.get(symbol) || 0) / totalLatestValue : 0,
  ]));

  const returnsBySymbol = new Map<string, Map<string, number>>();
  symbols.forEach(symbol => {
    const item = grouped.get(symbol)!;
    const aligned = priceBySymbol.get(symbol)!;
    const map = new Map<string, number>();
    let previousDay: string | null = null;
    let previousPrice: number | null = null;
    dates.forEach(day => {
      if (item.entryDate && day < item.entryDate) return;
      const currentPrice = aligned.get(day);
      if (currentPrice == null) { previousDay = null; previousPrice = null; return; }
      if (previousPrice != null && previousDay && calendarDaysBetween(previousDay, day) <= maxStaleCalendarDays) {
        map.set(day, currentPrice / previousPrice - 1);
      }
      previousDay = day;
      previousPrice = currentPrice;
    });
    returnsBySymbol.set(symbol, map);
  });

  // Use only dates for which every current holding has a valid same-interval return.
  const alignedDates = dates.filter(day => symbols.length > 0 && symbols.every(symbol => {
    const item = grouped.get(symbol)!;
    return (!item.entryDate || day >= item.entryDate) && returnsBySymbol.get(symbol)?.has(day);
  }));
  const portfolioReturns = alignedDates.map(day => symbols.reduce((sum, symbol) =>
    sum + (weights.get(symbol) || 0) * (returnsBySymbol.get(symbol)!.get(day) || 0), 0));
  const portfolioVolatility = stddev(portfolioReturns);
  const contributions = new Map<string, number | null>();
  symbols.forEach(symbol => {
    const own = alignedDates.map(day => returnsBySymbol.get(symbol)!.get(day)!);
    const cov = covariance(own, portfolioReturns);
    const weight = weights.get(symbol) || 0;
    contributions.set(symbol, portfolioVolatility != null && portfolioVolatility > 0 && cov != null
      ? (weight * cov / portfolioVolatility) / portfolioVolatility * 100
      : null);
  });

  return {
    symbols, dates, returnsBySymbol, alignedDates, portfolioReturns, weights,
    portfolioVolatility, contributions,
    observationsBySymbol: new Map(symbols.map(symbol => [symbol, returnsBySymbol.get(symbol)?.size || 0])),
  };
}
