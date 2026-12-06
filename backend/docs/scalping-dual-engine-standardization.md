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


## Historical backtesting deferred
- Historical backtesting (including walk-forward simulation) is outside the scope of this implementation and is deferred; it is not a prerequisite for merging this PR.
- No 180-day per-symbol snapshot archive, new database table, schema change, or additional historical data-collection job is required or introduced for this release.
- The current engines use the existing daily history, live market snapshots, and existing broad-market index snapshots according to their documented confirmation rules. Their automated tests validate software behavior, not trading profitability.
- After activation, evaluate actual signal outcomes using lightweight operational monitoring of emitted opportunities and their target/stop outcomes. Do not present this monitoring as a historical backtest or a guarantee of future performance.
- Any future decision to add persistent historical capture or a formal backtest must be scoped and approved separately, including retention, database/storage impact, and execution assumptions.



## Engine-specific price levels and diagnostics
- Setup detection now runs before price-level construction; the detector confirms the pattern independently and the corresponding engine then builds its own executable risk plan.
- Intraday levels use the latest three validated market snapshots as the short-window price structure. Entry and target must remain inside the current legal daily band; locked upper-limit order books and insufficient snapshot range fail closed. The required target is at least 1.5 times the planned risk and is not accepted if the remaining legal band cannot accommodate it.
- Swing levels use completed daily candles, 14-session ATR, and the preceding multi-session support structure. The entry must be inside today's legal band and must not be locked at the upper limit. The stop is structure/ATR based and the target is two ATR above entry; the future multi-session target is deliberately not capped by today's daily upper price limit.
- Workers now report counts for history, volume baseline, confirmed setup, valid levels, relative strength, score, reward/risk, accepted opportunities, and per-reason rejections. These are operational diagnostics, not performance or profitability claims.
- Minimum score 75, minimum reward/risk 1.5, conservative confirmation, and the no-short SELL policy remain unchanged. No Prisma schema or database changes are introduced.
