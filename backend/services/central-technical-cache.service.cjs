'use strict';

const technicalAnalysis = require('./technical-analysis.v11.service.cjs');
const {
  isValidDailyCandle,
  parseMarketHistoryDate
} = require('./market-daily-history.service.cjs');

const DEFAULT_CONCURRENCY = 5;
const MIN_CANDLES = 50;
const MIN_ANALYSIS_CANDLES = 2;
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

async function ensureSymbolHistory({ prisma, brsService, symbol, marketDate, currentSymbol }) {
  const currentVolume = currentSymbol && currentSymbol.volume;
  const cutoff = nextUtcDate(marketDate);
  let rows = await prisma.marketDaily.findMany({
    where: { symbol, date: { lt: cutoff } },
    orderBy: { date: 'desc' },
    take: 60,
    select: { date: true, open: true, high: true, low: true, close: true, volume: true, value: true, trades: true }
  });
  const validRows = rows.filter(isValidDailyCandle);
  let currentCandle = rows.find(row =>
    new Date(row.date).getTime() === marketDate.getTime() && isValidDailyCandle(row)
  );

  // The verified ALL SYMBOLS snapshot is the authoritative source for the
  // current session OHLC. Persist it before asking BRS for historical candles.
  if (Number(currentVolume) > 0 && !currentCandle && currentSymbol && currentSymbol.dataJson) {
    let snapshot = null;
    try { snapshot = JSON.parse(currentSymbol.dataJson); } catch (_) {}
    const close = snapshot && (snapshot.closePrice ?? snapshot.closingPrice ?? snapshot.close);
    const currentSnapshotCandle = snapshot && {
      open: snapshot.open ?? snapshot.openPrice,
      high: snapshot.high ?? snapshot.highPrice,
      low: snapshot.low ?? snapshot.lowPrice,
      close,
      volume: snapshot.volume ?? currentVolume,
      value: snapshot.value,
      count: snapshot.tradeCount ?? snapshot.trades
    };
    if (isValidDailyCandle(currentSnapshotCandle)) {
      await prisma.marketDaily.upsert({
        where: { symbol_date: { symbol, date: marketDate } },
        create: {
          symbol, date: marketDate,
          open: Number(currentSnapshotCandle.open),
          high: Number(currentSnapshotCandle.high),
          low: Number(currentSnapshotCandle.low),
          close: Number(currentSnapshotCandle.close),
          volume: toNonNegativeBigInt(currentSnapshotCandle.volume),
          value: toNonNegativeBigInt(currentSnapshotCandle.value),
          trades: Math.max(0, Math.trunc(Number(currentSnapshotCandle.count) || 0))
        },
        update: {
          open: Number(currentSnapshotCandle.open),
          high: Number(currentSnapshotCandle.high),
          low: Number(currentSnapshotCandle.low),
          close: Number(currentSnapshotCandle.close),
          volume: toNonNegativeBigInt(currentSnapshotCandle.volume),
          value: toNonNegativeBigInt(currentSnapshotCandle.value),
          trades: Math.max(0, Math.trunc(Number(currentSnapshotCandle.count) || 0))
        }
      });
      currentCandle = { ...currentSnapshotCandle, date: marketDate };
      rows = [currentCandle, ...rows.filter(row => new Date(row.date).getTime() !== marketDate.getTime())];
    }
  }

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
      item.date.getTime() < marketDate.getTime() ||
      (!currentCandle && item.date.getTime() === marketDate.getTime())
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
 * Builds a versioned technical cache from MarketDaily.
 * Symbols with 50+ candles receive full-quality analysis; 2-49 candles receive
 * explicitly limited analysis; 0-1 candles receive an insufficient-history
 * marker. Provider, persistence, and calculation errors still block publish.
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
    select: { symbol: true, volume: true, dataJson: true },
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
        currentSymbol
      });
      const validCandles = (Array.isArray(completeCandles) ? completeCandles : [])
        .filter(isValidDailyCandle)
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      if (validCandles.length < MIN_ANALYSIS_CANDLES) {
        const analysis = {
          success: false,
          code: 'INSUFFICIENT_HISTORY',
          message: 'برای محاسبه شاخص‌های تکنیکال حداقل دو کندل معتبر لازم است.',
          indicatorQuality: 'ضعیف',
          indicators: {},
          historyQuality: {
            status: 'INSUFFICIENT_HISTORY',
            validCandleCount: validCandles.length,
            fullQualityThreshold: MIN_CANDLES
          }
        };
        return {
          versionId: version.id,
          symbol,
          candleCount: validCandles.length,
          cacheHistoryStatus: 'INSUFFICIENT_HISTORY',
          payloadJson: serializeTechnicalResult(analysis)
        };
      }

      const analysis = technicalAnalysis.analyze(validCandles);
      if (!analysis || analysis.success !== true) {
        throw new Error('TECHNICAL_ANALYSIS_FAILED:' + (analysis && analysis.code || 'UNKNOWN'));
      }
      const historyStatus = validCandles.length >= MIN_CANDLES ? 'READY' : 'LIMITED_HISTORY';
      const enrichedAnalysis = {
        ...analysis,
        historyQuality: {
          status: historyStatus,
          validCandleCount: validCandles.length,
          fullQualityThreshold: MIN_CANDLES
        }
      };

      return {
        versionId: version.id,
        symbol,
        candleCount: validCandles.length,
        cacheHistoryStatus: historyStatus,
        payloadJson: serializeTechnicalResult(enrichedAnalysis)
      };
    });

    const successfulRows = outcomes.filter(item => item && item.ok).map(item => item.value);
    const limitedHistorySymbols = successfulRows.filter(row => row.cacheHistoryStatus === 'LIMITED_HISTORY').length;
    const insufficientHistorySymbols = successfulRows.filter(row => row.cacheHistoryStatus === 'INSUFFICIENT_HISTORY').length;
    const failedRows = outcomes.filter(item => !item || !item.ok);
    for (let offset = 0; offset < successfulRows.length; offset += INSERT_BATCH_SIZE) {
      await prisma.marketTechnicalCacheSymbol.createMany({
        data: successfulRows.slice(offset, offset + INSERT_BATCH_SIZE).map(({ cacheHistoryStatus, ...row }) => row)
      });
    }

    await prisma.marketTechnicalCacheVersion.update({
      where: { id: version.id },
      data: {
        processedSymbols: successfulRows.length,
        failedSymbols: failedRows.length,
        limitedHistorySymbols,
        insufficientHistorySymbols,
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
        failedSymbols: failedRows.length,
        limitedHistorySymbols,
        insufficientHistorySymbols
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
      failedSymbols: 0,
      limitedHistorySymbols,
      insufficientHistorySymbols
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
      limitedHistorySymbols: true,
      insufficientHistorySymbols: true,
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
