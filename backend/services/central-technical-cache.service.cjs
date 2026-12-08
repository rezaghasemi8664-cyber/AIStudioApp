'use strict';

const technicalAnalysis = require('./technical-analysis.v11.service.cjs');
const {
  isValidDailyCandle,
  parseMarketHistoryDate
} = require('./market-daily-history.service.cjs');

const DEFAULT_CONCURRENCY = 5;
const MIN_CANDLES = 50;
const INSERT_BATCH_SIZE = 200;

function normalizeMarketDate(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new Error('marketDate must be a valid YYYY-MM-DD date');
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.getUTCFullYear() !== Number(match[1]) ||
      date.getUTCMonth() !== Number(match[2]) - 1 ||
      date.getUTCDate() !== Number(match[3])) {
    throw new Error('marketDate is not a valid calendar date');
  }
  return date;
}

function nextUtcDate(date) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

function toNonNegativeBigInt(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? BigInt(Math.trunc(number)) : BigInt(0);
}

async function ensureSymbolHistory({ prisma, brsService, symbol, marketDate, currentVolume }) {
  const cutoff = nextUtcDate(marketDate);
  let rows = await prisma.marketDaily.findMany({
    where: { symbol, date: { lt: cutoff } },
    orderBy: { date: 'desc' },
    take: 60,
    select: { date: true, open: true, high: true, low: true, close: true, volume: true, value: true, trades: true }
  });
  const validRows = rows.filter(isValidDailyCandle);
  const currentCandle = rows.find(row =>
    new Date(row.date).getTime() === marketDate.getTime() && isValidDailyCandle(row)
  );
  const needsHistory = validRows.length < MIN_CANDLES;
  const needsCurrentCandle = Number(currentVolume) > 0 && !currentCandle;

  if (needsHistory || needsCurrentCandle) {
    const response = await brsService.getSymbolHistory(symbol, 60);
    const history = response && Array.isArray(response.data) ? response.data : null;
    if (!history) throw new Error('INVALID_BRS_HISTORY_RESPONSE:' + symbol);

    const normalized = history.map(candle => ({
      candle,
      date: parseMarketHistoryDate(candle && candle.date)
    })).filter(item =>
      item.date &&
      item.date.getTime() <= marketDate.getTime() &&
      isValidDailyCandle(item.candle)
    );

    const selected = normalized.filter(item =>
      needsHistory || item.date.getTime() === marketDate.getTime()
    );
    for (const item of selected) {
      const candle = item.candle;
      await prisma.marketDaily.upsert({
        where: { symbol_date: { symbol, date: item.date } },
        create: {
          symbol,
          date: item.date,
          open: Number(candle.open),
          high: Number(candle.high),
          low: Number(candle.low),
          close: Number(candle.close),
          volume: toNonNegativeBigInt(candle.volume),
          value: toNonNegativeBigInt(candle.value),
          trades: Math.max(0, Math.trunc(Number(candle.count ?? candle.tradeCount) || 0))
        },
        update: {
          open: Number(candle.open),
          high: Number(candle.high),
          low: Number(candle.low),
          close: Number(candle.close),
          volume: toNonNegativeBigInt(candle.volume),
          value: toNonNegativeBigInt(candle.value),
          trades: Math.max(0, Math.trunc(Number(candle.count ?? candle.tradeCount) || 0))
        }
      });
    }
    if (needsCurrentCandle && !normalized.some(item => item.date.getTime() === marketDate.getTime())) {
      throw new Error('MISSING_CURRENT_SESSION_CANDLE:' + symbol);
    }
    rows = await prisma.marketDaily.findMany({
      where: { symbol, date: { lt: cutoff } },
      orderBy: { date: 'desc' },
      take: 60,
      select: { date: true, open: true, high: true, low: true, close: true, volume: true, value: true, trades: true }
    });
  }

  return rows;
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const limit = Math.max(1, Math.min(items.length || 1, Math.trunc(Number(concurrency) || DEFAULT_CONCURRENCY)));
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      try {
        results[index] = { ok: true, value: await mapper(items[index], index) };
      } catch (error) {
        results[index] = { ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

function serializeTechnicalResult(result) {
  return JSON.stringify(result);
}

/**
 * Builds a complete technical-cache version from MarketDaily.
 * BRS history backfill is performed only for symbols below the 50-candle
 * threshold, with bounded concurrency. The currently active version is not
 * changed unless every symbol has a complete, valid calculation.
 */
async function buildAndPublishTechnicalCache({
  prisma,
  brsService,
  marketDate,
  concurrency = DEFAULT_CONCURRENCY,
  source = 'MarketDaily+BRS'
}) {
  if (!prisma) throw new Error('prisma is required');
  if (!brsService || typeof brsService.getSymbolHistory !== 'function') {
    throw new Error('brsService.getSymbolHistory is required');
  }

  const date = normalizeMarketDate(marketDate);
  const symbols = await prisma.marketSymbolCurrent.findMany({
    where: { isStale: false },
    select: { symbol: true, volume: true },
    orderBy: { symbol: 'asc' }
  });
  const symbolRowsByName = new Map(symbols.map(row => [String(row.symbol || '').trim(), row]));
  const uniqueSymbols = [...new Set([...symbolRowsByName.keys()].filter(Boolean))];

  if (!uniqueSymbols.length) throw new Error('No active symbols found; refusing to publish an empty cache');

  const version = await prisma.marketTechnicalCacheVersion.create({
    data: {
      marketDate: date,
      status: 'BUILDING',
      expectedSymbols: uniqueSymbols.length,
      source
    },
    select: { id: true }
  });

  try {
    const outcomes = await mapWithConcurrency(uniqueSymbols, concurrency, async symbol => {
      const currentSymbol = symbolRowsByName.get(symbol);
      const completeCandles = await ensureSymbolHistory({
        prisma,
        brsService,
        symbol,
        marketDate: date,
        currentVolume: currentSymbol && currentSymbol.volume
      });
      const validCandles = (Array.isArray(completeCandles) ? completeCandles : [])
        .filter(isValidDailyCandle)
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      if (validCandles.length < MIN_CANDLES) {
        throw new Error('INSUFFICIENT_VALID_HISTORY:' + validCandles.length);
      }

      const analysis = technicalAnalysis.analyze(validCandles);
      if (!analysis || analysis.success !== true) {
        throw new Error('TECHNICAL_ANALYSIS_FAILED:' + (analysis && analysis.code || 'UNKNOWN'));
      }

      return {
        versionId: version.id,
        symbol,
        candleCount: validCandles.length,
        payloadJson: serializeTechnicalResult(analysis)
      };
    });

    const successfulRows = outcomes.filter(item => item && item.ok).map(item => item.value);
    const failedRows = outcomes.filter(item => !item || !item.ok);
    for (let offset = 0; offset < successfulRows.length; offset += INSERT_BATCH_SIZE) {
      await prisma.marketTechnicalCacheSymbol.createMany({
        data: successfulRows.slice(offset, offset + INSERT_BATCH_SIZE)
      });
    }

    await prisma.marketTechnicalCacheVersion.update({
      where: { id: version.id },
      data: {
        processedSymbols: successfulRows.length,
        failedSymbols: failedRows.length,
        completedAt: new Date(),
        status: failedRows.length ? 'FAILED' : 'READY',
        errorMessage: failedRows.length
          ? failedRows.slice(0, 10).map(item => item.error && item.error.message || 'Unknown symbol failure').join(' | ').slice(0, 2000)
          : null
      }
    });

    if (failedRows.length || successfulRows.length !== uniqueSymbols.length) {
      return {
        published: false,
        versionId: version.id,
        marketDate: date,
        expectedSymbols: uniqueSymbols.length,
        processedSymbols: successfulRows.length,
        failedSymbols: failedRows.length
      };
    }

    await prisma.$transaction(async tx => {
      await tx.marketTechnicalCacheVersion.updateMany({
        where: { status: 'ACTIVE' },
        data: { status: 'ARCHIVED' }
      });
      await tx.marketTechnicalCacheVersion.update({
        where: { id: version.id },
        data: { status: 'ACTIVE', publishedAt: new Date() }
      });
    });

    return {
      published: true,
      versionId: version.id,
      marketDate: date,
      expectedSymbols: uniqueSymbols.length,
      processedSymbols: successfulRows.length,
      failedSymbols: 0
    };
  } catch (error) {
    await prisma.marketTechnicalCacheVersion.update({
      where: { id: version.id },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        errorMessage: String(error && error.message || error).slice(0, 2000)
      }
    }).catch(() => {});
    throw error;
  }
}

async function getActiveTechnicalCacheMeta(prisma) {
  return prisma.marketTechnicalCacheVersion.findFirst({
    where: { status: 'ACTIVE' },
    orderBy: { publishedAt: 'desc' },
    select: {
      id: true,
      marketDate: true,
      expectedSymbols: true,
      processedSymbols: true,
      publishedAt: true,
      source: true
    }
  });
}

async function getActiveTechnicalSnapshot(prisma, symbol) {
  const active = await prisma.marketTechnicalCacheVersion.findFirst({
    where: { status: 'ACTIVE' },
    orderBy: { publishedAt: 'desc' },
    select: { id: true }
  });
  if (!active) return null;
  const row = await prisma.marketTechnicalCacheSymbol.findUnique({
    where: { versionId_symbol: { versionId: active.id, symbol: String(symbol || '').trim() } },
    select: { symbol: true, candleCount: true, payloadJson: true, calculatedAt: true }
  });
  if (!row) return null;
  let payload;
  try { payload = JSON.parse(row.payloadJson); } catch (_) { return null; }
  return {
    symbol: row.symbol,
    candleCount: row.candleCount,
    calculatedAt: row.calculatedAt,
    versionId: active.id,
    analysis: payload
  };
}

module.exports = {
  DEFAULT_CONCURRENCY,
  MIN_CANDLES,
  normalizeMarketDate,
  mapWithConcurrency,
  buildAndPublishTechnicalCache,
  getActiveTechnicalCacheMeta,
  getActiveTechnicalSnapshot
};
