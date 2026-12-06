# Conservative dual-engine scalping standardization

## Policy
- Risk profile: conservative.
- Entry: confirmed setups only.
- Exit: explicit target and stop-loss; no trailing-stop policy in this version.
- Minimum composite score: 75/100.
- Minimum gross reward/risk: 1.5.
- The engines are deterministic; no language model or AI inference is used.

## Independent engines
### Intraday
Weights: momentum 15, volume 20, real-money flow 20, relative strength 5, technical setup 15, liquidity 15, entry quality 10.

The engine requires a confirmed setup supplied by the caller, positive real-money flow, positive price momentum, valid market data, and an executable entry plan.

### Swing
Weights: trend/momentum 25, volume 15, real-money flow 10, relative strength 15, technical setup 20, liquidity 5, entry quality 10.

The engine requires at least 50 valid daily candles, EMA20 above EMA50, the latest close above EMA20, a technically acceptable RSI14 range, a confirmed setup, and a valid entry plan.

## Shared calculations
- EMA uses the standard smoothing factor 2 / (period + 1).
- RSI uses Wilder smoothing.
- ATR uses true range and a 14-session period by default.
- Reward/risk for BUY is (target - entry) / (entry - stop).
- Missing or invalid inputs fail closed; they are not replaced with synthetic values.

## Important integration boundary
The new strategy-engine service is a pure, deterministic calculation module. It does not fetch market data, persist opportunities, change database schemas, or publish signals. It is intentionally not wired into the live market worker in this foundational change.

Before enabling it in production, a follow-up change must:
1. Supply reliable daily history and comparable market/industry returns.
2. Generate and confirm the three approved setup patterns independently for each engine.
3. Enforce the 1.5 reward/risk rule in executable price-level generation.
4. Persist engine identity and pattern identity without overwriting the other engine's active opportunities.
5. Keep SELL as an exit/reduce-risk reference, never a short-sale instruction.
6. Add walk-forward backtests with fees, slippage, legal price bands, and conservative same-candle stop/target ambiguity handling.
7. Update the UI to distinguish engine, pattern, entry state, and exit levels.

This change is a foundation, not a claim that either live engine is production ready or profitable.
