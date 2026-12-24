'use strict';

jest.mock('../config/prisma.cjs', () => ({
  appConfig: {
    findUnique: jest.fn().mockResolvedValue(null),
    upsert: jest.fn().mockResolvedValue({})
  },
  marketCurrent: { findFirst: jest.fn().mockResolvedValue({ marketDate: new Date('2026-10-12T00:00:00.000Z') }) }
}));
jest.mock('../services/marketSnapshot.service.cjs', () => ({
  getActiveSnapshot: jest.fn().mockResolvedValue({
    id: 1,
    activatedAt: '2026-10-12T08:00:00.000Z'
  }),
  getActiveSymbols: jest.fn().mockResolvedValue([])
}));
jest.mock('../services/sharedMarket.service.cjs', () => ({
  getSymbols: jest.fn(),
  getSymbolHistory: jest.fn(),
  getActiveTechnicalSnapshot: jest.fn()
}));
jest.mock('../services/central-technical-cache.service.cjs', () => ({ getEngineTechnicalHistory: jest.fn().mockResolvedValue([]) }));
jest.mock('../services/brs.service.cjs', () => ({ getSymbolHistory: jest.fn() }));
jest.mock('../services/codalIntelligence.service.cjs', () => ({
  getReports: jest.fn()
}));
jest.mock('../services/fundamental-analysis.v2.service.cjs', () => ({
  analyzeAnnouncements: jest.fn()
}));

const prisma = require('../config/prisma.cjs');
const centralCache = require('../services/centralMarketCache.service.cjs');
const market = require('../services/sharedMarket.service.cjs');
const marketSnapshot = require('../services/marketSnapshot.service.cjs');
const codal = require('../services/codalIntelligence.service.cjs');
const centralTechnicalCache = require('../services/central-technical-cache.service.cjs');
const fundamentalAnalysis = require('../services/fundamental-analysis.v2.service.cjs');
const engine = require('../services/valuableSymbols.engine.cjs');
const codalService = jest.requireActual('../services/codalIntelligence.service.cjs');

describe('Codal normalization compatibility', () => {
  test('normalizes Persian digits and numeric values', () => {
    expect(codalService.normalizeDigits('۱۴۰۵/۰۷/۲۱')).toBe('1405/07/21');
    expect(codalService.normalizeNumber('۱٬۲۳۴')).toBe(1234);
    expect(codalService.normalizeNumber('۱۲۵')).toBe(125);
  });

  test('extracts financial metrics from a nested financial data object', () => {
    expect(codalService.extractFinancialMetrics({
      FinancialData: { EPS: '۱۲۳', NetProfit: '۴۵۶۷', Revenue: '۹۸۷۶' }
    })).toMatchObject({ eps: 123, netProfit: 4567, revenue: 9876 });
  });

  test('normalizes alternate publication date fields and Persian digits', () => {
    const item = codalService.normalizeItem({
      Title: 'گزارش مالی', SendDate: '۱۴۰۵/۰۷/۲۰', EPS: '۱۰۰'
    });
    expect(item.publishDate).toBe('1405/07/20');
    expect(item.financialMetrics.eps).toBe(100);
  });

  test('normalizes the actual BRS Codal API date and attachment field names', () => {
    const item = codalService.normalizeItem({
      title: 'صورت‌های مالی', l18: 'فزر', date_publish: '۱۴۰۵/۰۷/۱۴',
      date_send: '۱۴۰۵/۰۷/۱۳', link_pdf: 'https://example.test/report.pdf',
      link_excel: 'https://example.test/report.xlsx',
      link_attachment: 'https://example.test/attachment'
    });
    expect(item.publishDate).toBe('1405/07/14');
    expect(item.symbol).toBe('فزر');
    expect(item.pdfUrl).toBe('https://example.test/report.pdf');
    expect(item.excelUrl).toBe('https://example.test/report.xlsx');
    expect(item.attachmentUrl).toBe('https://example.test/attachment');
    expect(item.financialMetrics).toEqual({});
  });
});


