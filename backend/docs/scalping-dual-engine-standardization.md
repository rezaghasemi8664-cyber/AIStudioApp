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

## Live integration boundary
- Intraday and Swing are connected to the central market worker and persist independently under `scalping:intraday:` and `scalping:swing:` namespaces.
- The legacy opportunity generator is no longer invoked by the live worker; legacy rows are excluded from the dual-engine API response.
- Both engines read only completed daily candles (`date < marketDate`). The current session's unfinished daily candle is excluded from technical levels, indicators, and setup confirmation.
- Intraday confirmation uses at least three fresh sequential market snapshots. It does not use or claim to use five-minute candles.
- Relative strength is now calculated as the symbol return minus the broad-market index return over aligned dates: current session versus the prior session for Intraday, and 20 completed sessions for Swing.
- The index series is read from the existing `MarketIndexIntradaySnapshot` table (last snapshot per trading date). Intraday also rejects a benchmark snapshot older than five minutes. A BUY signal requires valid, positive broad-market relative strength. Missing, zero, or negative relative strength blocks entry; it is not merely a zero-point score. No estimate is substituted. This is broad-market-relative strength, not sector-relative strength.
- The worker loads one bounded batch of at most 3,000 index snapshots per run and shares it with both engines. No database schema change is required.

Remaining production-readiness work:
1. Add sector-relative returns only if reliable historical sector-index data becomes available; the current relative-strength component is broad-market-relative.
2. Add walk-forward backtests with fees, slippage, legal price bands, and conservative same-candle stop/target ambiguity handling.
3. Validate signal quality and execution feasibility over real market sessions.
4. Monitor the bounded in-memory Intraday snapshot history; after process restart it must collect three fresh snapshots before signaling.
5. Keep SELL as an exit/reduce-risk reference, never a short-sale instruction.

This implementation is not a claim of profitability or completed live-market validation.


## مرحله تشخیص الگوهای مستقل (PR #316)
- ماژول `scalping-setup-detectors.service.cjs` الگوهای Intraday و Swing را جداگانه تشخیص می‌دهد و در نبود داده کافی fail-closed عمل می‌کند.
- Intraday به حداقل سه snapshot زمان‌دار، تازه (حداکثر ۱۵۰ ثانیه از آخرین snapshot) و دارای جریان حقیقی مثبت نیاز دارد؛ یک ردیف AllSymbols به‌تنهایی تأیید محسوب نمی‌شود.
- Swing به حداقل ۵۰ کندل روزانه معتبر و سطوح قیمت معتبر نیاز دارد؛ شکست مقاومت علاوه بر بسته‌شدن بالای مقاومت به حجم حداقل ۱٫۵ برابر میانگین نیاز دارد.
- این ماژول از طریق تاریخچه محدود Snapshotهای بازار به Worker مرکزی متصل است؛ این مسیر از کندل ۵ دقیقه‌ای استفاده نمی‌کند.
- تشخیص الگو فقط setup تأییدشده می‌سازد؛ ارزیابی نهایی امتیاز و نسبت سود به زیان همچنان بر عهده موتورهای مستقل است.


## تاریخچه Snapshotهای Intraday (مرحله بعدی)
- Worker پس از فعال‌سازی موفق Snapshot مرکزی، فقط در زمان بازبودن بازار تاریخچه سبک Snapshotها را برای موتور نوسان‌گیری ثبت می‌کند.
- داده ذخیره‌شده در حافظه فرایند محدود به نماد، زمان، آخرین قیمت و نسبت خالص جریان پول حقیقی است؛ حداکثر ۶ رکورد برای هر نماد و ۲۵۰۰ نماد نگهداری می‌شود.
- رکوردهای فاقد قیمت یا داده معتبر خرید/فروش حقیقی و timestamp تکراری رد می‌شوند. تاریخچه در تغییر روز معاملاتی تهران پاک می‌شود.
- این پیاده‌سازی عمداً بدون DB/schema است و پس از restart فرایند پاک می‌شود؛ بنابراین پس از restart تا جمع‌آوری سه Snapshot معتبر، موتور Intraday باید سیگنال ندهد.
- تاریخچه حافظه‌ای بین چند process/سرور مشترک نیست؛ Worker فقط روی PM2 instance صفر اجرا می‌شود. در معماری چند worker یا چند سرور، این محدودیت باید قبل از گسترش حل شود.
- تاریخچه Snapshot منبع تأیید Detector روزانه است و Worker فرصت‌های تأییدشده را در namespace مستقل ذخیره می‌کند.


## جداسازی چرخه عمر فرصت‌ها
- ماژول `scalping-opportunity-lifecycle.service.cjs` نام‌گذاری پایدار و namespace مجزا برای فرصت‌های دو موتور ایجاد می‌کند: `scalping:intraday:` و `scalping:swing:`.
- شرط انقضای فرصت‌ها با `buildEngineActiveWhere` فقط ACTIVEهای موتور انتخاب‌شده و همان روز معاملاتی را هدف می‌گیرد؛ انقضای سراسری ممنوع است.
- هویت فرصت شامل نماد، روز معاملاتی و strategyName موتور/الگو/نسخه است تا دو موتور بتوانند برای یک نماد فرصت مستقل داشته باشند.
- این helper در Worker و API برای جداسازی فرصت‌های دو موتور استفاده می‌شود؛ رکوردهای قدیمی legacy از پاسخ API موتورهای جدید حذف می‌شوند.


