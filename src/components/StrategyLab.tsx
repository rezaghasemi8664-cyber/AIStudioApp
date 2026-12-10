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
        strategy: 'sma-crossover',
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
    if (!symbol.trim()) { setError('برای مقایسه، ابتدا نماد را وارد کنید.'); return; }
    setComparing(true); setError(null);
    try {
      const response = await appApiFetch<any>('/strategy/compare', {
        method: 'POST',
        body: JSON.stringify({ symbol: symbol.trim().toUpperCase() }),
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
          اجرای آزمایش تاریخی کاملاً قطعی روی داده واقعی.
        </p>
      </div>

      <section className="rounded-2xl border border-cyan-200 dark:border-cyan-900 bg-cyan-50/60 dark:bg-cyan-950/20 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-black text-lg">استراتژی‌های شخصی من</h3>
            <p className="text-xs text-slate-500 mt-1">هر استراتژی را جداگانه اعمال یا لغو کنید؛ چند استراتژی می‌توانند هم‌زمان فعال باشند.</p>
          </div>
          <button type="button" onClick={compareStrategies} disabled={!isOnline || comparing || !savedStrategies.some(item => item.active) || !symbol.trim()} className="rounded-lg bg-cyan-600 px-4 py-2 text-white font-bold disabled:opacity-50">
            {comparing ? 'در حال مقایسه…' : 'مقایسه استراتژی‌های فعال'}
          </button>
        </div>
        {savedStrategies.length ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {savedStrategies.map(strategy => <div key={strategy.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div><div className="font-bold">{strategy.name}</div><div className="text-xs text-slate-500 mt-1">SMA {numberFa(strategy.shortPeriod)} / {numberFa(strategy.longPeriod)}</div></div>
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
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-black text-lg">مقایسه نتایج · {comparison.symbol}</h3><span className="text-xs text-slate-500">منبع: تاریخچه تعدیل‌شده ذخیره‌شده رونیا</span></div>
        <div className="overflow-x-auto"><table className="w-full text-sm min-w-[680px]">
          <thead><tr className="bg-slate-100 dark:bg-slate-800"><th className="p-2 text-right">استراتژی</th><th className="p-2">بازده</th><th className="p-2">حداکثر افت</th><th className="p-2">Sharpe</th><th className="p-2">موفقیت</th><th className="p-2">تعداد معاملات</th><th className="p-2">وضعیت</th></tr></thead>
          <tbody>{(comparison.results || []).map((row: any) => <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800"><td className="p-2 font-bold">{row.name}</td><td className="p-2">{row.success ? percentFa(row.returnPercent) : '—'}</td><td className="p-2">{row.success ? percentFa(row.maxDrawdown) : '—'}</td><td className="p-2">{row.success ? numberFa(row.sharpe, 2) : '—'}</td><td className="p-2">{row.success ? percentFa(row.winRate) : '—'}</td><td className="p-2">{row.success ? numberFa(row.tradeCount) : '—'}</td><td className="p-2">{row.success ? 'محاسبه شد' : row.error || 'ناموفق'}</td></tr>)}</tbody>
        </table></div>
        <p className="text-xs text-slate-500">تمام استراتژی‌ها روی یک نماد و یک تاریخچه مشترک مقایسه شده‌اند؛ نتایج تاریخی تضمین‌کننده عملکرد آینده نیستند.</p>
      </section>}

      <form onSubmit={run} className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 p-5 mb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <label className="lg:col-span-2 text-sm font-semibold">
          نماد
          <input required value={symbol} onChange={e => setSymbol(e.target.value.toUpperCase())} placeholder="مثلاً فملی" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" />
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
        <div className="lg:col-span-6 flex flex-wrap items-center gap-3">
          <button type="button" onClick={saveStrategy} disabled={!isOnline || savingStrategy || !strategyName.trim()} className="px-5 py-2.5 rounded-lg border border-emerald-500 text-emerald-700 dark:text-emerald-300 font-bold disabled:opacity-50">
            {savingStrategy ? 'در حال ذخیره…' : editingStrategyId ? 'ذخیره تنظیمات مجدد' : 'ذخیره استراتژی'}
          </button>
          {editingStrategyId && <button type="button" onClick={() => { setEditingStrategyId(null); setStrategyName(''); }} className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600">انصراف از ویرایش</button>}
          <button disabled={!isOnline || loading || optimizing || !symbol.trim()} className="px-5 py-2.5 rounded-lg bg-cyan-600 text-white font-bold disabled:opacity-50">
            {loading ? <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />در حال محاسبه بک‌تست…</span> : 'اجرای بک‌تست'}
          </button>
          <button type="button" onClick={optimize} disabled={!isOnline || loading || optimizing || !symbol.trim()} className="px-5 py-2.5 rounded-lg border border-cyan-500 text-cyan-700 dark:text-cyan-300 font-bold disabled:opacity-50">
            {optimizing ? <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" />در حال جستجوی پارامترها…</span> : 'جستجوی پارامترها'}
          </button>
          <span className="text-xs text-slate-500">استراتژی این گام: تقاطع میانگین متحرک ساده</span>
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
