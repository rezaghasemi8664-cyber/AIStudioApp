'use strict';

describe('market summary analytical corrections', () => {
  let helpers;

  beforeAll(() => {
    jest.resetModules();
    jest.doMock('../config/prisma.cjs', () => ({ MarketSummary: {}, MarketHistory: {} }));
    jest.doMock('../services/sharedMarket.service.cjs', () => ({}));
    jest.doMock('../services/centralMarketCache.service.cjs', () => ({}));
    helpers = require('../services/marketSummary.service.cjs').__test;
  });

  afterAll(() => {
    jest.dontMock('../config/prisma.cjs');
    jest.dontMock('../services/sharedMarket.service.cjs');
    jest.dontMock('../services/centralMarketCache.service.cjs');
  });

  test('uses Wilder smoothing for the standard 14-period RSI', () => {
    const closes = [44.34,44.09,44.15,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,46.28];
    expect(helpers.technicalRsi(closes, 14)).toBeCloseTo(70.4641, 3);
  });

  test('computes MACD signal and histogram from complete EMA series', () => {
    const closes = Array.from({ length: 70 }, (_, i) => 100 + (i * i));
    const result = helpers.technicalMacd(closes);
    expect(result).not.toBeNull();
    expect(result.macd).toBeGreaterThan(0);
    expect(result.signal).toBeGreaterThan(0);
    expect(result.histogram).toBeGreaterThan(0);
  });

  test('keeps extreme movers visible separately from ordinary leaderboards', () => {
    const result = helpers.buildBreadth({
      positiveStocks: 5, negativeStocks: 3, neutralStocks: 1,
      breadthCoveragePercent: 86,
      topGainers: [
        { symbol: 'نماد-غیرعادی', changePercent: 157.6 },
        { symbol: 'نماد-عادی', changePercent: 4.8 }
      ],
      topLosers: [
        { symbol: 'نماد-ریزش-غیرعادی', changePercent: -99.9 },
        { symbol: 'نماد-افت-عادی', changePercent: -3.2 }
      ]
    });
    expect(result.total).toBe(9);
    expect(result.gainers.map(x => x.symbol)).toEqual(['نماد-عادی']);
    expect(result.losers.map(x => x.symbol)).toEqual(['نماد-افت-عادی']);
    expect(result.anomalousMovers).toHaveLength(2);
  });

  test('does not describe share-volume flow as rial money flow', () => {
    const flow = helpers.extractMoneyFlow({
      breadthEligibleRows: 100,
      realFlow: {
        moneyFlowAvailable: false,
        rowsWithRealFlow: 90,
        totalRealBuyVolume: 1200,
        totalRealSellVolume: 900,
        netRealBuyVolume: 300,
        totalRealBuyValue: null,
        totalRealSellValue: null,
        netRealMoneyFlow: null
      }
    });
    expect(flow.unit).toBe('volume');
    expect(flow.net).toBe(300);
    expect(flow.valueAvailable).toBe(false);
    expect(flow.coveragePercent).toBe(90);
  });

  test('risk score includes breadth, index divergence, flow and RSI extension', () => {
    const closes = Array.from({ length: 22 }, (_, i) => 1000 + (i * 3) + (i % 4 === 0 ? -2 : 0));
    const risk = helpers.calculateMarketRisk(closes, {
      breadth: { total: 100, positive: 65, negative: 30, neutral: 5 },
      flow: { available: true, net: -200, gross: 1000 },
      indexChange: -0.5,
      equalChange: 0.3,
      rsi14: 82
    });
    expect(risk).not.toBeNull();
    expect(risk.components.breadthStress).toBeGreaterThan(0);
    expect(risk.components.indexDivergence).toBe(100);
    expect(risk.components.flowStress).toBe(40);
    expect(risk.components.overextension).toBe(60);
    expect(risk.availableWeight).toBe(100);
  });

  test('does not let one-symbol industries dominate sector leaders', () => {
    const result = helpers.extractSectorData({
      industries: [
        { name: 'گروه تک نمادی', changePercent: 8, symbolCount: 1 },
        { name: 'گروه گسترده اول', changePercent: 2, symbolCount: 12 },
        { name: 'گروه گسترده دوم', changePercent: 1, symbolCount: 8 },
        { name: 'گروه گسترده سوم', changePercent: 0.5, symbolCount: 5 },
        { name: 'گروه تک نمادی منفی', changePercent: -9, symbolCount: 1 },
        { name: 'گروه منفی گسترده', changePercent: -2, symbolCount: 9 }
      ]
    });
    expect(result.leaders.map(x => x.name)).not.toContain('گروه تک نمادی');
    expect(result.laggards.map(x => x.name)).toEqual(['گروه منفی گسترده']);
  });

  test('fallback breadth path remains safe when canonical counts are absent', () => {
    const result = helpers.buildBreadth({
      symbols: [
        { symbol: 'AAA', pcp: 2, volume: 100, value: 1000 },
        { symbol: 'BBB', pcp: -1, volume: 200, value: 1500 }
      ]
    });
    expect(result.total).toBe(2);
    expect(result.gainers[0].symbol).toBe('AAA');
    expect(result.losers[0].symbol).toBe('BBB');
    expect(result.volumes[0].symbol).toBe('BBB');
  });

  test('generated summary discloses exceptional moves, volume-only flow and freshness', () => {
    const summary = helpers.buildDeterministicSummary({
      overallIndex: 1000, overallChange: -5,
      equalIndex: 900, equalChange: 3,
      totalTrades: 100, totalVolume: 10000, totalValue: 20000,
      positiveStocks: 6, negativeStocks: 3, neutralStocks: 1,
      breadthCoveragePercent: 90, breadthEligibleRows: 10,
      updatedAt: '2026-12-21T06:30:00.000Z',
      topGainers: [
        { symbol: 'UP-EXTREME', pct: 45 },
        { symbol: 'UP-NORMAL', pct: 4 }
      ],
      topLosers: [
        { symbol: 'DOWN-EXTREME', pct: -55 },
        { symbol: 'DOWN-NORMAL', pct: -3 }
      ],
      topVolumes: [],
      realFlow: {
        moneyFlowAvailable: false,
        rowsWithRealFlow: 9,
        totalRealBuyVolume: 2000,
        totalRealSellVolume: 1000,
        netRealBuyVolume: 1000
      }
    });
    expect(summary).toContain('UP-EXTREME');
    expect(summary).toContain('DOWN-EXTREME');
    expect(summary).toContain('ارزش ریالی جریان حقیقی نیست');
    expect(summary).toContain('زمان ثبت آخرین snapshot');
    expect(summary).not.toContain('هوش مصنوعی');
  });

  test('derives net rial flow from value totals without mixing share volumes', () => {
    const flow = helpers.extractMoneyFlow({
      realFlow: {
        moneyFlowAvailable: true,
        totalRealBuyValue: 500,
        totalRealSellValue: 200,
        netRealMoneyFlow: null,
        totalRealBuyVolume: 9000,
        totalRealSellVolume: 4000,
        netRealBuyVolume: 5000
      }
    });
    expect(flow.unit).toBe('value');
    expect(flow.net).toBe(300);
    expect(flow.buy).toBe(500);
    expect(flow.sell).toBe(200);
  });
});\n