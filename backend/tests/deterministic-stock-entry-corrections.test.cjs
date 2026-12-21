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
});
