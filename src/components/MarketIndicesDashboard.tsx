import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './MarketIndicesDashboard.motion.css';
import MarketIndices3DVisuals from './MarketIndices3DVisuals';
import './MarketIndices3DVisuals.css';
import { getMarketRadarSnapshot, getMarketRadarSymbols, readMarketRadarCache, writeMarketRadarCache } from '../services/marketRadarService';
import { getSocket } from '../services/socketService';
import type { MarketRadarSnapshot, MarketRadarSymbol } from '../types/marketRadar';
import IndustryHeatmap from './MarketRadar/IndustryHeatmap';
import MarketRadarHistoryChart from './MarketRadar/MarketRadarHistory';

const fa = (value: number | null | undefined, digits = 0) => value == null || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('fa-IR', { maximumFractionDigits: digits }).format(value);
const pct = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${fa(Math.abs(value), 2)}٪`;
const tone = (value: number | null | undefined) => value == null ? 'text-slate-500' : value > 0 ? 'text-emerald-500 dark:text-emerald-300' : value < 0 ? 'text-rose-500 dark:text-rose-300' : 'text-slate-500';
const card = 'market-indices-motion-card rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-5';
const isSnapshotStale = (snapshot: MarketRadarSnapshot | null) => {
  const raw = snapshot?.breadth?.generatedAt;
  if (!raw) return true;
  const time = new Date(raw).getTime();
  return !Number.isFinite(time) || Date.now() - time > 150_000;
};


type Score = { value: number | null; coverage: number; label: string; detail: string };
function calculateScore(data: MarketRadarSnapshot | null): Score {
  if (!data) return { value: null, coverage: 0, label: 'داده ناکافی', detail: 'داده بازار در دسترس نیست' };
  const components: Array<{ score: number; weight: number }> = [];
  const breadth = data.breadth;
  if (breadth?.available && breadth.total > 0) {
    const directional = breadth.positive + breadth.negative;
    if (directional > 0) components.push({ score: Math.max(0, Math.min(100, 50 + ((breadth.positive - breadth.negative) / directional) * 50)), weight: 35 });
  }
  const main = data.indices.find(item => /کل/.test(item.name) && !/هم.?وزن/.test(item.name));
  const equal = data.indices.find(item => /هم.?وزن/.test(item.name));
  if (main?.changePercent != null && Number.isFinite(main.changePercent)) {
    const equalScore = equal?.changePercent != null && Number.isFinite(equal.changePercent)
      ? Math.max(0, Math.min(100, 50 + (equal.changePercent * 12))) : null;
    const mainScore = Math.max(0, Math.min(100, 50 + (main.changePercent * 12)));
    components.push({ score: equalScore == null ? mainScore : (mainScore * 0.6 + equalScore * 0.4), weight: 30 });
  }
  if (breadth?.sectors.available && breadth.sectors.rows.length) {
    const sectors = breadth.sectors.rows.filter(row => Number.isFinite(row.changePercent));
    if (sectors.length) {
      const average = sectors.reduce((sum, row) => sum + row.changePercent, 0) / sectors.length;
      components.push({ score: Math.max(0, Math.min(100, 50 + average * 10)), weight: 15 });
    }
  }
  const flow = breadth?.realFlow;
  if (flow?.moneyFlowAvailable && flow.totalRealBuyValue != null && flow.totalRealSellValue != null) {
    const grossFlow = flow.totalRealBuyValue + flow.totalRealSellValue;
    if (grossFlow > 0) {
      components.push({ score: Math.max(0, Math.min(100, 50 + ((flow.totalRealBuyValue - flow.totalRealSellValue) / grossFlow) * 50)), weight: 20 });
    }
  }
  const weight = components.reduce((sum, item) => sum + item.weight, 0);
  if (!weight) return { value: null, coverage: 0, label: 'داده ناکافی', detail: 'معیار معتبر کافی برای امتیازدهی وجود ندارد' };
  const value = Math.round(components.reduce((sum, item) => sum + item.score * item.weight, 0) / weight);
  return { value, coverage: Math.round(weight), label: value >= 60 ? 'تمایل مثبت' : value <= 40 ? 'تمایل منفی' : 'متعادل', detail: 'امتیاز توصیفی فرمولی؛ پیش‌بینی قطعی نیست' };
}

function buildAlerts(data: MarketRadarSnapshot | null, previous: MarketRadarSnapshot | null) {
  const alerts: Array<{ title: string; detail: string; kind: 'warning' | 'info' }> = [];
  if (!data) return alerts;
  const main = data.indices.find(item => /کل/.test(item.name) && !/هم.?وزن/.test(item.name));
  const equal = data.indices.find(item => /هم.?وزن/.test(item.name));
  if (main?.changePercent != null && equal?.changePercent != null && main.changePercent > 0 && equal.changePercent < 0) {
    alerts.push({ title: 'واگرایی شاخص‌ها', detail: 'شاخص کل مثبت و شاخص هم‌وزن منفی است؛ رشد بازار ممکن است فراگیر نباشد.', kind: 'warning' });
  } else if (main?.changePercent != null && equal?.changePercent != null && main.changePercent < 0 && equal.changePercent > 0) {
    alerts.push({ title: 'واگرایی شاخص‌ها', detail: 'شاخص کل منفی و شاخص هم‌وزن مثبت است؛ رفتار سهام بزرگ با بدنه بازار هم‌جهت نیست.', kind: 'info' });
  }
  const breadth = data.breadth;
  if (breadth?.available && breadth.total > 0) {
    if (breadth.negativePercent >= 70) alerts.push({ title: 'غلبه نمادهای منفی', detail: `${fa(breadth.negativePercent, 1)}٪ از نمادهای طبقه‌بندی‌شده منفی‌اند.`, kind: 'warning' });
    if (breadth.positivePercent >= 70) alerts.push({ title: 'گستردگی مثبت بازار', detail: `${fa(breadth.positivePercent, 1)}٪ از نمادهای طبقه‌بندی‌شده مثبت‌اند.`, kind: 'info' });
  }
  if (breadth?.realFlow?.moneyFlowAvailable && breadth.realFlow.netRealMoneyFlow != null) {
    if (breadth.realFlow.netRealMoneyFlow < 0) alerts.push({ title: 'خروج خالص پول حقیقی', detail: `خالص ارزش خرید و فروش حقیقی ${fa(Math.abs(breadth.realFlow.netRealMoneyFlow))} ریال منفی است.`, kind: 'warning' });
    else if (breadth.realFlow.netRealMoneyFlow > 0) alerts.push({ title: 'ورود خالص پول حقیقی', detail: `خالص ارزش خرید و فروش حقیقی ${fa(breadth.realFlow.netRealMoneyFlow)} ریال مثبت است.`, kind: 'info' });
  }
  if (breadth?.abnormalVolume?.available && breadth.abnormalVolume.count > 0) {
    alerts.push({ title: 'افزایش غیرعادی حجم', detail: `${fa(breadth.abnormalVolume.count)} نماد حجم معاملاتی حداقل ${fa(breadth.abnormalVolume.multiplier)} برابر میانگین ماهانه دارند.`, kind: 'info' });
  }
  if (breadth?.queues?.available && breadth.queues.sell > breadth.queues.buy && breadth.queues.sell > 0) {
    alerts.push({ title: 'غلبه صف‌های فروش', detail: `تعداد صف فروش (${fa(breadth.queues.sell)}) از صف خرید (${fa(breadth.queues.buy)}) بیشتر است.`, kind: 'warning' });
  }
  if (previous?.breadth?.total && breadth?.total) {
    const delta = breadth.positivePercent - previous.breadth.positivePercent;
    if (Math.abs(delta) >= 15) alerts.push({ title: 'تغییر محسوس پهنای بازار', detail: `سهم نمادهای مثبت نسبت به دریافت قبلی ${delta > 0 ? 'افزایش' : 'کاهش'} ${fa(Math.abs(delta), 1)} واحد درصد داشته است.`, kind: delta > 0 ? 'info' : 'warning' });
  }
  return alerts;
}


function calculateMarketStrength(data: MarketRadarSnapshot | null): { label: string; detail: string } {
  const breadth = data?.breadth;
  if (!breadth?.available || breadth.total <= 0) {
    return { label: 'داده ناکافی', detail: 'برای سنجش قدرت حرکت، پهنای معتبر بازار لازم است.' };
  }
  const spread = Math.abs(breadth.positivePercent - breadth.negativePercent);
  if (spread >= 35) return { label: 'قوی', detail: 'فاصله نمادهای مثبت و منفی زیاد است؛ این معیار فقط گستردگی حرکت را توصیف می‌کند.' };
  if (spread >= 15) return { label: 'متوسط', detail: 'برتری نسبی نمادهای مثبت یا منفی متوسط است.' };
  return { label: 'ضعیف', detail: 'برتری نمادهای مثبت و منفی محدود است یا بازار متعادل‌تر است.' };
}

const Metric: React.FC<{ label: string; value: string; sub?: string; change?: number | null; icon: string; accent?: string }> = ({ label, value, sub, change, icon, accent = "blue" }) => (
  <article className={card + " mi-metric-card mi-metric-" + accent}>
    <div className="mi-metric-topline"><span className="mi-metric-label text-sm font-bold text-slate-500">{label}</span><span className="mi-metric-icon" aria-hidden="true">{icon}</span></div>
    <div className="mi-metric-value mt-2 break-words text-xl sm:text-2xl font-black tabular-nums text-[var(--color-text-primary)]"><span key={value} className="mi-value-transition">{value}</span></div>
    {sub && <div className="mi-metric-sub mt-1 text-xs text-slate-500">{sub}</div>}
    {change !== undefined && <div className={"mi-metric-change mt-2 text-sm font-black " + tone(change)}>{pct(change)}</div>}
  </article>
);

const MarketIndicesDashboard: React.FC = () => {
  const [data, setData] = useState<MarketRadarSnapshot | null>(() => readMarketRadarCache()?.snapshot ?? null);
  const [loading, setLoading] = useState(() => !readMarketRadarCache());
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(() => { const cached = readMarketRadarCache(); return cached ? !cached.fresh : false; });
  const [industrySymbols, setIndustrySymbols] = useState<MarketRadarSymbol[]>([]);
  const [industrySymbolsLoading, setIndustrySymbolsLoading] = useState(true);
  const [industrySymbolsAvailable, setIndustrySymbolsAvailable] = useState(false);
  const previousRef = useRef<MarketRadarSnapshot | null>(null);
  const dataRef = useRef<MarketRadarSnapshot | null>(readMarketRadarCache()?.snapshot ?? null);
  const [previous, setPrevious] = useState<MarketRadarSnapshot | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const cached = readMarketRadarCache();
      if (!dataRef.current && cached) { dataRef.current = cached.snapshot; setData(cached.snapshot); setStale(!cached.fresh); }
      const snapshot = await getMarketRadarSnapshot();
      if (previousRef.current && previousRef.current.fetchedAt !== snapshot.fetchedAt) {
        setPrevious(previousRef.current);
      }
      previousRef.current = snapshot;
      dataRef.current = snapshot;
      setData(snapshot);
      setStale(isSnapshotStale(snapshot));
      writeMarketRadarCache(snapshot);
    } catch (err) {
      console.error('[MarketIndicesDashboard] refresh failed:', err);
      const cached = readMarketRadarCache();
      if (cached) { dataRef.current = cached.snapshot; setData(cached.snapshot); setStale(true); }
      else if (!dataRef.current) setError('داده معتبر بازار در دسترس نیست. لطفاً بعداً دوباره تلاش کنید.');
    } finally { setLoading(false); }
  }, []);

  const refreshIndustrySymbols = useCallback(async () => {
    try {
      const snapshotSymbols = await getMarketRadarSymbols();
      setIndustrySymbols(snapshotSymbols);
      setIndustrySymbolsAvailable(true);
    } catch (err) {
      console.error('[MarketIndicesDashboard] industry symbol snapshot refresh failed:', err);
    } finally {
      setIndustrySymbolsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const refreshIfActive = () => {
      if (active) {
        void refresh();
        void refreshIndustrySymbols();
      }
    };
    void refresh();
    void refreshIndustrySymbols();
    const socket = getSocket();
    socket?.on('market-indices:updated', refreshIfActive);
    socket?.on('market-snapshot:updated', refreshIfActive);
    socket?.on('connect', refreshIfActive);
    const timer = window.setInterval(() => {
      if (active && !socket?.connected) { void refresh(); void refreshIndustrySymbols(); }
    }, 120_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      socket?.off('market-indices:updated', refreshIfActive);
      socket?.off('market-snapshot:updated', refreshIfActive);
      socket?.off('connect', refreshIfActive);
    };
  }, [refresh, refreshIndustrySymbols]);

  const score = useMemo(() => calculateScore(data), [data]);
  const marketStrength = useMemo(() => calculateMarketStrength(data), [data]);
  const alerts = useMemo(() => buildAlerts(data, previous), [data, previous]);
  const breadth = data?.breadth ?? null;
  const mainIndex = data?.indices.find(item => /کل/.test(item.name) && !/هم.?وزن/.test(item.name));
  const equalIndex = data?.indices.find(item => /هم.?وزن/.test(item.name));
  const priceIndex = data?.indices.find(item => /شاخص قیمت|price index/i.test(item.name));
  const freeFloatIndex = data?.indices.find(item => /آزاد\s*شناور|free.?float/i.test(item.name));
  const lastUpdated = breadth?.generatedAt ? new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(breadth.generatedAt)) : 'زمان ثبت در منبع نامشخص';
  const marketLabel = breadth?.available && breadth.total > 0 ? breadth.positive > breadth.negative ? 'مثبت' : breadth.negative > breadth.positive ? 'منفی' : 'متعادل' : 'نامشخص';

  if (loading && !data) return <section dir="rtl" className={`${card} animate-pulse text-slate-500`}>در حال دریافت داده‌های معتبر بازار…</section>;
  if (error && !data) return <section dir="rtl" className={`${card} text-center`}><p className="text-rose-500">{error}</p></section>;

  return <section dir="rtl" className="page-shell market-indices-motion mi-dashboard space-y-5">
    <header className={card + ' mi-dashboard-hero mi-section-hero mi-hero-layout'}>
      <div className="mi-hero-copy">
        <div className="mi-dashboard-kicker">RONIYA · MARKET INTELLIGENCE</div>
        <h1>شاخص‌های بازار</h1>
        <p>نمایی جامع از وضعیت و روند بازار سرمایه</p>
        <div className="mi-hero-status">
          <span className={'mi-status-pill ' + (data?.marketOpen ? 'is-open' : 'is-closed')}><i />{data?.marketOpen ? 'بازار باز است' : 'بازار بسته است'}</span>
          <span className={'mi-status-pill ' + (stale ? 'is-stale' : 'is-fresh')}><i />{stale ? 'داده‌ها نیازمند به‌روزرسانی' : 'داده‌ها به‌روز'}</span>
        </div>
        <p className="mi-hero-updated">آخرین به‌روزرسانی: {lastUpdated}</p>
      </div>
      <div className="mi-hero-art" aria-hidden="true"><span className="mi-hero-orbit" /><span className="mi-hero-chart">↗</span><span className="mi-hero-city" /></div>
    </header>

    <div className="mi-dashboard-kpis mi-kpi-grid">
      <Metric label="ارزش کل معاملات" value={data?.totalValue == null ? '—' : fa(data.totalValue)} sub="واحد طبق منبع داده"  icon="💰" accent="cyan" />
      <Metric label="شاخص کل هم‌وزن" value={fa(equalIndex?.value, 2)} change={equalIndex?.changePercent ?? null} sub={equalIndex ? 'تغییر: ' + fa(equalIndex.changeValue, 2) : 'داده معتبر موجود نیست'}  icon="⚖️" accent="blue" />
      <Metric label="شاخص کل" value={fa(mainIndex?.value, 2)} change={mainIndex?.changePercent ?? null} sub={mainIndex ? 'تغییر: ' + fa(mainIndex.changeValue, 2) : 'داده معتبر موجود نیست'}  icon="📈" accent="violet" />
      <Metric label="شاخص قیمت" value={priceIndex?.value == null ? 'در دسترس نیست' : fa(priceIndex.value, 2)} change={priceIndex?.changePercent ?? null}  icon="📊" accent="teal" />
      <Metric label="شاخص آزاد شناور" value={freeFloatIndex?.value == null ? 'در دسترس نیست' : fa(freeFloatIndex.value, 2)} change={freeFloatIndex?.changePercent ?? null}  icon="🌐" accent="amber" />
      <Metric label="حجم کل معاملات" value={data?.totalVolume == null ? '—' : fa(data.totalVolume)}  icon="📦" accent="purple" />
      <Metric label="صف فروش" value={breadth?.queues?.available ? fa(breadth.queues.sell) : 'در دسترس نیست'} sub={breadth?.queues?.available ? 'از ' + fa(breadth.queues.classifiedSymbols) + ' نماد' : 'داده سفارش در دسترس نیست'}  icon="🔻" accent="rose" />
      <Metric label="صف خرید" value={breadth?.queues?.available ? fa(breadth.queues.buy) : 'در دسترس نیست'} sub={breadth?.queues?.available ? 'از ' + fa(breadth.queues.classifiedSymbols) + ' نماد' : 'داده سفارش در دسترس نیست'}  icon="🔺" accent="emerald" />
      <Metric label="تعداد معاملات" value={data?.totalTrades == null ? '—' : fa(data.totalTrades)}  icon="🧾" accent="slate" />
      <Metric label="ارزش معاملات نسبت به میانگین" value={breadth?.marketValueVsAverage?.available && breadth.marketValueVsAverage.changePercent != null ? pct(breadth.marketValueVsAverage.changePercent) : 'در دسترس نیست'} sub={breadth?.marketValueVsAverage?.available ? 'میانگین ' + fa(breadth.marketValueVsAverage.sampleDays) + ' روز معاملاتی' : 'به سابقه روزانه معتبر نیاز دارد'}  icon="💹" accent="orange" />
      <Metric label="نمادهای مثبت" value={breadth ? fa(breadth.positive) : '—'} sub={breadth ? 'سهم از بازار: ' + pct(breadth.positivePercent) : 'آمار در دسترس نیست'}  icon="🟢" accent="green" />
      <Metric label="نمادهای منفی" value={breadth ? fa(breadth.negative) : '—'} sub={breadth ? 'سهم از بازار: ' + pct(breadth.negativePercent == null ? null : -breadth.negativePercent) : 'آمار در دسترس نیست'}  icon="🔴" accent="red" />
    </div>

    <section className="mi-visual-section" aria-label="نمای تحلیلی سه‌بعدی"><div className="mi-section-heading"><span className="mi-section-index">۰۱</span><div><h2><span className="mi-heading-icon mi-icon-pulse" aria-hidden="true">💓</span>نمای زنده سه‌بعدی نبض بازار</h2></div></div><MarketIndices3DVisuals data={data} score={score.value} /></section>

    <div className="mi-dashboard-overview mi-overview-grid"><article className={`${card} mi-score-card xl:col-span-2`}>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="mi-card-title text-lg font-black text-[var(--color-text-primary)]"><span className="mi-heading-icon mi-icon-status" aria-hidden="true">🌟</span>وضعیت کلی بازار رونیا</h2><p className="mt-1 text-xs text-slate-500">{score.detail}</p></div><span className={`rounded-full px-3 py-1 text-sm font-black ${score.value == null ? 'bg-slate-500/10 text-slate-500' : score.value >= 60 ? 'bg-emerald-500/10 text-emerald-500' : score.value <= 40 ? 'bg-rose-500/10 text-rose-500' : 'bg-amber-500/10 text-amber-500'}`}>{score.label}</span></div>
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center"><div className="flex h-28 w-28 shrink-0 flex-col items-center justify-center rounded-full border-8 border-sky-500/30"><strong className="text-3xl font-black tabular-nums text-[var(--color-text-primary)]">{score.value == null ? '—' : fa(score.value)}</strong><span className="text-xs text-slate-500">از ۱۰۰</span></div><div className="flex-1"><div className="h-3 overflow-hidden rounded-full bg-slate-500/15"><div className={`h-full rounded-full ${score.value == null ? 'bg-slate-400' : score.value >= 60 ? 'bg-emerald-500' : score.value <= 40 ? 'bg-rose-500' : 'bg-amber-500'}`} style={{ width: `${score.value ?? 0}%` }} /></div><div className="mt-2 flex justify-between text-xs text-slate-500"><span>تمایل منفی</span><span>متعادل</span><span>تمایل مثبت</span></div><p className="mt-3 text-sm text-slate-500">پوشش معیارهای معتبر: {fa(score.coverage)}٪ · وضعیت بر اساس قواعد شفاف و داده‌های موجود محاسبه می‌شود.</p><div className="mt-4 rounded-2xl border border-[var(--color-border)] p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-bold text-[var(--color-text-primary)]">قدرت حرکت بازار</span><span className={`rounded-full px-3 py-1 text-xs font-black ${marketStrength.label === 'قوی' ? 'bg-sky-500/10 text-sky-500' : marketStrength.label === 'متوسط' ? 'bg-amber-500/10 text-amber-500' : 'bg-slate-500/10 text-slate-500'}`}>{marketStrength.label}</span></div><p className="mt-2 text-xs leading-5 text-slate-500">{marketStrength.detail}</p></div></div></div>
      </article>
    </div>

      <article className={`${card} mi-breadth-card`}><h2 className="mi-card-title text-lg font-black text-[var(--color-text-primary)]"><span className="mi-heading-icon mi-icon-breadth" aria-hidden="true">🌐</span>قدرت و گستردگی بازار</h2><div className="mt-4 grid grid-cols-2 gap-3"><div className="rounded-2xl bg-emerald-500/10 p-3"><div className="text-sm font-bold text-emerald-600">مثبت</div><div className="mt-1 text-2xl font-black text-emerald-500">{fa(breadth?.positive)}</div><div className="text-xs text-slate-500">{pct(breadth?.positivePercent)}</div></div><div className="rounded-2xl bg-rose-500/10 p-3"><div className="text-sm font-bold text-rose-600">منفی</div><div className="mt-1 text-2xl font-black text-rose-500">{fa(breadth?.negative)}</div><div className="text-xs text-slate-500">{pct(breadth?.negativePercent == null ? null : -breadth.negativePercent)}</div></div></div><div className="mt-4 text-sm text-slate-500">وضعیت پهنا: <b className={tone(breadth ? breadth.positive - breadth.negative : null)}>{marketLabel}</b></div><div className="mt-3 text-xs text-slate-500">نسبت صعود به نزول: {breadth?.advanceDeclineRatio == null ? '—' : fa(breadth.advanceDeclineRatio, 2)} · خالص حجم حقیقی: {breadth?.realFlow?.available && breadth.realFlow.netRealBuyVolume != null ? fa(breadth.realFlow.netRealBuyVolume) + ' سهم' : 'در دسترس نیست'} <span className="block mt-1">خالص ارزش پول و سرانه فقط در صورت وجود مقادیر واقعی BRS محاسبه می‌شوند. حجم غیرعادی با خط مبنای میانگین ماهانه و صف‌ها فقط با قیمت‌های مجاز و دفتر سفارش معتبر تشخیص داده می‌شوند.</span></div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-[var(--color-border)] p-3"><div className="text-xs font-bold text-slate-500">نسبت حجم خرید حقیقی به فروش حقیقی</div><div className="mt-2 text-xl font-black text-[var(--color-text-primary)]">{breadth?.realFlow?.available && breadth.realFlow.totalRealSellVolume != null && breadth.realFlow.totalRealSellVolume > 0 && breadth.realFlow.totalRealBuyVolume != null ? fa(breadth.realFlow.totalRealBuyVolume / breadth.realFlow.totalRealSellVolume, 2) : '—'}</div><p className="mt-1 text-xs text-slate-500">نسبت حجم است؛ برای سرانه واقعی، ارزش معاملات حقیقی بر تعداد خریداران و فروشندگان حقیقی تقسیم می‌شود.</p></div>
        <div className="rounded-2xl border border-[var(--color-border)] p-3"><div className="text-xs font-bold text-slate-500">نمادهای دارای حجم غیرعادی</div><div className="mt-2 text-xl font-black text-[var(--color-text-primary)]">{breadth?.abnormalVolume?.available ? fa(breadth.abnormalVolume.count) : 'در دسترس نیست'}</div><p className="mt-1 text-xs text-slate-500">{breadth?.abnormalVolume?.available ? `حجم امروز حداقل ${fa(breadth.abnormalVolume.multiplier)} برابر میانگین ماهانه BRS؛ فقط نمادهای دارای خط مبنای معتبر` : 'میانگین ماهانه معتبر برای تشخیص در دسترس نیست.'}</p></div>
        <div className="rounded-2xl border border-[var(--color-border)] p-3"><div className="text-xs font-bold text-slate-500">مشارکت نمادها در حرکت بازار</div><div className="mt-2 text-xl font-black text-[var(--color-text-primary)]">{breadth?.available && breadth.total > 0 ? fa(breadth.positivePercent, 1) + '٪ مثبت' : '—'}</div><p className="mt-1 text-xs text-slate-500">از {breadth?.available ? fa(breadth.total) : '—'} نماد طبقه‌بندی‌شده؛ پوشش داده {breadth?.available ? fa(breadth.coveragePercent, 1) + '٪' : '—'}.</p></div>
      </div></article>

    <section className="mi-dashboard-history mi-feature-card" aria-label="روند تاریخی بازار"><div className="mi-section-heading"><div><h2><span className="mi-heading-icon mi-icon-history" aria-hidden="true">📈</span>روند تاریخی بازار</h2></div></div>
      <MarketRadarHistoryChart />
    </section>

    <article className={`${card} mi-dashboard-alerts mi-feature-card`}><div className="mb-4"><h2 className="mi-card-title text-lg font-black text-[var(--color-text-primary)]"><span className="mi-heading-icon mi-icon-alert" aria-hidden="true">🚨</span>هشدارهای تحلیلی</h2><p className="mt-1 text-xs text-slate-500">هشدارها بر اساس قواعد و داده‌های همین دریافت ساخته می‌شوند؛ سیگنال خرید یا فروش نیستند.</p></div>{alerts.length ? <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{alerts.map((alert, index) => <div key={`${alert.title}-${index}`} className={`rounded-2xl border p-4 ${alert.kind === 'warning' ? 'border-amber-500/20 bg-amber-500/5' : 'border-sky-500/20 bg-sky-500/5'}`}><div className={`font-black ${alert.kind === 'warning' ? 'text-amber-500' : 'text-sky-500'}`}>{alert.title}</div><p className="mt-2 text-sm leading-6 text-[var(--color-text-primary)]">{alert.detail}</p></div>)}</div> : <p className="rounded-2xl bg-slate-500/5 p-4 text-sm text-slate-500">در داده‌های فعلی هشدار فعالی شناسایی نشد؛ این به معنی نبود ریسک نیست.</p>}</article>

    <article className={`${card} mi-dashboard-heatmap mi-feature-card`}>
      <div className="mb-4">
        <h2 className="mi-card-title text-lg font-black text-[var(--color-text-primary)]"><span className="mi-heading-icon mi-icon-heatmap" aria-hidden="true">🧩</span>نقشه حرارتی صنایع</h2>
        <p className="mt-1 text-xs text-slate-500">برای مشاهده قیمت و درصد تغییر نمادها روی کارت صنعت کلیک کنید.</p>
      </div>
      <IndustryHeatmap rows={breadth?.sectors.rows ?? []} symbols={industrySymbols} symbolsLoading={industrySymbolsLoading} symbolsAvailable={industrySymbolsAvailable} />
    </article>
  </section>;
};

export default MarketIndicesDashboard;