describe('valuable-symbols fundamental rejection diagnostics', () => {
  const now = new Date('2026-10-12T08:00:00.000Z');

  test('classifies missing, irrelevant, expired, and document-extraction-required Codal inputs', () => {
    expect(engine.buildFundamentalPrecheckDiagnostics([], now).reasonCode).toBe('NO_CODAL_REPORTS');
    expect(engine.buildFundamentalPrecheckDiagnostics([
      { title: 'گزارش فعالیت ماهانه', publishDate: '1405/07/20' }
    ], now).reasonCode).toBe('NO_FINANCIAL_STATEMENT');
    expect(engine.buildFundamentalPrecheckDiagnostics([
      { title: 'صورت‌های مالی سالانه', publishDate: '2024-01-01' }
    ], now).reasonCode).toBe('FINANCIAL_REPORT_EXPIRED');
    expect(engine.buildFundamentalPrecheckDiagnostics([
      { title: 'صورت‌های مالی میاندوره‌ای', publishDate: '2026-10-01', financialMetrics: {} }
    ], now).reasonCode).toBe('FINANCIAL_METRICS_REQUIRE_DOCUMENT_EXTRACTION');
  });

  test('classifies funds and ETFs as not applicable to operating-company fundamentals', () => {
    expect(engine.classifyInstrumentForFundamentalEvaluation({ symbol: 'AYAR', name: '\u0635\u0646\u062f\u0648\u0642 \u0633\u0631\u0645\u0627\u06cc\u0647 \u06af\u0630\u0627\u0631\u06cc \u0639\u06cc\u0627\u0631' })).toMatchObject({
      category: 'fund_or_etf', fundamentalApplicable: false, reasonCode: 'FUNDAMENTAL_NOT_APPLICABLE_FOR_FUND'
    });
    expect(engine.classifyInstrumentForFundamentalEvaluation({ symbol: 'ETF1', instrumentType: 'ETF' })).toMatchObject({
      category: 'fund_or_etf', fundamentalApplicable: false
    });
    expect(engine.classifyInstrumentForFundamentalEvaluation({ symbol: 'FOLAD', name: '\u0634\u0631\u06a9\u062a \u0641\u0648\u0644\u0627\u062f \u0645\u0628\u0627\u0631\u06a9\u0647' })).toMatchObject({
      category: 'operating_company_or_unclassified', fundamentalApplicable: true
    });
  });

  test('scores fund-specific NAV discount, liquidity and market depth without company financial statements', () => {
    const scored = engine.analyzeFundFundamental({
      lastPrice: 950, navPerUnit: 1000, value: 25e9, volume: 2_000_000,
      volumeAvg1m: 1_000_000, tradeCount: 250,
      orderBook: { buy: [{ price: 949, volume: 1000 }], sell: [{ price: 951, volume: 1000 }] }
    });
    expect(scored).toMatchObject({
      evaluationType: 'fund_or_etf', accepted: true, scoreStatus: 'calculated',
      scoreCoverage: 1, source: 'fund-market-data'
    });
    expect(scored.score).toBeGreaterThanOrEqual(80);
    expect(scored.components.map(item => item.key)).toEqual(['navPremiumDiscount', 'liquidity', 'marketDepth']);
  });

  test('does not reject a technical fund candidate when NAV and liquidity data are missing', () => {
    const scored = engine.analyzeFundFundamental({ lastPrice: 100, closePrice: 100 });
    expect(scored).toMatchObject({
      accepted: true, score: null, scoreStatus: 'unavailable', scoreCoverage: 0,
      missingMetrics: ['NAV_PER_UNIT_UNAVAILABLE', 'LIQUIDITY_DATA_UNAVAILABLE', 'ORDER_BOOK_DEPTH_UNAVAILABLE']
    });
  });

  test('never manufactures a high fundamental score from liquidity and depth when per-unit NAV is missing', () => {
    const scored = engine.analyzeFundFundamental({
      lastPrice: 100, value: 80e9, volume: 5_000_000,
      volumeAvg1m: 1_000_000, tradeCount: 1000,
      orderBook: { buy: [{ price: 99.9, volume: 10000 }], sell: [{ price: 100.1, volume: 10000 }] }
    });
    expect(scored).toMatchObject({
      accepted: true, score: null, scoreStatus: 'partial', scoreCoverage: 0.67,
      missingMetrics: ['NAV_PER_UNIT_UNAVAILABLE']
    });
    expect(scored.components.map(item => item.key)).toEqual(['liquidity', 'marketDepth']);
    expect(scored.note).toContain('امتیاز بنیادی صادر نمی‌شود');
  });

  test('returns a structured rejection reason for an issuer with no Codal reports', async () => {
    await expect(engine.analyzeFundamentalWithDocuments([], now, { includeDiagnostics: true }))
      .resolves.toMatchObject({
        fundamental: null,
        diagnostics: { accepted: false, reasonCode: 'NO_CODAL_REPORTS', reportCount: 0 }
      });
  });
});

