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
3. Enforce the shared 1.5 reward/risk minimum in every BUY entry and SELL exit-reference path; the legacy price-level generator now rejects lower ratios.
4. Persist engine identity and pattern identity without overwriting the other engine's active opportunities.
5. Keep SELL as an exit/reduce-risk reference, never a short-sale instruction.
6. Add walk-forward backtests with fees, slippage, legal price bands, and conservative same-candle stop/target ambiguity handling.
7. Update the UI to distinguish engine, pattern, entry state, and exit levels.

The daily-history loader now requests up to 60 sessions and backfills until at least 50 valid candles are available, matching the swing engine's minimum history requirement. Missing numeric inputs remain missing (rather than being coerced from null to zero). The price-level generator applies the same 1.5 minimum to every actionable path.

This change remains a foundation, not a claim that either live engine is production ready or profitable. Live worker/UI integration, independent persistence, setup confirmation, and walk-forward backtests remain gated follow-up work.


## مرحله تشخیص الگوهای مستقل (PR #316)
- ماژول `scalping-setup-detectors.service.cjs` الگوهای Intraday و Swing را جداگانه تشخیص می‌دهد و در نبود داده کافی fail-closed عمل می‌کند.
- Intraday به حداقل سه snapshot زمان‌دار، تازه (حداکثر ۱۵۰ ثانیه از آخرین snapshot) و دارای جریان حقیقی مثبت نیاز دارد؛ یک ردیف AllSymbols به‌تنهایی تأیید محسوب نمی‌شود.
- Swing به حداقل ۵۰ کندل روزانه معتبر و سطوح قیمت معتبر نیاز دارد؛ شکست مقاومت علاوه بر بسته‌شدن بالای مقاومت به حجم حداقل ۱٫۵ برابر میانگین نیاز دارد.
- این ماژول هنوز به worker زنده متصل نیست. تا زمانی که منبع مرکزی و کم‌هزینه‌ای برای تاریخچه snapshotهای intraday فراهم و تست یکپارچه نشود، فعال‌سازی Intraday در production ممنوع است.
- تشخیص الگو فقط setup تأییدشده می‌سازد؛ ارزیابی نهایی امتیاز و نسبت سود به زیان همچنان بر عهده موتورهای مستقل است.


## تاریخچه Snapshotهای Intraday (مرحله بعدی)
- Worker پس از فعال‌سازی موفق Snapshot مرکزی، فقط در زمان بازبودن بازار تاریخچه سبک Snapshotها را برای موتور نوسان‌گیری ثبت می‌کند.
- داده ذخیره‌شده در حافظه فرایند محدود به نماد، زمان، آخرین قیمت و نسبت خالص جریان پول حقیقی است؛ حداکثر ۶ رکورد برای هر نماد و ۲۵۰۰ نماد نگهداری می‌شود.
- رکوردهای فاقد قیمت یا داده معتبر خرید/فروش حقیقی و timestamp تکراری رد می‌شوند. تاریخچه در تغییر روز معاملاتی تهران پاک می‌شود.
- این پیاده‌سازی عمداً بدون DB/schema است و پس از restart فرایند پاک می‌شود؛ بنابراین پس از restart تا جمع‌آوری سه Snapshot معتبر، موتور Intraday باید سیگنال ندهد.
- تاریخچه حافظه‌ای بین چند process/سرور مشترک نیست؛ Worker فقط روی PM2 instance صفر اجرا می‌شود. در معماری چند worker یا چند سرور، این محدودیت باید قبل از گسترش حل شود.
- این مرحله فقط منبع داده را ایجاد می‌کند؛ هنوز detectorها و موتورهای مستقل به مسیر ذخیره/انتشار فرصت‌های زنده متصل نشده‌اند.


