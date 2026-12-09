'use strict';

const technicalAnalysis = require('./technical-analysis.v11.service.cjs');
const { createTechnicalHistorySignature } = require('./technical-history-signature.service.cjs');
const {
  isValidDailyCandle,
  parseMarketHistoryDate
} = require('./market-daily-history.service.cjs');

const DEFAULT_CONCURRENCY = 5;
const MIN_CANDLES = 50;
const CACHE_HISTORY_CANDLES = 120;
const MIN_ANALYSIS_CANDLES = 2;
const INSERT_BATCH_SIZE = 200;
const TECHNICAL_CACHE_READ_BATCH_SIZE = 1000;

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
    take: CACHE_HISTORY_CANDLES,
    select: { date: true, open: true, high: true, low: true, close: true, volume: true, value: true, trades: true }
  });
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

  const needsHistory = rows.filter(isValidDailyCandle).length < CACHE_HISTORY_CANDLES;
  const needsCurrentCandle = Number(currentVolume) > 0 && !currentCandle;

  let historyProviderStatus = 'OK';
  let currentSessionCandleStatus = Number(currentVolume) > 0
    ? (currentCandle ? 'AVAILABLE' : 'MISSING')
    : 'NOT_REQUIRED';

  if (needsHistory || needsCurrentCandle) {
    let history = null;
    try {
      const response = await brsService.getSymbolHistory(symbol, CACHE_HISTORY_CANDLES);
      history = response && Array.isArray(response.data) ? response.data : null;
      if (!history) throw new Error('INVALID_BRS_HISTORY_RESPONSE:' + symbol);
    } catch (error) {
      const message = String(error && error.message || error);
      const isSymbolDataUnavailable = /BRS HTTP 400:/i.test(message) &&
        /(invalid_param|incorrect or no data is available)/i.test(message);
      if (!isSymbolDataUnavailable) throw error;
      // BRS can reject delisted, renamed, or otherwise unavailable symbols.
      // Keep using validated MarketDaily history, but mark its quality explicitly.
      historyProviderStatus = 'SYMBOL_UNAVAILABLE';
    }

    if (history) {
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
      if (normalized.some(item => item.date.getTime() === marketDate.getTime())) {
        currentSessionCandleStatus = 'AVAILABLE';
      }
      rows = await prisma.marketDaily.findMany({
        where: { symbol, date: { lt: cutoff } },
        orderBy: { date: 'desc' },
        take: CACHE_HISTORY_CANDLES,
        select: { date: true, open: true, high: true, low: true, close: true, volume: true, value: true, trades: true }
      });
    }
  }

  return { candles: rows, currentSessionCandleStatus, historyProviderStatus };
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
      const historyResult = await ensureSymbolHistory({
        prisma,
        brsService,
        symbol,
        marketDate: date,
        currentSymbol
      });
      const validCandles = (Array.isArray(historyResult.candles) ? historyResult.candles : [])
        .filter(isValidDailyCandle)
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      const historySignature = createTechnicalHistorySignature(validCandles);

      if (validCandles.length < MIN_ANALYSIS_CANDLES) {
        const analysis = {
          success: false,
          code: 'INSUFFICIENT_HISTORY',
          message: 'برای محاسبه شاخص‌های تکنیکال حداقل دو کندل معتبر لازم است.',
          indicatorQuality: 'ضعیف',
          indicators: {},
          historySignature,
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
      const hasDataGap = historyResult.currentSessionCandleStatus === 'MISSING' ||
        historyResult.historyProviderStatus === 'SYMBOL_UNAVAILABLE';
      const historyStatus = validCandles.length >= MIN_CANDLES && !hasDataGap
        ? 'READY'
        : 'LIMITED_HISTORY';
      const scalpingHistoryCandles = validCandles.slice(-60).reverse().map(candle => ({
        date: new Date(candle.date).toISOString(),
        open: Number(candle.open),
        high: Number(candle.high),
        low: Number(candle.low),
        close: Number(candle.close),
        volume: Number(candle.volume),
        value: Number(candle.value || 0),
        trades: Number(candle.trades || 0)
      }));
      const valuableHistoryCandles = validCandles.slice(-40).reverse().map(candle => ({
        date: new Date(candle.date).toISOString(),
        open: Number(candle.open),
        high: Number(candle.high),
        low: Number(candle.low),
        close: Number(candle.close),
        volume: Number(candle.volume)
      }));
      const enrichedAnalysis = {
        ...analysis,
        valuableHistoryCandles,
        scalpingHistoryCandles,
        historySignature,
        historyQuality: {
          status: historyStatus,
          validCandleCount: validCandles.length,
          fullQualityThreshold: MIN_CANDLES,
          currentSessionCandleStatus: historyResult.currentSessionCandleStatus,
          historyProviderStatus: historyResult.historyProviderStatus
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

async function getActiveTechnicalSnapshots(prisma, symbols) {
  const requestedSymbols = Array.from(new Set(
    (Array.isArray(symbols) ? symbols : [symbols])
      .map(symbol => String(symbol || '').trim())
      .filter(Boolean)
  ));

  if (!requestedSymbols.length) {
    return { version: null, snapshots: {}, missingSymbols: [] };
  }

  const version = await prisma.marketTechnicalCacheVersion.findFirst({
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

  if (!version) {
    return { version: null, snapshots: {}, missingSymbols: requestedSymbols };
  }

  const rows = [];
  // SQL Server limits a statement to 2,100 parameters. Keep each IN query
  // comfortably below that limit for full-market screener universes.
  for (let offset = 0; offset < requestedSymbols.length; offset += TECHNICAL_CACHE_READ_BATCH_SIZE) {
    const symbolBatch = requestedSymbols.slice(offset, offset + TECHNICAL_CACHE_READ_BATCH_SIZE);
    const batchRows = await prisma.marketTechnicalCacheSymbol.findMany({
      where: {
        versionId: version.id,
        symbol: { in: symbolBatch }
      },
      select: {
        symbol: true,
        candleCount: true,
        payloadJson: true,
        calculatedAt: true
      }
    });
    rows.push(...batchRows);
  }

  const snapshots = {};
  for (const row of rows) {
    let analysis;
    try {
      analysis = JSON.parse(row.payloadJson);
    } catch (_) {
      continue;
    }
    snapshots[row.symbol] = {
      symbol: row.symbol,
      candleCount: row.candleCount,
      calculatedAt: row.calculatedAt,
      versionId: version.id,
      marketDate: version.marketDate,
      analysis
    };
  }

  return {
    version,
    snapshots,
    missingSymbols: requestedSymbols.filter(symbol => !snapshots[symbol])
  };
}

async function getActiveTechnicalSnapshot(prisma, symbol) {
  const normalizedSymbol = String(symbol || '').trim();
  if (!normalizedSymbol) return null;
  const result = await getActiveTechnicalSnapshots(prisma, [normalizedSymbol]);
  return result.snapshots[normalizedSymbol] || null;
}

/**
 * Returns only snapshots that satisfy a consumer's explicit cache contract.
 * Consumers must specify the engine version and history threshold they were
 * validated against; unknown/limited payloads are never treated as a hit.
 */
function getSnapshotForProfile(snapshot, profile = {}) {
  if (!snapshot || !snapshot.analysis || snapshot.analysis.success !== true) return null;
  const analysis = snapshot.analysis;
  const expectedEngine = String(profile.engineVersion || '').trim();
  const actualEngine = String(analysis.version || '').trim();
  if (!expectedEngine || actualEngine !== expectedEngine) return null;
  const minimumCandles = Math.max(2, Math.trunc(Number(profile.minimumCandles) || MIN_CANDLES));
  const count = Math.trunc(Number(snapshot.candleCount) || 0);
  const quality = analysis.historyQuality || {};
  if (count < minimumCandles || quality.status !== 'READY') return null;
  if (Number(quality.validCandleCount) !== count) return null;
  if (quality.currentSessionCandleStatus === 'MISSING' ||
      quality.historyProviderStatus === 'SYMBOL_UNAVAILABLE') return null;
  return analysis;
}

async function getActiveTechnicalSnapshotsForProfile(prisma, symbols, profile = {}) {
  const result = await getActiveTechnicalSnapshots(prisma, symbols);
  const snapshots = {};
  for (const [symbol, snapshot] of Object.entries(result.snapshots || {})) {
    const analysis = getSnapshotForProfile(snapshot, profile);
    if (analysis) snapshots[symbol] = { ...snapshot, analysis };
  }
  const requested = Array.from(new Set((Array.isArray(symbols) ? symbols : [symbols])
    .map(value => String(value || '').trim()).filter(Boolean)));
  const missingSymbols = requested.filter(symbol => !snapshots[symbol]);
  return { version: result.version, snapshots, missingSymbols };
}

module.exports = {
  DEFAULT_CONCURRENCY,
  MIN_CANDLES,
  CACHE_HISTORY_CANDLES,
  normalizeMarketDate,
  mapWithConcurrency,
  buildAndPublishTechnicalCache,
  getActiveTechnicalCacheMeta,
  getActiveTechnicalSnapshots,
  getActiveTechnicalSnapshotsForProfile,
  getSnapshotForProfile,
  getActiveTechnicalSnapshot
};