describe('valuable-symbols technical entry confirmation', () => {
  test('requires a bullish reaction near support instead of treating every price above support as an entry', () => {
    const candles = Array.from({ length: 30 }, (_, index) => {
      const close = index % 2 === 0 ? 99.9 : 100;
      return { date: new Date(Date.UTC(2026, 9, 12 - index)).toISOString(), open: close - 0.05, high: 101, low: 98, close };
    });
    candles[0] = { date: new Date('2026-10-12T08:00:00.000Z'), open: 99.9, high: 101, low: 98, close: 100.1 };
    const result = engine.analyzeTechnical(candles, 100.1);
    expect(result).toMatchObject({ entryConfirmation: 'support-pullback' });
    expect(result.supportDistancePercent).toBeLessThanOrEqual(3);

    const unconfirmed = candles.map(row => ({ ...row }));
    unconfirmed[0] = { ...unconfirmed[0], open: 100.2, close: 100.1 };
    expect(engine.analyzeTechnical(unconfirmed, 100.1)?.entryConfirmation).not.toBe('support-pullback');
  });
});

describe('valuable symbols freshness guards', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    centralCache.invalidate('market:valuable-symbols');
    prisma.appConfig.findUnique.mockResolvedValue(null);
    prisma.appConfig.upsert.mockResolvedValue({});
    marketSnapshot.getActiveSnapshot.mockResolvedValue({ id: 1, activatedAt: '2026-10-12T08:00:00.000Z' });
    marketSnapshot.getActiveSymbols.mockResolvedValue([]);
    centralTechnicalCache.getEngineTechnicalHistory.mockResolvedValue([]);
  });

  test('persists a completed zero-candidate evaluation as an empty timestamped snapshot', async () => {
    const now = new Date('2026-10-12T16:00:00.000Z');
    const history = Array.from({ length: 40 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 9, 12 - index, 12)).toISOString(),
      open: 100, high: 102, low: 98, close: 100, volume: 1000
    }));
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'NO-SETUP', name: 'No setup', lastPrice: 100, closePrice: 100,
      updatedAt: '2026-10-12T15:00:00.000Z'
    }]);
    centralTechnicalCache.getEngineTechnicalHistory.mockResolvedValueOnce(history);

    await expect(engine.evaluateValuableSymbols({ now, allowClosedRecovery: true })).resolves.toEqual([]);
    expect(prisma.appConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { key: 'valuableSymbols.snapshot.v1' },
      update: expect.objectContaining({ value: expect.any(String) })
    }));
    const saved = JSON.parse(prisma.appConfig.upsert.mock.calls[0][0].create.value);
    expect(saved).toMatchObject({
      results: [], evaluatedAt: now.toISOString(), snapshotId: 1,
      evaluationStatus: 'completed_no_qualified_symbols',
      diagnostics: { marketRows: 1, eligiblePrices: 1, validHistory: 1, technicalQualified: 0, persisted: true }
    });
    prisma.appConfig.findUnique.mockResolvedValue({ value: JSON.stringify(saved) });
    centralCache.invalidate('market:valuable-symbols');
    await expect(engine.getStoredValuableSymbols({ force: true })).resolves.toMatchObject({
      results: [], evaluatedAt: now.toISOString(), snapshotId: 1,
      evaluationStatus: 'completed_no_qualified_symbols'
    });
  });

  test('runs an independent fund evaluation after technical qualification and never routes funds to Codal', async () => {
    const now = new Date('2026-10-12T16:00:00.000Z');
    const candles = Array.from({ length: 30 }, (_, index) => {
      const close = index % 2 === 0 ? 99.9 : 100;
      return { date: new Date(Date.UTC(2026, 9, 12 - index)).toISOString(), open: close - 0.05, high: 101, low: 98, close };
    });
    candles[0] = { date: '2026-10-12T08:00:00.000Z', open: 99.9, high: 101, low: 98, close: 100.1 };
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'AYAR', name: String.fromCharCode(0x0635, 0x646, 0x62f, 0x648, 0x642) + ' AYAR',
      lastPrice: 100.1, closePrice: 100.1, updatedAt: '2026-10-12T15:00:00.000Z'
    }]);
    centralTechnicalCache.getEngineTechnicalHistory.mockResolvedValueOnce(candles);

    const results = await engine.evaluateValuableSymbols({ now, allowClosedRecovery: true });

    expect(codal.getReports).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      symbol: 'AYAR', instrumentCategory: 'fund_or_etf', technicalScore: expect.any(Number),
      score: null, fundamental: {
        evaluationType: 'fund_or_etf', accepted: true, scoreStatus: 'unavailable',
        score: null, source: 'fund-market-data'
      }
    });
    const saved = JSON.parse(prisma.appConfig.upsert.mock.calls[0][0].create.value);
    expect(saved.diagnostics).toMatchObject({
      technicalQualified: 1, codalLookups: 0, fundamentalQualified: 1,
      fundamentalFundEvaluated: 1, fundamentalFundPartial: 1, fundamentalNotApplicable: 0
    });
  });


  test('ranks candidates with a real combined score ahead of funds missing NAV valuation', () => {
    const ranked = engine.rankValuableSymbols([
      { symbol: 'FUND-NO-NAV', score: null, technicalScore: 99 },
      { symbol: 'COMPANY', score: 98, technicalScore: 99 },
      { symbol: 'FUND-VALUED', score: 97, technicalScore: 98 },
      { symbol: 'FUND-NO-NAV-LOWER', score: null, technicalScore: 95 }
    ], 4);
    expect(ranked.map(item => item.symbol)).toEqual([
      'COMPANY', 'FUND-VALUED', 'FUND-NO-NAV', 'FUND-NO-NAV-LOWER'
    ]);
    expect(ranked[2].score).toBeNull();
  });

  test('does not overwrite the previous snapshot when evaluation has insufficient history', async () => {
    const now = new Date('2026-10-12T16:00:00.000Z');
    const previous = {
      results: [{ symbol: 'OLD', score: 90 }], evaluatedAt: '2026-10-11T16:00:00.000Z',
      snapshotId: 9, evaluationStatus: 'completed_with_results'
    };
    prisma.appConfig.findUnique.mockResolvedValue({ value: JSON.stringify(previous) });
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'NO-HISTORY', name: 'No history', lastPrice: 100, closePrice: 100,
      updatedAt: '2026-10-12T15:00:00.000Z'
    }]);
    centralTechnicalCache.getEngineTechnicalHistory.mockResolvedValueOnce([]);

    await expect(engine.evaluateValuableSymbols({ now, allowClosedRecovery: true })).resolves.toEqual(previous.results);
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  test('does not overwrite the previous snapshot when a candidate evaluation throws', async () => {
    const now = new Date('2026-10-12T16:00:00.000Z');
    const previous = {
      results: [{ symbol: 'OLD', score: 90 }], evaluatedAt: '2026-10-11T16:00:00.000Z',
      snapshotId: 9, evaluationStatus: 'completed_with_results'
    };
    prisma.appConfig.findUnique.mockResolvedValue({ value: JSON.stringify(previous) });
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'BROKEN', name: 'Broken history', lastPrice: 100, closePrice: 100,
      updatedAt: '2026-10-12T15:00:00.000Z'
    }]);
    centralTechnicalCache.getEngineTechnicalHistory.mockRejectedValueOnce(new Error('cache unavailable'));

    await expect(engine.evaluateValuableSymbols({ now, allowClosedRecovery: true })).resolves.toEqual(previous.results);
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  test('accepts a recent price timestamp and rejects missing, future, and expired timestamps', () => {
    const now = Date.parse('2026-10-12T08:00:00.000Z');
    expect(engine.isFreshTimestamp('2026-10-12T07:00:00.000Z', 72 * 60 * 60 * 1000, now)).toBe(true);
    expect(engine.isFreshTimestamp('2026-10-08T07:00:00.000Z', 72 * 60 * 60 * 1000, now)).toBe(false);
    expect(engine.isFreshTimestamp(null, 72 * 60 * 60 * 1000, now)).toBe(false);
    expect(engine.isFreshTimestamp('2026-10-13T08:00:00.000Z', 72 * 60 * 60 * 1000, now)).toBe(false);
  });

  test('does not request technical history for a market row with expired prices', async () => {
    const now = new Date('2026-10-12T08:00:00.000Z');
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'STALE', name: 'Stale row', lastPrice: 100, closePrice: 100,
      value: 100000, updatedAt: '2026-10-08T07:00:00.000Z', isStale: false
    }]);

    await expect(engine.evaluateValuableSymbols({ now })).resolves.toEqual([]);
    expect(marketSnapshot.getActiveSymbols).toHaveBeenCalledTimes(1);
    expect(market.getSymbols).not.toHaveBeenCalled();
    expect(market.getSymbolHistory).not.toHaveBeenCalled();
    expect(codal.getReports).not.toHaveBeenCalled();
  });

  test('accepts technically valid history even when its latest candle is 40+ days old', () => {
    const now = Date.parse('2026-10-12T08:00:00.000Z');
    const oldHistory = Array.from({ length: 20 }, (_, index) => ({
      date: new Date(now - (40 + index) * 86400000),
      open: 100, high: 110, low: 90, close: 100
    }));
    expect(engine.isFreshHistory(oldHistory, now)).toBe(true);
    expect(engine.isFreshHistory(oldHistory.map(row => ({ ...row, date: null })), now)).toBe(false);
    expect(engine.isFreshHistory(oldHistory.concat(oldHistory[0]), now)).toBe(false);
  });

  test('uses the central 40-candle technical history snapshot after market close', async () => {
    const now = new Date('2026-10-12T16:00:00.000Z');
    const history = Array.from({ length: 40 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 9, 12 - index)).toISOString(),
      open: 100, high: 102, low: 98, close: 100, volume: 1000
    }));
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'CACHE', name: 'Cache test', lastPrice: 100, closePrice: 100,
      updatedAt: '2026-10-12T15:00:00.000Z', isStale: false
    }]);
    centralTechnicalCache.getEngineTechnicalHistory.mockImplementationOnce(async options => {
      options.onCacheHit();
      return history;
    });

    await expect(engine.evaluateValuableSymbols({ now, allowClosedRecovery: true })).resolves.toEqual([]);
    expect(centralTechnicalCache.getEngineTechnicalHistory).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'CACHE', minimumCandles: 20, includeCurrentSession: false,
      requireCurrentSession: false, supplementOnlyWhenCacheMissing: true,
      historyField: 'valuableHistoryCandles'
    }));
    expect(market.getActiveTechnicalSnapshot).not.toHaveBeenCalled();
    expect(market.getSymbolHistory).not.toHaveBeenCalled();
    expect(codal.getReports).not.toHaveBeenCalled();
  });

  test('uses the central technical cache during the live market session without requiring current-session history', async () => {
    const now = new Date('2026-10-12T08:30:00.000Z');
    marketSnapshot.getActiveSnapshot.mockResolvedValue({ id: 2, activatedAt: '2026-10-12T08:29:00.000Z' });
    marketSnapshot.getActiveSymbols.mockResolvedValue([{
      symbol: 'LIVE', name: 'Live cache test', lastPrice: 100, closePrice: 100,
      updatedAt: '2026-10-12T08:29:00.000Z', isStale: false
    }]);
    centralTechnicalCache.getEngineTechnicalHistory.mockResolvedValueOnce([]);

    await expect(engine.evaluateValuableSymbols({ now })).resolves.toEqual([]);
    expect(centralTechnicalCache.getEngineTechnicalHistory).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'LIVE', includeCurrentSession: false, requireCurrentSession: false,
      supplementOnlyWhenCacheMissing: true, historyField: 'valuableHistoryCandles'
    }));
    expect(market.getSymbolHistory).not.toHaveBeenCalled();
    expect(codal.getReports).not.toHaveBeenCalled();
  });

  test('requires a dated, positive Codal financial report and rejects expired reports', () => {
    const now = new Date('2026-10-12T08:00:00.000Z');
    const metrics = { eps: 10, netProfit: 100, revenue: 500, operatingProfit: 120, assets: 800, liabilities: 300, equity: 500 };
    expect(engine.analyzeFundamental([{ financialMetrics: metrics, publishDate: null }], now)).toBeNull();
    expect(engine.analyzeFundamental([{
      financialMetrics: metrics, publishDate: '2024-01-01', title: 'Old report'
    }], now)).toBeNull();
    expect(engine.analyzeFundamental([{
      financialMetrics: metrics, publishDate: '2026-10-01', title: 'Recent report'
    }], now)).toMatchObject({ source: 'codal', reportTitle: 'Recent report', eps: 10, scoreStatus: 'calculated', scoreCoverage: 0.8, scoringMethod: 'shared-fundamental-score-v2' });
    expect(engine.analyzeFundamental([{
      financialMetrics: { eps: 10, netProfit: 100 }, publishDate: '2026-10-01'
    }], now)).toBeNull();
  });


  test('extracts fundamental metrics from real Codal statement documents when list rows have no numbers', async () => {
    const now = new Date('2026-10-12T08:00:00.000Z');
    fundamentalAnalysis.analyzeAnnouncements.mockResolvedValue({
      score: 78,
      scoreStatus: 'calculated',
      scoreCoverage: 0.8,
      numericData: {
        metrics: {
          revenue: { value: 9000 }, operatingProfit: { value: 1800 },
          netProfit: { value: 1200 }, assets: { value: 15000 },
          liabilities: { value: 6000 }, equity: { value: 9000 }, eps: { value: 125 }
        },
        quality: { extractedMetricCount: 7 }
      },
      financialDocuments: [{
        available: true,
        announcement: { title: 'اطلاعات و صورت‌های مالی میان‌دوره‌ای شش‌ماهه', publishDate: '1405/07/01' },
        metrics: { eps: { value: 125 }, netProfit: { value: 1200 } }
      }]
    });
    const reports = [{
      title: 'اطلاعات و صورت‌های مالی میان‌دوره‌ای شش‌ماهه',
      publishDate: '1405/07/01',
      excelUrl: 'https://excel.codal.ir/report.xlsx',
      attachmentUrl: 'https://codal.ir/attachment',
      pdfUrl: 'https://codal.ir/report.pdf',
      url: 'https://codal.ir/report',
      raw: { title: 'اطلاعات و صورت‌های مالی میان‌دوره‌ای شش‌ماهه', date_publish: '1405/07/01' },
      financialMetrics: {}
    }];

    await expect(engine.analyzeFundamentalWithDocuments(reports, now)).resolves.toMatchObject({
      score: 78, eps: 125, netProfit: 1200, revenue: 9000,
      source: 'codal-financial-documents', extractedMetricCount: 7
    });
    expect(fundamentalAnalysis.analyzeAnnouncements).toHaveBeenCalledWith({
      allowDocumentFallback: true,
      announcements: [expect.objectContaining({
        title: reports[0].title,
        date_publish: reports[0].publishDate,
        link_excel: reports[0].excelUrl,
        link_attachment: reports[0].attachmentUrl,
        link_pdf: reports[0].pdfUrl
      })]
    });
  });

  test('rejects extracted fundamental scores below the minimum coverage threshold', async () => {
    fundamentalAnalysis.analyzeAnnouncements.mockResolvedValue({
      score: 100, scoreStatus: 'calculated', scoreCoverage: 0.4,
      numericData: { metrics: { eps: { value: 100 }, netProfit: { value: 1000 } } },
      financialDocuments: [{ available: true, announcement: { title: 'Financial report', publishDate: '1405/07/01' }, metrics: { eps: { value: 100 }, netProfit: { value: 1000 } } }]
    });
    await expect(engine.analyzeFundamentalWithDocuments([{
      title: 'Financial report', publishDate: '1405/07/01', excelUrl: 'https://excel.codal.ir/report.xlsx', financialMetrics: {}
    }], new Date('2026-10-12T08:00:00.000Z'))).resolves.toBeNull();
  });

  test('does not download or score financial documents older than the Codal freshness limit', async () => {
    const reports = [{
      title: 'صورت‌های مالی',
      publishDate: '2024/01/01',
      excelUrl: 'https://excel.codal.ir/old.xlsx',
      financialMetrics: {}
    }];
    await expect(engine.analyzeFundamentalWithDocuments(reports, new Date('2026-10-12T08:00:00.000Z'))).resolves.toBeNull();
    expect(fundamentalAnalysis.analyzeAnnouncements).not.toHaveBeenCalled();
  });

  test('labels the Tehran market as closed outside the trading session', () => {
    expect(engine.getMarketSession(new Date('2026-10-12T16:00:00.000Z')).status).toBe('CLOSED');
  });
});


