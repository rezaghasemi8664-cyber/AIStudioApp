import React, { useEffect, useMemo, useState } from 'react';
import { appApiFetch } from '../services/apiConfigService';

interface StrategyLabProps {
  isOnline: boolean;
}

interface BacktestResult {
  symbol: string;
  strategy: { name: string; shortPeriod: number; longPeriod: number; feePercent: number };
  initialCapital: number;
  finalValue: number;
  returnPercent: number;
  buyHoldReturnPercent: number;
  excessReturnPercent: number;
  maxDrawdown: number;
  tradeCount: number;
  closedTradeCount: number;
  winRate: number | null;
  profitFactor: number | null;
  averageClosedTradePnl: number | null;
  sharpe: number | null;
  openQuantity: number;
  cash: number;
  dataStatus?: 'LIVE' | 'CACHED' | 'UNAVAILABLE';
  source?: string;
  closedTrades: Array<{ entryDate: string; exitDate: string; quantity: number; entryPrice: number; exitPrice: number; grossPnl: number; fees: number; netPnl: number; returnPercent: number | null }>;
  trades: Array<{
    date: string;
    side: string;
    price: number;
    quantity: number;
    value: number;
    fee: number;
    reason: string;
  }>;
  equityCurve: Array<{
    date: string;
    close: number;
    shortSma: number | null;
    longSma: number | null;
    equity: number;
  }>;
}

const numberFa = (value: number | null | undefined, digits = 0) =>
  value == null || !Number.isFinite(Number(value))
    ? '—'
    : Number(value).toLocaleString('fa-IR', { maximumFractionDigits: digits });

const percentFa = (value: number | null | undefined) =>
  value == null || !Number.isFinite(Number(value))
    ? '—'
    : `${numberFa(value, 2)}٪`;