## جداسازی چرخه عمر فرصت‌ها
- ماژول `scalping-opportunity-lifecycle.service.cjs` نام‌گذاری پایدار و namespace مجزا برای فرصت‌های دو موتور ایجاد می‌کند: `scalping:intraday:` و `scalping:swing:`.
- شرط انقضای فرصت‌ها با `buildEngineActiveWhere` فقط ACTIVEهای موتور انتخاب‌شده و همان روز معاملاتی را هدف می‌گیرد؛ انقضای سراسری ممنوع است.
- هویت فرصت شامل نماد، روز معاملاتی و strategyName موتور/الگو/نسخه است تا دو موتور بتوانند برای یک نماد فرصت مستقل داشته باشند.
- این helper هنوز در مسیر فعلی Worker و API جایگزین نشده است؛ اتصال زنده باید همراه با مهاجرت/سازگاری خواندن رکوردهای قدیمی و تست مسیر end-to-end انجام شود. تا آن زمان مسیر legacy دست‌نخورده باقی می‌ماند.


## اتصال آزمایشی موتور Swing به Worker
- موتور Swing پس از تکمیل اسکن مستقل، فقط برای حداکثر ۱۰۰ نماد نقدشونده، تاریخچه روزانه موجود در `MarketDaily` را می‌خواند؛ واکشی per-symbol از BRS در این مسیر انجام نمی‌شود.
- حداقل ۵۰ کندل معتبر لازم است. میانگین حجم ۲۰ روز کامل قبلی برای سنجش حجم نسبی استفاده می‌شود.
- Detector و موتور امتیازدهی مستقل، تأیید الگو، امتیاز حداقل ۷۵ و نسبت سود به زیان حداقل ۱٫۵ را کنترل می‌کنند.
- نام‌گذاری ذخیره‌سازی `scalping:swing:<pattern>:v1` است. انقضا فقط روی namespace موتور Swing و همان روز انجام می‌شود.
- ذخیره‌سازی پس از پایان موفق اسکن و در یک transaction انجام می‌شود؛ خطای خواندن تاریخچه پیش از انقضا متوقف می‌شود.
- موتور قدیمی دیگر فرصت‌های دارای namespace جدید `scalping:` را منقضی نمی‌کند. موتور Swing فقط در زمان بازار باز فراخوانی می‌شود.
- سقف ۱۰۰ نماد برای محدودکردن بار دیتابیس است و فرصت‌های خارج از این رتبه نقدشوندگی در این نسخه ارزیابی نمی‌شوند.


## اتصال موتور Intraday به Worker
- موتور Intraday فقط وقتی اجرا می‌شود که بازار طبق تقویم و وضعیت معتبر بازار باز باشد.
- ابتدا تاریخچه Snapshot در حافظه فرایند بررسی می‌شود؛ حداقل سه Snapshot تازه و متوالی در پنجره حداکثر ۶ دقیقه لازم است. پس از این فیلتر، فقط ۱۰۰ نماد نقدشونده اول برای خواندن تاریخچه روزانه بررسی می‌شوند.
- برای سطوح حمایت/مقاومت و ATR از حداقل ۱۵ کندل معتبر `MarketDaily` استفاده می‌شود؛ Snapshotها تأیید توالی قیمت و جریان حقیقی را فراهم می‌کنند، نه کندل ۵ دقیقه‌ای.
- جریان حقیقی مثبت در هر سه Snapshot، تأیید الگو، امتیاز حداقل ۷۵ و نسبت سود به زیان حداقل ۱٫۵ برای BUY الزامی است.
- نام‌گذاری ذخیره‌سازی `scalping:intraday:<pattern>:v1` است. انقضا فقط روی namespace موتور Intraday و پس از تکمیل موفق اسکن انجام می‌شود.
- تاریخچه Snapshot در حافظه همان فرایند است؛ پس از راه‌اندازی مجدد PM2 سه Snapshot تازه باید دوباره جمع‌آوری شوند. این موتور در این نسخه به تاریخچه کندل ۵ دقیقه‌ای دسترسی ندارد و چنین دقتی ادعا نمی‌شود.
