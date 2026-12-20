'use strict';
const { analyzeContracts, analyzeRegime, analyzeUnderlying, inferIv, greeks } = require('../optionsMarketAnalysis.engine.cjs');

describe('options market analysis engine v2', () => {
  const market = { isStale:false, updatedAt:new Date().toISOString(), overallChange:1.1, equalChange:.7, positiveStocks:900, negativeStocks:300, neutralStocks:100 };
  function candles(direction='up') {
    const values=[];
    for(let i=0;i<30;i++) {
      const base=100+i*(direction==='up'?.55:-.55);
      values.push({close:base+(i%3===0?-.22:i%3===1?.08:.18)});
    }
    return values;
  }
  function contract(overrides={}) {
    return { l18:'ضنمونه', base_l18:'نمونه', optionKind:'call', underlyingLastPrice:116, strikePrice:115, bestAskPrice:5, bestBidPrice:4.8, date_end:'2027/03/29', tradedVolume:1200, openInterest:8000, ...overrides };
  }
  test('unknown market data fails closed', () => {
    const result=analyzeRegime(null);
    expect(result.regime).toBe('unknown');
    expect(result.allowCall).toBe(false);
    expect(result.allowPut).toBe(false);
  });
  test('classifies broad bullish market from indices and breadth', () => {
    expect(analyzeRegime(market).regime).toBe('bullish');
  });
  test('requires sufficient underlying candles', () => {
    expect(analyzeUnderlying([{close:10}]).direction).toBe('none');
  });
  test('identifies upward trend from chronological candles', () => {
    expect(analyzeUnderlying(candles('up')).direction).toBe('call');
  });
  test('identifies downward trend from chronological candles', () => {
    expect(analyzeUnderlying(candles('down')).direction).toBe('put');
  });
  test('does not create put signal only because broad market is bearish', () => {
    const bearish={...market,overallChange:-2,equalChange:-1.8,positiveStocks:100,negativeStocks:1100,neutralStocks:100};
    const result=analyzeContracts([contract({optionKind:'put'})],{market:bearish,underlyingHistories:{نمونه:candles('up')}});
    expect(result.eligibleCount).toBe(0);
    expect(result.candidates[0].reasons).toContain('جهت قرارداد با روند نماد پایه همسو نیست');
  });
  test('uses executable ask for call breakeven', () => {
    const result=analyzeContracts([contract()],{market,underlyingHistories:{نمونه:candles('up')}});
    expect(result.candidates[0].breakEvenPrice).toBe(120);
    expect(result.candidates[0].entryAsk).toBe(5);
  });
  test('rejects crossed or missing executable quotes', () => {
    const result=analyzeContracts([contract({bestAskPrice:4,bestBidPrice:5})],{market,underlyingHistories:{نمونه:candles('up')}});
    expect(result.rejectedCount).toBe(1);
    expect(result.candidates[0].status).toBe('rejected');
  });
  test('does not report profit probability without outcomes', () => {
    const result=analyzeContracts([contract()],{market,underlyingHistories:{نمونه:candles('up')}});
    expect(result.probabilityOfProfit).toBeNull();
  });
  test('estimates IV and Greeks only as model estimates', () => {
    const iv=inferIv(100,100,30,5,'call');
    expect(iv).toBeGreaterThan(0);
    const values=greeks(100,100,30,iv,'call');
    expect(values.source).toBe('implied-from-midpoint-model-estimate');
    expect(Number.isFinite(values.delta)).toBe(true);
  });
});
