'use strict';
const technical = require('../services/technical-analysis.v11.service.cjs');
const deterministic = require('../services/deterministic-stock-analysis.service.cjs');
describe('deterministic stock entry corrections', () => {
  test('selects a target consistent with the stop and minimum 1.5 reward/risk', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 100+i*.1, close: 100+i*.1, high: 102+i*.1, low: 98+i*.1, volume: 1000 }));
    const result = deterministic.buildSignals({ currentPrice: 105, indicators: { atr14: 1.5, ema20: 103 }, supportResistance: { supportZones: [{price:101,lower:100,upper:102,touches:2}], resistanceZones: [{price:110,lower:109,upper:111,touches:2}] } }, candles);
    expect(result.currentPriceTarget).toBeGreaterThan(105);
    expect(result.currentPriceRiskReward).toBeGreaterThanOrEqual(1.5);
    expect(result.entryScenarios.find(x => x.type === 'trend_continuation').riskReward).toBeGreaterThanOrEqual(1.5);
    expect(Object.keys(result.targets).length).toBeLessThanOrEqual(3);
  });
  test('recognizes a delayed retest after a breakout outside the last-three-candle window', () => {
    const spy = jest.spyOn(technical, 'supportResistance').mockReturnValue({ resistanceZones: [{price:100,lower:99,upper:101,touches:3}] });
    try {
      const candles = Array.from({length:30}, () => ({open:94,close:95,high:96,low:93,volume:1000}));
      candles[8]={open:96,close:101,high:102,low:95,volume:1200};
      for(let i=9;i<29;i++) candles[i]={open:102,close:103,high:104,low:101,volume:1100};
      candles[29]={open:100,close:101,high:102,low:99,volume:1300};
      const result=deterministic.buildSignals({currentPrice:102,indicators:{atr14:1,ema20:100,sma50:98},supportResistance:{supportZones:[],resistanceZones:[]},trend:'صعودی'},candles);
      const breakout=result.entryScenarios.find(x=>x.type==='breakout_retest');
      expect(breakout.trigger).toBe('confirmed');
      expect(breakout.riskReward).toBeGreaterThanOrEqual(1.5);
    } finally { spy.mockRestore(); }
  });
  test('keeps a confirmed continuation entry when price is not extended from EMA20', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 100+i*.1, close: 100+i*.1, high: 102+i*.1, low: 98+i*.1, volume: 1000 }));
    const result = deterministic.buildSignals({
      currentPrice: 105,
      trend: 'صعودی',
      indicators: { atr14: 1.5, ema20: 103, sma50: 101 },
      supportResistance: { supportZones: [], resistanceZones: [] },
    }, candles);
    const continuation = result.entryScenarios.find(x => x.type === 'trend_continuation');
    expect(continuation.trigger).toBe('confirmed');
    expect(continuation.reason).toContain('۲٫۲۵ ATR');
  });
  test('allows a healthy continuation up to the calibrated 2.25 ATR extension', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 100+i*.1, close: 100+i*.1, high: 102+i*.1, low: 98+i*.1, volume: 1000 }));
    const result = deterministic.buildSignals({
      currentPrice: 106.25,
      trend: 'صعودی',
      indicators: { atr14: 1.5, ema20: 103, sma50: 101 },
      supportResistance: { supportZones: [], resistanceZones: [] },
    }, candles);
    const continuation = result.entryScenarios.find(x => x.type === 'trend_continuation');
    expect(continuation.trigger).toBe('confirmed');
    expect(continuation.reason).toContain('۲٫۲۵ ATR');
  });
  test('waits for a pullback instead of chasing a continuation more than 2.25 ATR above EMA20', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 100+i*.1, close: 100+i*.1, high: 102+i*.1, low: 98+i*.1, volume: 1000 }));
    const result = deterministic.buildSignals({
      currentPrice: 112,
      trend: 'صعودی',
      indicators: { atr14: 1.5, ema20: 103, sma50: 101 },
      supportResistance: { supportZones: [], resistanceZones: [] },
    }, candles);
    const continuation = result.entryScenarios.find(x => x.type === 'trend_continuation');
    expect(continuation.trigger).not.toBe('confirmed');
    expect(continuation.reason).toContain('اصلاح کم‌عمق');
  });
  test('blocks entry when severe overbought and volatility risks occur together', () => {
    const result=deterministic.buildEntryRiskAssessment({currentPriceRiskReward:1.6,entryStatus:'in_zone',entryScenarios:[{eligible:true,riskReward:1.6,title:'ادامه روند',trigger:'confirmed'}],rsi:82,atrPercent:6.4});
    expect(result.level).toBe('زیاد');
    expect(result.blocksEntry).toBe(true);
    expect(result.blockingReasons.length).toBeGreaterThan(0);
    expect(result.reasons.some(x=>x.title==='اشباع خرید شدید')).toBe(true);
    expect(result.reasons.some(x=>x.title==='نوسان‌پذیری روزانه بالا')).toBe(true);
  });
  test('treats a single elevated RSI reading as a warning, not an automatic veto', () => {
    const result=deterministic.buildEntryRiskAssessment({currentPriceRiskReward:1.6,entryStatus:'in_zone',entryScenarios:[{eligible:true,riskReward:1.6,title:'ادامه روند',trigger:'confirmed'}],rsi:82,atrPercent:4.5});
    expect(result.level).toBe('زیاد');
    expect(result.blocksEntry).toBe(false);
  });
  test('blocks an extreme RSI reading even without a second severe factor', () => {
    const result=deterministic.buildEntryRiskAssessment({currentPriceRiskReward:1.6,entryStatus:'in_zone',entryScenarios:[{eligible:true,riskReward:1.6,title:'ادامه روند',trigger:'confirmed'}],rsi:86,atrPercent:3.5});
    expect(result.blocksEntry).toBe(true);
  });
  test('labels live quote separately from the last completed candle close', () => {
    const explanation=deterministic.buildAdvancedTechnicalExplanation({indicators:{sma20:98,atr14:2}},[{close:100}],120);
    expect(explanation).toContain('قیمت جاری بازار: ۱۲۰');
    expect(explanation).toContain('آخرین قیمت پایانی کندل معتبر: ۱۰۰');
    expect(explanation).toContain('قیمت پایانی کندل بالاتر از میانگین است');
  });

  test('uses the completed Tehran session candle for analysis only after market close', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 9, 22 + i)).toISOString().slice(0, 10),
      open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000
    }));
    const market = {
      dailyCandle: { date: '2026-12-21', open: 120, high: 125, low: 118, close: 124, volume: 1500 },
      closingPrice: 123, lastTradedPrice: 125, currentPrice: 125, tradedVolume: 1500
    };
    const afterClose = new Date('2026-12-21T09:15:00.000Z'); // 12:45 Tehran
    const beforeClose = new Date('2026-12-21T08:45:00.000Z'); // 12:15 Tehran
    const completed = deterministic.buildCompletedAnalysisCandles(candles, market, afterClose);
    expect(completed.at(-1).close).toBe(123);
    expect(completed.at(-1).last).toBe(125);
    expect(deterministic.buildCompletedAnalysisCandles(candles, market, beforeClose)).toHaveLength(candles.length);
  });


  test('prefers the persisted current-session MarketDaily candle over a stale live quote date', () => {
    const data = deterministic.buildMarketData({
      candles: [{ date: '2026-12-20', open: 100, high: 105, low: 98, close: 102, volume: 1000 }],
      currentSessionCandle: {
        date: '2026-12-21', open: 110, high: 126, low: 108, close: 123, volume: 2500, value: 300000
      },
      market: {
        date: '2026-12-20', lastPrice: 125, closingPrice: 120,
        open: 100, high: 105, low: 98, tradedVolume: 1000
      },
      fetchedAt: '2026-12-21T10:00:00.000Z'
    });
    expect(data.dailyCandle.date).toBe('2026-12-21');
    expect(data.dailySummary.date).toBe('2026-12-21');
    expect(data.closingPrice).toBe(123);
    expect(data.dailySummary.closingPrice).toBe(123);
    expect(data.dailySummary.openingPrice).toBe(110);
    expect(data.dailySummary.high).toBe(126);
    expect(data.dailySummary.low).toBe(108);
    expect(data.lastTradedPrice).toBe(125);
    expect(data.dailyCandles.at(-1).close).toBe(123);
  });

  test('does not append a candle from another Tehran date or invalid OHLC', () => {
    const candles = [{ date: '2026-12-20', open: 100, high: 102, low: 99, close: 101, volume: 1000 }];
    const afterClose = new Date('2026-12-21T09:15:00.000Z');
    expect(deterministic.buildCompletedAnalysisCandles(candles, {
      dailyCandle: { date: '2026-12-20', open: 120, high: 125, low: 118, volume: 1500 },
      closingPrice: 123, tradedVolume: 1500
    }, afterClose)).toHaveLength(1);
    expect(deterministic.buildCompletedAnalysisCandles(candles, {
      dailyCandle: { date: '2026-12-21', open: 120, high: 119, low: 118, volume: 1500 },
      closingPrice: 123, tradedVolume: 1500
    }, afterClose)).toHaveLength(1);
  });

  test('does not confirm continuation on a green candle below the prior close', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 100+i*.1, close: 100+i*.1, high: 102+i*.1, low: 98+i*.1, volume: 1000 }));
    candles[58] = { open: 105, close: 106, high: 107, low: 104, volume: 1000 };
    candles[59] = { open: 104, close: 105, high: 106, low: 103, volume: 1000 };
    const result = deterministic.buildSignals({
      currentPrice: 105.5, trend: 'صعودی',
      indicators: { atr14: 2, ema20: 103, sma50: 101 },
      supportResistance: { supportZones: [], resistanceZones: [] }
    }, candles);
    expect(candles.at(-1).close).toBeGreaterThan(candles.at(-1).open);
    expect(candles.at(-1).close).toBeLessThan(candles.at(-2).close);
    expect(result.entryScenarios.find(x => x.type === 'trend_continuation').trigger).not.toBe('confirmed');
  });

  test('allows a Fملی-style continuation only after the completed close reclaims the prior close', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 28000+i*10, close: 28000+i*10, high: 28200+i*10, low: 27900+i*10, volume: 1000 }));
    candles[58] = { open: 29550, close: 29330, high: 29600, low: 29200, volume: 1000 };
    candles[59] = { open: 28540, close: 29830, high: 30200, low: 28480, volume: 945000000 };
    const result = deterministic.buildSignals({
      currentPrice: 30200, trend: 'صعودی',
      indicators: { atr14: 1063.57, ema20: 28451, sma50: 28393 },
      supportResistance: { supportZones: [], resistanceZones: [] }
    }, candles);
    const continuation = result.entryScenarios.find(x => x.type === 'trend_continuation');
    expect(continuation.trigger).toBe('confirmed');
    expect(continuation.riskReward).toBeGreaterThanOrEqual(1.5);
    expect(continuation.entryAllowed).toBe(true);
  });

  test('keeps a Shapna-style green candle below the prior close in wait state', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({ open: 14000+i*10, close: 14000+i*10, high: 14200+i*10, low: 13900+i*10, volume: 1000 }));
    candles[58] = { open: 16080, close: 15790, high: 16100, low: 15780, volume: 1000 };
    candles[59] = { open: 15320, close: 15390, high: 15420, low: 15320, volume: 1064000000 };
    const result = deterministic.buildSignals({
      currentPrice: 15440, trend: 'صعودی',
      indicators: { atr14: 518.57, ema20: 14861, sma50: 13517 },
      supportResistance: { supportZones: [], resistanceZones: [] }
    }, candles);
    const continuation = result.entryScenarios.find(x => x.type === 'trend_continuation');
    expect(candles.at(-1).close).toBeGreaterThan(candles.at(-1).open);
    expect(candles.at(-1).close).toBeLessThan(candles.at(-2).close);
    expect(continuation.trigger).not.toBe('confirmed');
    expect(continuation.entryAllowed).toBe(false);
  });

  test('shows numeric planned breakout levels while resistance is still waiting to break', () => {
    const spy = jest.spyOn(technical, 'supportResistance').mockReturnValue({
      resistanceZones: [{ price: 110, lower: 109, upper: 111, touches: 2, lastIndex: 10, confirmed: true }]
    });
    try {
      const candles = Array.from({ length: 30 }, () => ({ open: 104, close: 105, high: 107, low: 103, volume: 1000 }));
      const result = deterministic.buildSignals({
        currentPrice: 105, trend: 'صعودی',
        indicators: { atr14: 2, ema20: 103, sma50: 101 },
        supportResistance: { supportZones: [], resistanceZones: [] }
      }, candles);
      const breakout = result.entryScenarios.find(x => x.type === 'breakout_retest');
      expect(breakout.trigger).toBe('wait_for_breakout');
      expect(breakout.entryPrice).toBeGreaterThan(110);
      expect(breakout.stopLoss).toBeLessThan(breakout.entryPrice);
      expect(breakout.targetPrice).toBeGreaterThan(breakout.entryPrice);
      expect(breakout.entryAllowed).toBe(false);
      expect(breakout.reason).toContain('قیمت ورود برنامه‌ریزی‌شده');
    } finally { spy.mockRestore(); }
  });

  test('retains a historical resistance even after reference price has moved above it', () => {
    const candles = Array.from({ length: 12 }, (_, i) => ({
      open: 112, close: 113, high: i === 5 ? 110 : 108, low: 106, volume: 1000
    }));
    const result = technical.supportResistance(candles, 60, { includeHistoricalResistance: true });
    expect(result.resistanceZones.some(zone => zone.price === 110)).toBe(true);
  });

  test('does not use a distant already-broken resistance as the current breakout entry', () => {
    const spy = jest.spyOn(technical, 'supportResistance').mockReturnValue({
      resistanceZones: [
        { price: 100, lower: 99, upper: 101, touches: 3, lastIndex: 5, confirmed: true },
        { price: 120, lower: 119, upper: 121, touches: 2, lastIndex: 15, confirmed: true }
      ]
    });
    try {
      const candles = Array.from({ length: 30 }, (_, i) => ({
        open: i < 11 ? 94 : 100,
        close: i < 11 ? 95 : 101,
        high: i < 11 ? 97 : 103,
        low: i < 11 ? 93 : 99,
        volume: 1000
      }));
      candles[10] = { open: 99, close: 101, high: 102, low: 98, volume: 1000 };
      candles[29] = { open: 114, close: 115, high: 116, low: 113, volume: 1000 };
      const result = deterministic.buildSignals({
        currentPrice: 115,
        trend: 'صعودی',
        indicators: { atr14: 5, ema20: 110, sma50: 105 },
        supportResistance: { supportZones: [], resistanceZones: [] }
      }, candles);
      const breakout = result.entryScenarios.find(x => x.type === 'breakout_retest');
      expect(breakout.entryPrice).toBeGreaterThan(120);
      expect(breakout.entryPrice).toBeGreaterThan(115);
      expect(breakout.trigger).toBe('wait_for_breakout');
    } finally {
      spy.mockRestore();
    }
  });
  test('distinguishes a confirmed but extended historical breakout from a missing resistance', () => {
    const spy = jest.spyOn(technical, 'supportResistance').mockReturnValue({
      resistanceZones: [{ price: 100, lower: 99, upper: 101, touches: 3, lastIndex: 2, confirmed: true }]
    });
    try {
      const candles = Array.from({ length: 30 }, (_, i) => ({
        date: `2026-11-${String(i + 1).padStart(2, '0')}`,
        open: i < 8 ? 94 : 108, close: i < 8 ? 95 : 110,
        high: i < 8 ? 97 : 112, low: i < 8 ? 93 : 107, volume: 1000
      }));
      candles[8] = { date: '2026-11-09', open: 99, close: 101, high: 102, low: 98, volume: 1200 };
      candles[29] = { date: '2026-11-30', open: 129, close: 130, high: 132, low: 128, volume: 1400 };
      const result = deterministic.buildSignals({
        currentPrice: 130, trend: 'صعودی',
        indicators: { atr14: 5, ema20: 115, sma50: 105 },
        supportResistance: { supportZones: [], resistanceZones: [] }
      }, candles);
      const breakout = result.entryScenarios.find(x => x.type === 'breakout_retest');
      expect(breakout.breakoutStatus).toBe('broken_but_away_from_retest_zone');
      expect(breakout.trigger).toBe('wait_for_pullback');
      expect(breakout.breakoutLevel).toBe(100);
      expect(breakout.breakoutDistanceAtr).toBeGreaterThan(1.25);
      expect(breakout.entryAllowed).toBe(false);
      expect(breakout.reason).toContain('قبلاً شکسته');
    } finally { spy.mockRestore(); }
  });

  test('labels a fresh close above resistance as awaiting breakout confirmation', () => {
    const spy = jest.spyOn(technical, 'supportResistance').mockReturnValue({
      resistanceZones: [{ price: 110, lower: 109, upper: 111, touches: 2, lastIndex: 5, confirmed: true }]
    });
    try {
      const candles = Array.from({ length: 30 }, () => ({ open: 104, close: 105, high: 107, low: 103, volume: 1000 }));
      candles[28] = { open: 106, close: 108, high: 109, low: 105, volume: 1000 };
      candles[29] = { open: 109, close: 112, high: 113, low: 108, volume: 1200 };
      const result = deterministic.buildSignals({
        currentPrice: 112, trend: 'صعودی',
        indicators: { atr14: 2, ema20: 108, sma50: 104 },
        supportResistance: { supportZones: [], resistanceZones: [] }
      }, candles);
      const breakout = result.entryScenarios.find(x => x.type === 'breakout_retest');
      expect(breakout.breakoutStatus).toBe('awaiting_breakout_confirmation');
      expect(breakout.trigger).toBe('wait_for_breakout_confirmation');
      expect(breakout.entryAllowed).toBe(false);
    } finally { spy.mockRestore(); }
  });

  test('distinguishes a retest touch from a confirmed bullish retest', () => {
    const spy = jest.spyOn(technical, 'supportResistance').mockReturnValue({
      resistanceZones: [{ price: 100, lower: 99, upper: 101, touches: 3, lastIndex: 2, confirmed: true }]
    });
    try {
      const candles = Array.from({ length: 30 }, (_, i) => ({
        open: i < 8 ? 94 : 102, close: i < 8 ? 95 : 103,
        high: i < 8 ? 97 : 105, low: i < 8 ? 93 : 101, volume: 1000
      }));
      candles[8] = { open: 99, close: 101, high: 102, low: 98, volume: 1200 };
      candles[29] = { open: 102, close: 101, high: 103, low: 100, volume: 1100 };
      const result = deterministic.buildSignals({
        currentPrice: 101, trend: 'صعودی',
        indicators: { atr14: 1, ema20: 100, sma50: 98 },
        supportResistance: { supportZones: [], resistanceZones: [] }
      }, candles);
      const breakout = result.entryScenarios.find(x => x.type === 'breakout_retest');
      expect(breakout.breakoutStatus).toBe('retest_detected_awaiting_reaction');
      expect(breakout.trigger).toBe('wait_for_retest_reaction');
      expect(breakout.retestDetected).toBe(true);
      expect(breakout.retestConfirmed).toBe(false);
      expect(breakout.entryAllowed).toBe(false);
    } finally { spy.mockRestore(); }
  });

});