const StrategyLab: React.FC<StrategyLabProps> = ({ isOnline }) => {
  const [symbol, setSymbol] = useState('');
  const [capital, setCapital] = useState('100000000');
  const [shortPeriod, setShortPeriod] = useState('10');
  const [longPeriod, setLongPeriod] = useState('30');
  const [feePercent, setFeePercent] = useState('0.1');
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [optimization, setOptimization] = useState<any | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [strategyName, setStrategyName] = useState('');
  const [strategyType, setStrategyType] = useState('sma-crossover');
  const [averageType, setAverageType] = useState('SMA');
  const [customRulesJson, setCustomRulesJson] = useState('{\"entryMode\":\"AND\",\"exitMode\":\"AND\",\"entryRules\":[{\"indicator\":\"rsi\",\"operator\":\"crossAbove\",\"value\":30}],\"exitRules\":[{\"indicator\":\"rsi\",\"operator\":\">=\",\"value\":70}]}');
  const [editingStrategyId, setEditingStrategyId] = useState<string | null>(null);
  const [savedStrategies, setSavedStrategies] = useState<any[]>([]);
  const [savingStrategy, setSavingStrategy] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [comparison, setComparison] = useState<any | null>(null);

  const unwrap = (response: any) => response?.data?.data ?? response?.data ?? response;
  const loadSavedStrategies = async () => {
    try {
      const response = await appApiFetch<any>('/strategy/strategies');
      const data = unwrap(response);
      setSavedStrategies(Array.isArray(data?.strategies) ? data.strategies : []);
    } catch (e: any) {
      setError(e?.message || 'دریافت استراتژی‌های ذخیره‌شده ناموفق بود.');
    }
  };

  useEffect(() => { if (isOnline) void loadSavedStrategies(); }, [isOnline]);

  const equityPreview = useMemo(
    () => (result?.equityCurve || []).slice(-60),
    [result],
  );

  const saveStrategy = async () => {
    if (!strategyName.trim()) { setError('برای ذخیره، نام استراتژی را وارد کنید.'); return; }
    setSavingStrategy(true); setError(null);
    try {
      const payload = {
        name: strategyName.trim(),
        strategy: strategyType,
        params: strategyType === 'custom' ? JSON.parse(customRulesJson) : strategyType === 'sma-crossover' ? { averageType } : {},
        shortPeriod: Number(shortPeriod),
        longPeriod: Number(longPeriod),
        feePercent: Number(feePercent) / 100,
        initialCapital: Number(capital),
      };
      const response = await appApiFetch<any>(editingStrategyId ? `/strategy/strategies/${editingStrategyId}` : '/strategy/strategies', {
        method: editingStrategyId ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      if (unwrap(response)?.success === false) throw new Error(unwrap(response)?.message || 'ذخیره استراتژی ناموفق بود.');
      setEditingStrategyId(null); setStrategyName('');
      await loadSavedStrategies();
    } catch (e: any) { setError(e?.message || 'ذخیره استراتژی ناموفق بود.'); }
    finally { setSavingStrategy(false); }
  };

  const editStrategy = (strategy: any) => {
    setEditingStrategyId(strategy.id);
    setStrategyName(strategy.name);
    setStrategyType(strategy.strategy || 'sma-crossover');
    setAverageType(strategy.params?.averageType || 'SMA');
    setCustomRulesJson(JSON.stringify(strategy.params || {}, null, 2));
    setShortPeriod(String(strategy.shortPeriod));
    setLongPeriod(String(strategy.longPeriod));
    setFeePercent(String(Number(strategy.feePercent || 0) * 100));
    setCapital(String(strategy.initialCapital));
    setComparison(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const changeStrategyState = async (strategy: any, action: 'apply' | 'cancel') => {
    try {
      await appApiFetch<any>(`/strategy/strategies/${strategy.id}/${action}`, { method: 'POST' });
      await loadSavedStrategies();
    } catch (e: any) { setError(e?.message || 'تغییر وضعیت استراتژی ناموفق بود.'); }
  };

  const removeStrategy = async (strategy: any) => {
    if (!window.confirm(`استراتژی «${strategy.name}» حذف شود؟`)) return;
    try {
      await appApiFetch<any>(`/strategy/strategies/${strategy.id}`, { method: 'DELETE' });
      await loadSavedStrategies();
      setComparison(null);
      if (editingStrategyId === strategy.id) { setEditingStrategyId(null); setStrategyName(''); }
    } catch (e: any) { setError(e?.message || 'حذف استراتژی ناموفق بود.'); }
  };

  const compareStrategies = async () => {
    setComparing(true); setError(null);
    try {
      const response = await appApiFetch<any>('/strategy/compare', {
        method: 'POST',
        body: JSON.stringify({ scope: 'ALL_MARKET' }),
      });
      const data = unwrap(response);
      if (response?.success === false || data?.success === false) throw new Error(response?.message || data?.message || 'مقایسه ناموفق بود.');
      setComparison(data);
    } catch (e: any) { setComparison(null); setError(e?.message || 'مقایسه استراتژی‌ها ناموفق بود.'); }
    finally { setComparing(false); }
  };

  const optimize = async () => {
    if (!symbol.trim()) return;
    setOptimizing(true);
    setError(null);
    try {
      const response = await appApiFetch<any>('/strategy/optimize', {
        method: 'POST',
        body: JSON.stringify({
          symbol: symbol.trim().toUpperCase(),
          initialCapital: Number(capital),
          feePercent: Number(feePercent),
          shortPeriods: [5, 10, 15, 20],
          longPeriods: [30, 50, 70],
        }),
      });
      const data = response?.data?.data ?? response?.data ?? response;
      if (!data?.deterministic && response?.deterministic !== true) throw new Error('پاسخ بهینه‌سازی قطعی معتبر نیست.');
      setOptimization(data);
    } catch (e: any) {
      setError(e?.message || 'جستجوی پارامترها ناموفق بود.');
      setOptimization(null);
    } finally {
      setOptimizing(false);
    }
  };

  const run = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const response = await appApiFetch<any>('/strategy/backtest', {
        method: 'POST',
        body: JSON.stringify({
          strategy: 'sma-crossover',
          symbol: symbol.trim().toUpperCase(),
          initialCapital: Number(capital),
          shortPeriod: Number(shortPeriod),
          longPeriod: Number(longPeriod),
          feePercent: Number(feePercent) / 100,
          historyCount: 180,
        }),
      });

      const data = response?.data?.data ?? response?.data ?? response;
      if (!data?.deterministic && response?.deterministic !== true) {
        throw new Error('پاسخ بک‌تست قطعی معتبر نیست.');
      }

      setResult(data as BacktestResult);
    } catch (e: any) {
      setError(e?.message || 'اجرای بک‌تست ناموفق بود.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page-shell strategy-lab-page space-y-5" dir="rtl">
      <div className="mb-6">
        <h2 className="text-2xl font-black text-cyan-600 dark:text-cyan-400">
          آزمایشگاه استراتژی و بک‌تست
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
          ساخت و مقایسه ۱۲ خانواده استراتژی روی کل بازار، فقط با تاریخچه ذخیره‌شده رونیا.
        </p>
      </div>

      <section className="rounded-2xl border border-cyan-200 dark:border-cyan-900 bg-cyan-50/60 dark:bg-cyan-950/20 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-black text-lg">استراتژی‌های شخصی من</h3>
            <p className="text-xs text-slate-500 mt-1">هر استراتژی را جداگانه اعمال یا لغو کنید؛ چند استراتژی می‌توانند هم‌زمان فعال باشند.</p>
          </div>
          <button type="button" onClick={compareStrategies} disabled={!isOnline || comparing || !savedStrategies.some(item => item.active)} className="rounded-lg bg-cyan-600 px-4 py-2 text-white font-bold disabled:opacity-50">
            {comparing ? 'در حال مقایسه…' : 'مقایسه استراتژی‌های فعال در کل بازار'}
          </button>
        </div>
        {savedStrategies.length ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {savedStrategies.map(strategy => <div key={strategy.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div><div className="font-bold">{strategy.name}</div><div className="text-xs text-slate-500 mt-1">{({ 'sma-crossover':'تقاطع میانگین SMA/EMA','adx-dmi':'روند ADX/DMI','macd':'MACD','rsi':'RSI','roc-momentum':'شتاب ROC','donchian-breakout':'شکست دونچیان','bollinger-squeeze':'شکست فشردگی بولینگر','bollinger-mean-reversion':'بازگشت بولینگر','stochastic-mean-reversion':'بازگشت استوکاستیک','volume-confirmed-trend':'روند با تأیید حجم','atr-trailing-stop':'حدضرر شناور ATR','custom':'استراتژی ترکیبی' } as any)[strategy.strategy] || strategy.strategy}</div></div>
              <span className={strategy.active ? 'text-xs rounded-full bg-emerald-100 text-emerald-700 px-2 py-1' : 'text-xs rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-1 text-slate-500'}>{strategy.active ? 'فعال' : 'لغوشده'}</span>
            </div>
            <div className="text-xs text-slate-500">سرمایه: {numberFa(strategy.initialCapital)} · کارمزد: {percentFa(Number(strategy.feePercent) * 100)}</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => changeStrategyState(strategy, strategy.active ? 'cancel' : 'apply')} className="rounded-lg px-3 py-1.5 text-xs font-bold border border-cyan-500 text-cyan-700 dark:text-cyan-300">{strategy.active ? 'لغو استراتژی' : 'اعمال استراتژی'}</button>
              <button type="button" onClick={() => editStrategy(strategy)} className="rounded-lg px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-600">تنظیم مجدد</button>
              <button type="button" onClick={() => removeStrategy(strategy)} className="rounded-lg px-3 py-1.5 text-xs border border-red-300 text-red-600">حذف</button>
            </div>
          </div>)}
        </div> : <div className="text-sm text-slate-500">هنوز استراتژی شخصی ذخیره نکرده‌اید. پس از تنظیم پارامترها، نامی انتخاب و آن را ذخیره کنید.</div>}
      </section>

      {comparison && <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 p-5 space-y-3">
        <h3 className="font-black text-lg">مقایسه استراتژی‌ها در کل بازار</h3>
        <div className="text-xs text-slate-500">نمادهای اسنپ‌شات: {numberFa(comparison.symbolCount)} · تاریخ داده: {comparison.marketDate || '—'} · منبع: تاریخچه تعدیل‌شده ذخیره‌شده</div>
        {(comparison.strategies || []).map((row: any) => <div key={row.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2">
          <div className="flex flex-wrap justify-between gap-2"><b>{row.name}</b><span className="text-xs text-slate-500">قابل محاسبه: {numberFa(row.eligibleSymbols)} · تاریخچه ناکافی: {numberFa(row.skippedSymbols)}</span></div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm"><div>میانگین بازده: <b>{percentFa(row.marketAverageReturnPercent)}</b></div><div>میانگین افت: <b>{percentFa(row.marketAverageMaxDrawdown)}</b></div><div>میانگین موفقیت: <b>{percentFa(row.marketAverageWinRate)}</b></div><div>کل معاملات: <b>{numberFa(row.totalTrades)}</b></div></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs"><div><b>نمادهای برتر</b>{(row.topSymbols||[]).map((x:any)=><div key={x.symbol}>{x.symbol} · {percentFa(x.returnPercent)}</div>)}</div><div><b>نمادهای ضعیف‌تر</b>{(row.bottomSymbols||[]).map((x:any)=><div key={x.symbol}>{x.symbol} · {percentFa(x.returnPercent)}</div>)}</div></div>
        </div>)}
        <p className="text-xs text-slate-500">{comparison.note}</p>
      </section>}

      <form onSubmit={run} className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 p-5 mb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3">
        <label className="lg:col-span-2 text-sm font-semibold">نوع استراتژی
          <select value={strategyType} onChange={e => setStrategyType(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent">
            <option value="sma-crossover">۱. تقاطع میانگین متحرک (SMA / EMA)</option><option value="adx-dmi">۲. روند ADX/DMI</option><option value="macd">۳. MACD</option><option value="rsi">۴. RSI</option><option value="roc-momentum">۵. شتاب ROC</option><option value="donchian-breakout">۶. شکست دونچیان</option><option value="bollinger-squeeze">۷. شکست فشردگی بولینگر</option><option value="bollinger-mean-reversion">۸. بازگشت بولینگر</option><option value="stochastic-mean-reversion">۹. بازگشت استوکاستیک</option><option value="volume-confirmed-trend">۱۰. روند با تأیید حجم</option><option value="atr-trailing-stop">۱۱. حدضرر شناور ATR</option><option value="custom">۱۲. استراتژی ترکیبی سفارشی</option>
          </select>
        </label>
        {strategyType === 'sma-crossover' && <label className="text-sm font-semibold">نوع میانگین
          <select value={averageType} onChange={e => setAverageType(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent"><option value="SMA">SMA</option><option value="EMA">EMA</option></select>
        </label>}
        <label className="lg:col-span-2 text-sm font-semibold">نام استراتژی
          <input value={strategyName} onChange={e => setStrategyName(e.target.value)} placeholder="نام دلخواه برای ذخیره" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
        </label>
        <label className="lg:col-span-2 text-sm font-semibold">نماد (فقط بک‌تست تک‌نماد؛ مقایسه برای کل بازار است)
          <input value={symbol} onChange={e => setSymbol(e.target.value.toUpperCase())} placeholder="مثلاً فملی" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
        </label>
                <label className="text-sm font-semibold">
          سرمایه اولیه
          <input type="number" min="100000" value={capital} onChange={e => setCapital(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
        </label>
        <label className="text-sm font-semibold">
          میانگین کوتاه
          <input type="number" min="2" max="100" value={shortPeriod} onChange={e => setShortPeriod(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
        </label>
        <label className="text-sm font-semibold">
          میانگین بلند
          <input type="number" min="3" max="250" value={longPeriod} onChange={e => setLongPeriod(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
        </label>
        <label className="text-sm font-semibold">
          کارمزد هر معامله ٪
          <input type="number" min="0" max="10" step="0.01" value={feePercent} onChange={e => setFeePercent(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
        </label>
        {strategyType === 'custom' && <label className="lg:col-span-8 text-sm font-semibold">قواعد ورود و خروج (JSON)
          <textarea value={customRulesJson} onChange={e => setCustomRulesJson(e.target.value)} rows={5} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent font-mono text-xs" />
          <span className="block text-xs text-slate-500">شاخص‌ها: rsi, roc, macd, adx, pdi, mdi, atr, s20, s50, e10, e30, stK, stD, width, volume, volAvg. عملگرها: &lt;، &lt;=، &gt;، &gt;=، crossAbove، crossBelow.</span>
        </label>}
        <div className="lg:col-span-8 flex flex-wrap items-center gap-3">
          <button type="button" onClick={saveStrategy} disabled={!isOnline || savingStrategy || !strategyName.trim()} className="px-5 py-2.5 rounded-lg border border-emerald-500 text-emerald-700 dark:text-emerald-300 font-bold disabled:opacity-50">
            {savingStrategy ? 'در حال ذخیره…' : editingStrategyId ? 'ذخیره تنظیمات مجدد' : 'ذخیره استراتژی'}
          </button>
          {editingStrategyId && <button type="button" onClick={() => { setEditingStrategyId(null); setStrategyName(''); }} className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600">انصراف از ویرایش</button>}
          <button disabled={!isOnline || loading || optimizing || !symbol.trim()} className="px-5 py-2.5 rounded-lg bg-cyan-600 text-white font-bold disabled:opacity-50">
            {loading ? <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />در حال محاسبه بک‌تست…</span> : 'بک‌تست تک‌نماد SMA'}
          </button>
          <button type="button" onClick={optimize} disabled={!isOnline || loading || optimizing || !symbol.trim()} className="px-5 py-2.5 rounded-lg border border-cyan-500 text-cyan-700 dark:text-cyan-300 font-bold disabled:opacity-50">
            {optimizing ? <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />در حال جستجوی پارامترها…</span> : 'جستجوی پارامترها'}
          </button>
          <span className="text-xs text-slate-500">برای مقایسه، استراتژی‌های فعال را روی کل بازار اجرا کنید.</span>
        </div>
      </form>

      {error && <div className="mb-5 rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/30 p-4 text-red-700 dark:text-red-300">{error}</div>}
      {optimization && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 p-5 mb-5 bg-white/70 dark:bg-slate-900/50">
          <div className="font-bold mb-1">جستجوی پارامترهای استراتژی</div>
          <div className="text-sm text-slate-500 mb-4">ترکیب‌های تاریخی کوتاه‌مدت/بلندمدت بررسی شده‌اند و جدول بر اساس Sharpe و سپس بازده مرتب شده است.</div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-100 dark:bg-slate-800">
                <th className="p-2">کوتاه</th><th className="p-2">بلند</th><th className="p-2">بازده</th><th className="p-2">بازده مازاد</th><th className="p-2">افت سرمایه</th><th className="p-2">Sharpe</th><th className="p-2">معاملات</th><th className="p-2">موفقیت</th>
              </tr></thead>
              <tbody>{optimization.ranking.map((row: any, index: number) => (
                <tr key={row.shortPeriod + '-' + row.longPeriod} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="p-2 font-bold">{index + 1}. {numberFa(row.shortPeriod)}</td>
                  <td className="p-2">{numberFa(row.longPeriod)}</td>
                  <td className="p-2">{percentFa(row.returnPercent)}</td>
                  <td className="p-2">{percentFa(row.excessReturnPercent)}</td>
                  <td className="p-2">{percentFa(row.maxDrawdown)}</td>
                  <td className="p-2">{numberFa(row.sharpe, 2)}</td>
                  <td className="p-2">{numberFa(row.tradeCount)}</td>
                  <td className="p-2">{percentFa(row.winRate)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="mt-3 text-xs text-slate-500">{optimization.note}</div>
        </div>
      )}



      {result && <div className="mb-4 flex flex-wrap items-center gap-2 text-xs"><span className="rounded-full bg-emerald-100 px-3 py-1 font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">{result.dataStatus === 'LIVE' ? 'داده زنده' : result.dataStatus === 'CACHED' ? 'داده ذخیره‌شده' : 'داده در دسترس نیست'}</span><span className="text-slate-500">منبع: {result.source || 'تاریخچه تعدیل‌شده ذخیره‌شده رونیا'}</span></div>}
      {result && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
            {[
              ['ارزش نهایی', numberFa(result.finalValue)],
              ['بازده استراتژی', percentFa(result.returnPercent)],
              ['بازده خرید و نگهداری', percentFa(result.buyHoldReturnPercent)],
              ['حداکثر افت سرمایه', percentFa(result.maxDrawdown)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-4">
                <div className="text-xs text-slate-500">{label}</div>
                <div className="text-xl font-black mt-1">{value}</div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 p-5 mb-5 bg-white/70 dark:bg-slate-900/50">
            <div className="font-bold mb-1">خلاصه آزمایش</div>
            <div className="text-sm text-slate-500 mb-4">
              مقایسه بازده استراتژی با خرید و نگهداری روی همان تاریخچه واقعی. این خروجی صرفاً نتیجه محاسبات تاریخی است و تضمین عملکرد آینده نیست.
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
              <div>نرخ معاملات موفق: <b>{percentFa(result.winRate)}</b></div>
              <div>Profit Factor: <b>{numberFa(result.profitFactor, 2)}</b></div>
              <div>میانگین سود/زیان معامله: <b>{numberFa(result.averageClosedTradePnl)}</b></div>
              <div>Sharpe سالانه: <b>{numberFa(result.sharpe, 2)}</b></div>
              <div>تعداد معاملات: <b>{numberFa(result.tradeCount)}</b></div>
              <div>معاملات بسته‌شده: <b>{numberFa(result.closedTradeCount)}</b></div>
              <div>بازده مازاد: <b>{percentFa(result.excessReturnPercent)}</b></div>
              <div>وجه نقد پایان: <b>{numberFa(result.cash)}</b></div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 p-5 mb-5 bg-white/70 dark:bg-slate-900/50">
            <div className="font-bold mb-3">مسیر ارزش سبد در بک‌تست</div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="bg-slate-100 dark:bg-slate-800">
                  <th className="p-2">تاریخ</th><th className="p-2">قیمت پایانی</th><th className="p-2">میانگین کوتاه</th><th className="p-2">میانگین بلند</th><th className="p-2">ارزش سبد</th>
                </tr></thead>
                <tbody>{equityPreview.map(point => (
                  <tr key={point.date} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-2">{point.date}</td><td className="p-2">{numberFa(point.close)}</td><td className="p-2">{numberFa(point.shortSma, 2)}</td><td className="p-2">{numberFa(point.longSma, 2)}</td><td className="p-2 font-bold">{numberFa(point.equity)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 p-5 mb-5 bg-white/70 dark:bg-slate-900/50">
            <div className="font-bold mb-3">نتیجه معاملات بسته‌شده</div>
            {result.closedTrades.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="bg-slate-100 dark:bg-slate-800"><th className="p-2">ورود</th><th className="p-2">خروج</th><th className="p-2">قیمت ورود</th><th className="p-2">قیمت خروج</th><th className="p-2">سود/زیان خالص</th><th className="p-2">بازده</th></tr></thead><tbody>{result.closedTrades.map((trade, i) => <tr key={trade.entryDate + '-' + trade.exitDate + '-' + i} className="border-t border-slate-100 dark:border-slate-800"><td className="p-2">{trade.entryDate}</td><td className="p-2">{trade.exitDate}</td><td className="p-2">{numberFa(trade.entryPrice)}</td><td className="p-2">{numberFa(trade.exitPrice)}</td><td className="p-2 font-bold">{numberFa(trade.netPnl)}</td><td className="p-2">{percentFa(trade.returnPercent)}</td></tr>)}</tbody></table></div> : <div className="text-sm text-slate-500">هنوز معامله بسته‌شده‌ای ثبت نشده است.</div>}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 p-5 bg-white/70 dark:bg-slate-900/50">
            <div className="font-bold mb-3">معاملات اجراشده</div>
            {result.trades.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="bg-slate-100 dark:bg-slate-800">
                    <th className="p-2">تاریخ</th><th className="p-2">عملیات</th><th className="p-2">قیمت</th><th className="p-2">تعداد</th><th className="p-2">ارزش</th><th className="p-2">کارمزد</th><th className="p-2">دلیل</th>
                  </tr></thead>
                  <tbody>{result.trades.map((trade, i) => (
                    <tr key={trade.date + '-' + i} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="p-2">{trade.date}</td><td className="p-2 font-bold">{trade.side}</td><td className="p-2">{numberFa(trade.price)}</td><td className="p-2">{numberFa(trade.quantity)}</td><td className="p-2">{numberFa(trade.value)}</td><td className="p-2">{numberFa(trade.fee)}</td><td className="p-2">{trade.reason}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <div className="text-sm text-slate-500">در این بازه سیگنال معاملاتی ایجاد نشد.</div>}
          </div>
        </>
      )}
    </div>
  );
};

export default StrategyLab;