describe('valuable-symbols Wilder technical indicators', () => {
  test('uses Wilder RSI with explicit flat, rising, and falling series behavior', () => {
    const rising = Array.from({ length: 20 }, (_, index) => 100 + index);
    const falling = Array.from({ length: 20 }, (_, index) => 120 - index);
    const flat = Array.from({ length: 20 }, () => 100);
    expect(engine.calculateWilderRsi(rising, 14)).toBe(100);
    expect(engine.calculateWilderRsi(falling, 14)).toBe(0);
    expect(engine.calculateWilderRsi(flat, 14)).toBe(50);
    expect(engine.calculateWilderRsi([100, 101], 14)).toBeNull();
  });

  test('calculates ATR with true range and Wilder smoothing', () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 9, 1 + index)).toISOString(),
      open: 100, high: 102, low: 98, close: 100
    }));
    expect(engine.calculateWilderAtr(rows, 14)).toBe(4);
    expect(engine.calculateWilderAtr(rows.slice(0, 10), 14)).toBeNull();
  });

  test('sorts candles chronologically before calculating technical indicators', () => {
    const ascending = Array.from({ length: 30 }, (_, index) => {
      const close = index % 2 === 0 ? 99.9 : 100;
      return {
        date: new Date(Date.UTC(2026, 9, 12 - (29 - index))).toISOString(),
        open: close - 0.05, high: 101, low: 98, close
      };
    });
    const descending = [...ascending].reverse();
    const a = engine.analyzeTechnical(ascending, 100.1);
    const b = engine.analyzeTechnical(descending, 100.1);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ entryConfirmation: 'support-pullback' });
    expect(a.atr14).toBeGreaterThan(0);
    expect(a.supportDistanceAtr).toBeGreaterThan(0);
  });
});
