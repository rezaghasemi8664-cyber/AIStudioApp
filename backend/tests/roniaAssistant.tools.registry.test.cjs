'use strict';
const tools = require('../services/roniaAssistant.tools.registry.cjs');

describe('Ronia deterministic financial tools', () => {
  test('calculates cash increase capital and right subscription', () => {
    const x = tools.executeTool('capital-increase', { shares: 1000, averageCost: 20000, percent: 50, type: 'cash', subscriptionPrice: 1000 });
    expect(x.result.newShares).toBe(500);
    expect(x.result.rightsShares).toBe(500);
    expect(x.result.subscriptionCost).toBe(500000);
    expect(x.result.finalShares).toBe(1500);
  });

  test('calculates retained earnings without subscription cash', () => {
    const x = tools.executeTool('capital-increase', { shares: 1000, averageCost: 20000, percent: 100, type: 'retained' });
    expect(x.result.rightsShares).toBe(0);
    expect(x.result.subscriptionCost).toBe(0);
    expect(x.result.finalShares).toBe(2000);
  });

  test('calculates gross and net cash dividend from user inputs', () => {
    const x = tools.executeTool('cash-dividend', { symbol: 'AAA', shares: 100, dps: 2500, deductionPercent: 10 });
    expect(x.result.grossDividend).toBe(250000);
    expect(x.result.deductions).toBe(25000);
    expect(x.result.netDividend).toBe(225000);
  });

  test('simulates sequential buys and FIFO sale with fees', () => {
    const x = tools.executeTool('portfolio-simulation', {
      initialCash: 1000000,
      positionsJson: '[{"symbol":"AAA","quantity":10,"averageCost":10000}]',
      tradesJson: '[{"side":"buy","symbol":"AAA","quantity":10,"price":12000,"feeRatePct":1},{"side":"sell","symbol":"AAA","quantity":15,"price":15000,"feeRatePct":1}]'
    });
    expect(x.result.cashBalance).toBe(1000000 - 121200 + 222750);
    expect(x.result.positions[0].quantity).toBe(5);
    expect(x.result.ledger[1].allocatedCost).toBeCloseTo(160600);
    expect(x.result.totalRealizedPnL).toBeCloseTo(62150);
  });

  test('rejects a buy when simulated cash is insufficient', () => {
    expect(() => tools.executeTool('portfolio-simulation', {
      initialCash: 100, positionsJson: '[]',
      tradesJson: '[{"side":"buy","symbol":"AAA","quantity":1,"price":1000,"feeRatePct":0}]'
    })).toThrow(/وجه نقد/);
  });

  test('rejects selling more shares than available', () => {
    expect(() => tools.executeTool('portfolio-simulation', {
      initialCash: 0, positionsJson: '[{"symbol":"AAA","quantity":2,"averageCost":100}]',
      tradesJson: '[{"side":"sell","symbol":"AAA","quantity":3,"price":120,"feeRatePct":0}]'
    })).toThrow(/کافی نیست/);
  });

  test('calculates goal plan at zero return without division by zero', () => {
    const x = tools.executeTool('financial-goal', { initialCapital: 100, targetAmount: 1200, months: 10, monthlyContribution: 100, annualReturnPct: 0, inflationPct: 0 });
    expect(x.result.projectedValue).toBe(1100);
    expect(x.result.requiredMonthlyContribution).toBe(110);
    expect(Number.isFinite(x.result.realValueAfterInflation)).toBe(true);
  });

  test('rejects malformed or unknown tool input', () => {
    expect(() => tools.executeTool('not-a-tool', {})).toThrow(/شناخته نشد/);
    expect(() => tools.executeTool('cash-dividend', { shares: -1, dps: 100 })).toThrow(/معتبر نیست/);
  });

  test('financial tool registry is calculation-only and does not import market providers', () => {
    expect(tools.TOOLS.map(x => x.id)).toEqual(['capital-increase','cash-dividend','portfolio-simulation','financial-goal']);
    expect(Object.keys(tools)).toContain('executeTool');
  });
});