## اتصال آزمایشی موتور Swing به Worker
- موتور Swing پس از تکمیل اسکن مستقل، فقط برای حداکثر ۱۰۰ نماد نقدشونده، تاریخچه روزانه موجود در `MarketDaily` را می‌خواند؛ واکشی per-symbol از BRS در این مسیر انجام نمی‌شود.
- حداقل ۵۰ کندل معتبر لازم است. میانگین حجم ۲۰ روز کامل قبلی برای سنجش حجم نسبی استفاده می‌شود.
- Detector و موتور امتیازدهی مستقل، تأیید الگو، امتیاز حداقل ۷۵ و نسبت سود به زیان حداقل ۱٫۵ را کنترل می‌کنند.
- نام‌گذاری ذخیره‌سازی `scalping:swing:<pattern>:v1` است. انقضا فقط روی namespace موتور Swing و همان روز انجام می‌شود.
- ذخیره‌سازی پس از پایان موفق اسکن و در یک transaction انجام می‌شود؛ خطای خواندن تاریخچه پیش از انقضا متوقف می‌شود.
- موتور قدیمی در مسیر زنده فراخوانی نمی‌شود. موتور Swing فقط در زمان بازار باز اجرا می‌شود.
- سقف ۱۰۰ نماد برای محدودکردن بار دیتابیس است و فرصت‌های خارج از این رتبه نقدشوندگی در این نسخه ارزیابی نمی‌شوند.


## اتصال موتور Intraday به Worker
- موتور Intraday فقط وقتی اجرا می‌شود که بازار طبق تقویم و وضعیت معتبر بازار باز باشد.
- ابتدا تاریخچه Snapshot در حافظه فرایند بررسی می‌شود؛ حداقل سه Snapshot تازه و متوالی در پنجره حداکثر ۶ دقیقه لازم است. پس از این فیلتر، فقط ۱۰۰ نماد نقدشونده اول برای خواندن تاریخچه روزانه بررسی می‌شوند.
- برای سطوح حمایت/مقاومت و ATR از حداقل ۱۵ کندل معتبر `MarketDaily` استفاده می‌شود؛ Snapshotها تأیید توالی قیمت و جریان حقیقی را فراهم می‌کنند، نه کندل ۵ دقیقه‌ای.
- جریان حقیقی مثبت در هر سه Snapshot، تأیید الگو، امتیاز حداقل ۷۵ و نسبت سود به زیان حداقل ۱٫۵ برای BUY الزامی است.
- نام‌گذاری ذخیره‌سازی `scalping:intraday:<pattern>:v1` است. انقضا فقط روی namespace موتور Intraday و پس از تکمیل موفق اسکن انجام می‌شود.
- تاریخچه Snapshot در حافظه همان فرایند است؛ پس از راه‌اندازی مجدد PM2 سه Snapshot تازه باید دوباره جمع‌آوری شوند. این موتور در این نسخه به تاریخچه کندل ۵ دقیقه‌ای دسترسی ندارد و چنین دقتی ادعا نمی‌شود.


## Backtest readiness audit (December 2026)
A faithful historical backtest is currently blocked by missing point-in-time market data. Do not report proxy results as strategy backtest results.

### Existing data coverage
- `MarketDaily` contains daily OHLC, volume, value and optional trade count. It does not contain historical real-person buy/sell volume, point-in-time order-book depth, or historical legal price bands.
- `MarketIndexIntradaySnapshot` contains timestamped broad-market index snapshots and can support historical benchmark returns where date coverage is sufficient.
- `MarketSymbolCurrent` is a current-state table, not a point-in-time history table; its real buy/sell volumes cannot be used to reconstruct historical sessions.
- Intraday per-symbol confirmation snapshots are held in process memory only. They are lost on process restart and are not available as a historical series for backtesting.
- No historical order-book/queue series was found in the inspected Prisma schema. Therefore queue position, executable fills, and price-limit lock behavior cannot be reconstructed faithfully.

### Consequences
- Swing cannot yet be backtested faithfully because its historical real-money-flow filter and historical point-in-time inputs are absent, even though daily OHLCV history exists.
- Intraday cannot yet be backtested because its sequential per-symbol snapshots, historical order-book state, and point-in-time price-band context are not persisted.
- A daily-OHLC-only simulation would be a separate price-pattern research experiment, not a backtest of the current production signal rules. It must not be used to claim live-engine profitability.
- Historical index snapshots alone do not fill the missing per-symbol data.

### Minimum data required before a valid backtest
1. For both engines: immutable, timestamped per-symbol snapshots containing last/close price, volume/value/trade count, real buy/sell volume, market date, capture timestamp, and data-quality/source markers.
2. For Intraday: preserve at least the same cadence used by live confirmation (approximately two minutes), plus timestamped best bid/ask and available depth, legal price bands, and explicit market-session state.
3. For Swing: retain end-of-session per-symbol flow and liquidity fields, aligned with completed daily OHLCV candles and the broad-market benchmark.
4. Define retention, deduplication, late/out-of-order handling, Tehran market-date boundaries, and missing-data rules before collection begins.
5. Backtest execution must apply actual historical price bands, fees, slippage assumptions, unfilled/partial orders, and conservative same-bar stop/target ambiguity handling. Use chronological walk-forward splits; never tune on the final evaluation period.

No database schema or production data collection changes are included in this PR. Persisting the required history needs explicit approval because it introduces storage, retention, and operational load.
