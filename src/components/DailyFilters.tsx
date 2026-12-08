import React, { useEffect, useMemo, useState } from 'react';
import { getDailyFilters, getDailyScreenerUniverse } from '../services/dailyFiltersService';
import { getSocket } from '../services/socketService';
import type { DailyFilterRow } from '../services/dailyFiltersService';

type SortKey = 'change' | 'buyPower' | 'volume' | 'value' | 'pe' | 'symbol';
type Preset = {
  id: string;
  label: string;
  positiveOnly: boolean;
  minChange: string;
  minBuyPower: string;
  minVolumeRatio: string;
  maxPe: string;
  minRealMoneyFlow: string;
  minTradeValue: string;
  minRealBuyers: string;
  maxRealSellers: string;
  minFreeFloat: string;
  minVolumeToBaseRatio: string;
  sector: string;
  search: string;
  minRsi: string; maxRsi: string; minTechnicalScore: string;
  technicalTrend: string; macdCrossover: string; macdDirection: string; bollingerPosition: string; priceVsSma20: string; priceVsSma50: string; priceVsEma20: string; priceVsEma50: string;
};
type FilterView = {
  id: string;
  label: string;
  count: number;
  updatedAt: string | null;
  rows: DailyFilterRow[];
};

const PRESET_KEY = 'ronia_professional_screener_presets_v1';

const FILTER_CARD_PALETTE = [
  '#60a5fa', '#34d399', '#c084fc', '#fbbf24', '#fb7185',
  '#22d3ee', '#818cf8', '#2dd4bf', '#fdba74', '#e879f9',
  '#a3e635', '#38bdf8', '#f472b6', '#a78bfa', '#f87171',
  '#fde047', '#4ade80', '#94a3b8', '#a8a29e', '#a1a1aa', '#d4d4d8'
];

const fmt = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : new Intl.NumberFormat('fa-IR', { maximumFractionDigits: digits }).format(value);

const pct = (value: number | null | undefined) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : `${value > 0 ? '+' : ''}${new Intl.NumberFormat('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}٪`;

const tone = (value: number | null | undefined) =>
  value === null || value === undefined
    ? 'text-slate-400'
    : value > 0
      ? 'text-emerald-400'
      : value < 0
        ? 'text-rose-400'
        : 'text-slate-400';

const sortValue = (row: DailyFilterRow, key: SortKey): number | string => {
  switch (key) {
    case 'change': return row.lastChangePercent;
    case 'buyPower': return row.buyPower;
    case 'volume': return row.volume;
    case 'value': return row.value;
    case 'pe': return row.pe;
    case 'symbol': return row.symbol;
    default: return 0;
  }
};

const ProfessionalScreener: React.FC = () => {
  const [filters, setFilters] = useState<FilterView[]>([]);
  const [selectedFilterId, setSelectedFilterId] = useState<string | null>(null);
  const [universeRows, setUniverseRows] = useState<DailyFilterRow[]>([]);
  const [universeAvailable, setUniverseAvailable] = useState(false);
  const [universeCount, setUniverseCount] = useState(0);
  const [universeUpdatedAt, setUniverseUpdatedAt] = useState<string | null>(null);
  const [marketOpen, setMarketOpen] = useState(false);
  const [dataStatus, setDataStatus] = useState<'LIVE' | 'CACHED' | 'UNAVAILABLE'>('UNAVAILABLE');
  const [dataSource, setDataSource] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [positiveOnly, setPositiveOnly] = useState(false);
  const [minChange, setMinChange] = useState('');
  const [minBuyPower, setMinBuyPower] = useState('');
  const [minVolumeRatio, setMinVolumeRatio] = useState('');
  const [maxPe, setMaxPe] = useState('');
  const [minRealMoneyFlow, setMinRealMoneyFlow] = useState('');
  const [minTradeValue, setMinTradeValue] = useState('');
  const [minRealBuyers, setMinRealBuyers] = useState('');
  const [maxRealSellers, setMaxRealSellers] = useState('');
  const [minFreeFloat, setMinFreeFloat] = useState('');
  const [minVolumeToBaseRatio, setMinVolumeToBaseRatio] = useState('');
  const [sector, setSector] = useState('');
  const [minRsi, setMinRsi] = useState('');
  const [maxRsi, setMaxRsi] = useState('');
  const [minTechnicalScore, setMinTechnicalScore] = useState('');
  const [technicalTrend, setTechnicalTrend] = useState('');
  const [macdCrossover, setMacdCrossover] = useState('');
  const [macdDirection, setMacdDirection] = useState('');
  const [bollingerPosition, setBollingerPosition] = useState('');
  const [priceVsEma20, setPriceVsEma20] = useState('');
  const [priceVsEma50, setPriceVsEma50] = useState('');
  const [priceVsSma20, setPriceVsSma20] = useState('');
  const [priceVsSma50, setPriceVsSma50] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('change');
  const [sortDesc, setSortDesc] = useState(true);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [presetName, setPresetName] = useState('');

  const load = async (force = false) => {
    try {
      if (force) setRefreshing(true);
      else setLoading(true);
      setError('');
      const [result, universe] = await Promise.all([
        getDailyFilters(force).catch((filtersError) => {
          console.warn('[DailyFilters] Preset filters unavailable; continuing with ALL SYMBOLS:', filtersError);
          return null;
        }),
        getDailyScreenerUniverse(),
      ]);
      setFilters(result?.filters || []);
      setUniverseRows(universe.success && Array.isArray(universe.rows) ? universe.rows : []);
      setUniverseAvailable(Boolean(universe.success && Array.isArray(universe.rows)));
      setUniverseCount(Number(universe.meta?.symbolCount || universe.rows?.length || 0));
      setUniverseUpdatedAt(universe.meta?.snapshotUpdatedAt || null);
      setMarketOpen(Boolean(result?.marketStatus?.isOpen));
      setDataStatus(result?.meta?.status || 'UNAVAILABLE');
      setDataSource(result?.meta?.source);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'خطا در دریافت داده‌های غربالگر';
      setError(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void load();
    try {
      const raw = localStorage.getItem(PRESET_KEY);
      if (raw) setPresets(JSON.parse(raw) as Preset[]);
    } catch {
      setPresets([]);
    }
    const socket = getSocket();
    const refresh = () => { void load(true); };
    socket?.on('market-snapshot:updated', refresh);
    socket?.on('daily-filters:updated', refresh);
    socket?.on('connect', refresh);
    const timer = window.setInterval(() => {
      if (!socket?.connected) refresh();
    }, 300_000);
    return () => {
      window.clearInterval(timer);
      socket?.off('market-snapshot:updated', refresh);
      socket?.off('daily-filters:updated', refresh);
      socket?.off('connect', refresh);
    };
  }, []);

  const sourceRows = useMemo(
    () => universeRows.filter((row) => row.lastPrice > 0 && row.volume > 0 && row.value > 0),
    [universeRows],
  );

  const rows = useMemo(() => {
    const minChangeValue = minChange === '' ? null : Number(minChange);
    const minBuyPowerValue = minBuyPower === '' ? null : Number(minBuyPower);
    const minVolumeRatioValue = minVolumeRatio === '' ? null : Number(minVolumeRatio);
    const maxPeValue = maxPe === '' ? null : Number(maxPe);
    const minRealMoneyFlowValue = minRealMoneyFlow === '' ? null : Number(minRealMoneyFlow);
    const minTradeValueValue = minTradeValue === '' ? null : Number(minTradeValue);
    const minRealBuyersValue = minRealBuyers === '' ? null : Number(minRealBuyers);
    const maxRealSellersValue = maxRealSellers === '' ? null : Number(maxRealSellers);
    const minFreeFloatValue = minFreeFloat === '' ? null : Number(minFreeFloat);
    const minVolumeToBaseRatioValue = minVolumeToBaseRatio === '' ? null : Number(minVolumeToBaseRatio);
    const minRsiValue = minRsi === '' ? null : Number(minRsi);
    const maxRsiValue = maxRsi === '' ? null : Number(maxRsi);
    const minTechnicalScoreValue = minTechnicalScore === '' ? null : Number(minTechnicalScore);
    const query = search.trim().toLocaleLowerCase('fa-IR');
    const sectorQuery = sector.trim().toLocaleLowerCase('fa-IR');

    return sourceRows
      .filter((row) => !query || `${row.symbol} ${row.name || ''}`.toLocaleLowerCase('fa-IR').includes(query))
      .filter((row) => !positiveOnly || row.lastChangePercent > 0)
      .filter((row) => minChangeValue === null || (Number.isFinite(minChangeValue) && row.lastChangePercent >= minChangeValue))
      .filter((row) => minBuyPowerValue === null || (Number.isFinite(minBuyPowerValue) && row.buyPower >= minBuyPowerValue))
      .filter((row) => minVolumeRatioValue === null || (Number.isFinite(minVolumeRatioValue) && (row.volumeRatio1m || 0) >= minVolumeRatioValue))
      .filter((row) => maxPeValue === null || (Number.isFinite(maxPeValue) && row.pe > 0 && row.pe <= maxPeValue))
      .filter((row) => minRealMoneyFlowValue === null || (Number.isFinite(minRealMoneyFlowValue) && row.realMoneyFlow >= minRealMoneyFlowValue))
      .filter((row) => minTradeValueValue === null || (Number.isFinite(minTradeValueValue) && row.value >= minTradeValueValue))
      .filter((row) => minRealBuyersValue === null || (Number.isFinite(minRealBuyersValue) && row.realBuyCount >= minRealBuyersValue))
      .filter((row) => maxRealSellersValue === null || (Number.isFinite(maxRealSellersValue) && row.realSellCount <= maxRealSellersValue))
      .filter((row) => minFreeFloatValue === null || (Number.isFinite(minFreeFloatValue) && row.freeFloatPercent >= minFreeFloatValue))
      .filter((row) => minVolumeToBaseRatioValue === null || (Number.isFinite(minVolumeToBaseRatioValue) && row.volumeToBaseRatio >= minVolumeToBaseRatioValue))
      .filter((row) => !sectorQuery || (row.sector || '').toLocaleLowerCase('fa-IR').includes(sectorQuery))
      .filter((row) => minRsiValue === null || (row.technicalCacheAvailable === true && Number.isFinite(minRsiValue) && row.rsi != null && row.rsi >= minRsiValue))
      .filter((row) => maxRsiValue === null || (row.technicalCacheAvailable === true && Number.isFinite(maxRsiValue) && row.rsi != null && row.rsi <= maxRsiValue))
      .filter((row) => minTechnicalScoreValue === null || (row.technicalCacheAvailable === true && Number.isFinite(minTechnicalScoreValue) && row.technicalScore != null && row.technicalScore >= minTechnicalScoreValue))
      .filter((row) => !technicalTrend || (row.technicalCacheAvailable === true && row.technicalTrend === technicalTrend))
      .filter((row) => !macdCrossover || (row.technicalCacheAvailable === true && row.macdCrossover === macdCrossover))
      .filter((row) => !macdDirection || (row.technicalCacheAvailable === true && row.macdLine != null && (macdDirection === 'positive' ? row.macdLine > 0 : row.macdLine < 0)))
      .filter((row) => !bollingerPosition || (row.technicalCacheAvailable === true && row.bollingerPosition === bollingerPosition))
      .filter((row) => !priceVsSma20 || (row.technicalCacheAvailable === true && row.sma20 != null && (priceVsSma20 === 'above' ? row.lastPrice > row.sma20 : row.lastPrice < row.sma20)))
      .filter((row) => !priceVsSma50 || (row.technicalCacheAvailable === true && row.sma50 != null && (priceVsSma50 === 'above' ? row.lastPrice > row.sma50 : row.lastPrice < row.sma50)))
      .filter((row) => !priceVsEma20 || (row.technicalCacheAvailable === true && row.ema20 != null && (priceVsEma20 === 'above' ? row.lastPrice > row.ema20 : row.lastPrice < row.ema20)))
      .filter((row) => !priceVsEma50 || (row.technicalCacheAvailable === true && row.ema50 != null && (priceVsEma50 === 'above' ? row.lastPrice > row.ema50 : row.lastPrice < row.ema50)))
      .sort((a, b) => {
        const av = sortValue(a, sortKey);
        const bv = sortValue(b, sortKey);
        const comparison = typeof av === 'string' && typeof bv === 'string'
          ? av.localeCompare(bv, 'fa')
          : Number(av) - Number(bv);
        return sortDesc ? -comparison : comparison;
      });
  }, [sourceRows, search, positiveOnly, minChange, minBuyPower, minVolumeRatio, maxPe, minRealMoneyFlow, minTradeValue, minRealBuyers, maxRealSellers, minFreeFloat, minVolumeToBaseRatio, sector, minRsi, maxRsi, minTechnicalScore, technicalTrend, macdCrossover, macdDirection, bollingerPosition, priceVsSma20, priceVsSma50, priceVsEma20, priceVsEma50, sortKey, sortDesc]);

  const selectedFilter = filters.find((item) => item.id === selectedFilterId) || null;
  const displayedRows = useMemo(() => {
    const baseRows = selectedFilter ? selectedFilter.rows : rows;
    return [...baseRows].sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      const comparison = typeof av === 'string' && typeof bv === 'string'
        ? av.localeCompare(bv, 'fa')
        : Number(av) - Number(bv);
      return sortDesc ? -comparison : comparison;
    });
  }, [selectedFilter, rows, sortKey, sortDesc]);

  const reset = () => {
    setSearch('');
    setPositiveOnly(false);
    setMinChange('');
    setMinBuyPower('');
    setMinVolumeRatio('');
    setMaxPe('');
    setMinRealMoneyFlow('');
    setMinTradeValue('');
    setMinRealBuyers('');
    setMaxRealSellers('');
    setMinFreeFloat('');
    setMinVolumeToBaseRatio('');
    setSector('');
    setMinRsi(''); setMaxRsi(''); setMinTechnicalScore('');
    setTechnicalTrend(''); setMacdCrossover(''); setMacdDirection(''); setBollingerPosition(''); setPriceVsSma20(''); setPriceVsSma50(''); setPriceVsEma20(''); setPriceVsEma50('');
    setSelectedFilterId(null);
  };

  const savePreset = () => {
    const label = presetName.trim();
    if (!label) return;
    const next: Preset[] = [
      ...presets.filter((item) => item.label !== label),
      { id: `${Date.now()}`, label, positiveOnly, minChange, minBuyPower, minVolumeRatio, maxPe, minRealMoneyFlow, minTradeValue, minRealBuyers, maxRealSellers, minFreeFloat, minVolumeToBaseRatio, sector, search, minRsi, maxRsi, minTechnicalScore, technicalTrend, macdCrossover, macdDirection, bollingerPosition, priceVsSma20, priceVsSma50, priceVsEma20, priceVsEma50 },
    ];
    setPresets(next);
    localStorage.setItem(PRESET_KEY, JSON.stringify(next));
    setPresetName('');
  };

  const applyPreset = (preset: Preset) => {
    setPositiveOnly(preset.positiveOnly);
    setMinChange(preset.minChange);
    setMinBuyPower(preset.minBuyPower);
    setMinVolumeRatio(preset.minVolumeRatio);
    setMaxPe(preset.maxPe);
    setMinRealMoneyFlow(preset.minRealMoneyFlow || '');
    setMinTradeValue(preset.minTradeValue || '');
    setMinRealBuyers(preset.minRealBuyers || '');
    setMaxRealSellers(preset.maxRealSellers || '');
    setMinFreeFloat(preset.minFreeFloat || '');
    setMinVolumeToBaseRatio(preset.minVolumeToBaseRatio || '');
    setSector(preset.sector || '');
    setMinRsi(preset.minRsi || ''); setMaxRsi(preset.maxRsi || ''); setMinTechnicalScore(preset.minTechnicalScore || '');
    setTechnicalTrend(preset.technicalTrend || ''); setMacdCrossover(preset.macdCrossover || ''); setMacdDirection(preset.macdDirection || ''); setBollingerPosition(preset.bollingerPosition || ''); setPriceVsSma20(preset.priceVsSma20 || ''); setPriceVsSma50(preset.priceVsSma50 || ''); setPriceVsEma20(preset.priceVsEma20 || ''); setPriceVsEma50(preset.priceVsEma50 || '');
    setSearch(preset.search);
  };

  const removePreset = (id: string) => {
    const next = presets.filter((item) => item.id !== id);
    setPresets(next);
    localStorage.setItem(PRESET_KEY, JSON.stringify(next));
  };


  return (
    <section dir="rtl" className="page-shell professional-screener-page space-y-5">
      <header className="rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-black text-[var(--color-text-primary)]">غربالگر حرفه‌ای</h1>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${marketOpen ? 'bg-emerald-500/10 text-emerald-400' : 'bg-slate-500/10 text-slate-400'}`}>
                {marketOpen ? 'بازار باز' : 'بازار بسته'}
              </span>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${dataStatus === 'LIVE' ? 'bg-emerald-500/10 text-emerald-300' : dataStatus === 'CACHED' ? 'bg-amber-500/10 text-amber-300' : 'bg-rose-500/10 text-rose-300'}`}>{dataStatus === 'LIVE' ? 'داده زنده' : dataStatus === 'CACHED' ? 'داده ذخیره‌شده' : 'داده در دسترس نیست'}</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">غربال نمادها با معیارهای قطعی بازار؛ بدون AI و بدون تولید داده مصنوعی{dataSource ? ` · منبع: ${dataSource}` : ''}</p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <article className="rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 lg:col-span-3">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-black text-[var(--color-text-primary)]">معیارهای غربال</h2><p className="text-xs text-slate-500">ترکیب معیارها روی تمام نمادهای snapshot مرکزی ALL SYMBOLS</p></div>
            <button onClick={reset} className="text-xs font-bold text-sky-300">پاک‌سازی فیلترها</button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-xs text-slate-500">جستجوی نماد/نام<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="مثلاً فملی" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل درصد تغییر<input value={minChange} onChange={(e) => setMinChange(e.target.value)} type="number" step="0.1" placeholder="مثلاً ۲" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل قدرت خرید<input value={minBuyPower} onChange={(e) => setMinBuyPower(e.target.value)} type="number" step="0.1" placeholder="مثلاً ۱.۵" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل نسبت حجم به ماه<input value={minVolumeRatio} onChange={(e) => setMinVolumeRatio(e.target.value)} type="number" step="0.1" placeholder="مثلاً ۲" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداکثر P/E<input value={maxPe} onChange={(e) => setMaxPe(e.target.value)} type="number" step="0.1" placeholder="مثلاً ۱۲" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="flex items-end"><span className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm font-bold text-slate-300"><input type="checkbox" checked={positiveOnly} onChange={(e) => setPositiveOnly(e.target.checked)} className="h-4 w-4 accent-emerald-500" /> فقط نمادهای مثبت</span></label>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs text-slate-500">حداقل خالص ورود پول حقیقی<input value={minRealMoneyFlow} onChange={(e) => setMinRealMoneyFlow(e.target.value)} type="number" placeholder="بزرگ‌تر از صفر = ورود پول" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل ارزش معاملات<input value={minTradeValue} onChange={(e) => setMinTradeValue(e.target.value)} type="number" placeholder="بر اساس واحد منبع داده" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل تعداد خریداران حقیقی<input value={minRealBuyers} onChange={(e) => setMinRealBuyers(e.target.value)} type="number" min="0" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداکثر تعداد فروشندگان حقیقی<input value={maxRealSellers} onChange={(e) => setMaxRealSellers(e.target.value)} type="number" min="0" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل شناوری (درصد)<input value={minFreeFloat} onChange={(e) => setMinFreeFloat(e.target.value)} type="number" min="0" max="100" step="0.1" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">حداقل نسبت حجم به حجم مبنا<input value={minVolumeToBaseRatio} onChange={(e) => setMinVolumeToBaseRatio(e.target.value)} type="number" min="0" step="0.1" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
            <label className="text-xs text-slate-500">گروه صنعت<input value={sector} onChange={(e) => setSector(e.target.value)} placeholder="جستجوی گروه صنعت" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 outline-none" /></label>
          </div>
          <div className="mt-4 rounded-2xl border border-violet-400/20 bg-violet-400/5 p-3">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-black text-violet-200">معیارهای تکنیکال · کش مرکزی</h3><span className="text-[11px] text-slate-400">محاسبه‌شده از ۱۲۰ کندل؛ بدون درخواست تاریخچه هنگام فیلتر</span></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-xs text-slate-400">حداقل RSI<input value={minRsi} onChange={(e) => setMinRsi(e.target.value)} type="number" min="0" max="100" step="1" placeholder="مثلاً ۴۰" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200" /></label>
              <label className="text-xs text-slate-400">حداکثر RSI<input value={maxRsi} onChange={(e) => setMaxRsi(e.target.value)} type="number" min="0" max="100" step="1" placeholder="مثلاً ۷۰" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200" /></label>
              <label className="text-xs text-slate-400">حداقل امتیاز تکنیکال<input value={minTechnicalScore} onChange={(e) => setMinTechnicalScore(e.target.value)} type="number" min="0" max="100" step="1" placeholder="مثلاً ۶۵" className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200" /></label>
              <label className="text-xs text-slate-400">روند تکنیکال<select value={technicalTrend} onChange={(e) => setTechnicalTrend(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">همه روندها</option><option value="صعودی">صعودی</option><option value="نزولی">نزولی</option><option value="خنثی">خنثی</option></select></label>
              <label className="text-xs text-slate-400">کراس MACD<select value={macdCrossover} onChange={(e) => setMacdCrossover(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">بدون محدودیت</option><option value="صعودی">کراس صعودی</option><option value="نزولی">کراس نزولی</option><option value="بدون کراس">بدون کراس</option></select></label>
              <label className="text-xs text-slate-400">قیمت نسبت به SMA20<select value={priceVsSma20} onChange={(e) => setPriceVsSma20(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">مهم نیست</option><option value="above">بالاتر از SMA20</option><option value="below">پایین‌تر از SMA20</option></select></label>
              <label className="text-xs text-slate-400">قیمت نسبت به EMA20<select value={priceVsEma20} onChange={(e) => setPriceVsEma20(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">مهم نیست</option><option value="above">بالاتر از EMA20</option><option value="below">پایین‌تر از EMA20</option></select></label>
              <label className="text-xs text-slate-400">قیمت نسبت به EMA50<select value={priceVsEma50} onChange={(e) => setPriceVsEma50(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">مهم نیست</option><option value="above">بالاتر از EMA50</option><option value="below">پایین‌تر از EMA50</option></select></label>
              <label className="text-xs text-slate-400">جهت MACD<select value={macdDirection} onChange={(e) => setMacdDirection(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">مهم نیست</option><option value="positive">بالاتر از صفر</option><option value="negative">پایین‌تر از صفر</option></select></label>
              <label className="text-xs text-slate-400">موقعیت بولینگر<select value={bollingerPosition} onChange={(e) => setBollingerPosition(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">همه وضعیت‌ها</option><option value="بالاتر از باند بالایی">بالاتر از باند بالایی</option><option value="پایین‌تر از باند پایینی">پایین‌تر از باند پایینی</option><option value="نیمه بالایی">نیمه بالایی</option><option value="نیمه پایینی">نیمه پایینی</option></select></label>
              <label className="text-xs text-slate-400">قیمت نسبت به SMA50<select value={priceVsSma50} onChange={(e) => setPriceVsSma50(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200"><option value="">مهم نیست</option><option value="above">بالاتر از SMA50</option><option value="below">پایین‌تر از SMA50</option></select></label>
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <button type="button" onClick={() => setSelectedFilterId(null)} disabled={!universeAvailable} className="rounded-xl bg-sky-500 px-5 py-2.5 text-sm font-extrabold text-white shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50">
              اعمال فیلتر معیارهای غربال
            </button>
          </div>
        </article>

        <article className="rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <h2 className="font-black text-[var(--color-text-primary)]">مرتب‌سازی</h2>
          <div className="mt-3 space-y-2">
            <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className="w-full rounded-xl border border-white/10 bg-[var(--color-surface)] px-3 py-2 text-sm text-slate-200">
              <option value="change">درصد تغییر</option><option value="buyPower">قدرت خرید</option><option value="volume">حجم</option><option value="value">ارزش</option><option value="pe">P/E</option><option value="symbol">نام نماد</option>
            </select>
            <button onClick={() => setSortDesc((value) => !value)} className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-bold text-slate-300">{sortDesc ? 'نزولی ↓' : 'صعودی ↑'}</button>
          </div>
        </article>
      </div>

      <div className="rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div><h2 className="font-black text-[var(--color-text-primary)]">فیلترهای آماده بازار</h2><p className="text-xs text-slate-500">این فهرست‌ها مستقل‌اند؛ فیلترساز اختصاصی روی کل نمادهای کش ALL SYMBOLS اجرا می‌شود.</p></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{filters.map((item, index) => { const palette = FILTER_CARD_PALETTE[index % FILTER_CARD_PALETTE.length]; const active = selectedFilterId === item.id; return <button type="button" key={item.id} onClick={() => setSelectedFilterId(item.id)} aria-pressed={active} style={{ backgroundColor: palette, borderColor: active ? '#0f172a' : 'rgba(15,23,42,0.22)', color: '#172033', boxShadow: active ? '0 0 0 3px rgba(56,189,248,0.35)' : '0 2px 7px rgba(15,23,42,0.12)' }} className="w-full min-w-0 rounded-xl border-2 px-3 py-2 text-center text-xs font-extrabold transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-sky-400">{item.label} <span style={{ backgroundColor: 'rgba(15,23,42,0.14)', color: '#172033' }} className="mr-1 inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 font-extrabold">{fmt(item.count)}</span></button>; })}</div></div>

        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-2xl bg-white/[0.03] p-3"><div className="text-xs text-slate-500">کل نمادهای کش</div><div className="mt-1 text-xl font-black text-slate-200">{fmt(universeCount)}</div></div>
          <div className="rounded-2xl bg-white/[0.03] p-3"><div className="text-xs text-slate-500">{selectedFilter ? 'نمادهای فیلتر آماده' : 'نتیجه غربال اختصاصی'}</div><div className="mt-1 text-xl font-black text-slate-200">{fmt(displayedRows.length)}</div></div>
          <div className="rounded-2xl bg-white/[0.03] p-3"><div className="text-xs text-slate-500">مثبت</div><div className="mt-1 text-xl font-black text-emerald-400">{fmt(displayedRows.filter((row) => row.lastChangePercent > 0).length)}</div></div>
          <div className="rounded-2xl bg-white/[0.03] p-3"><div className="text-xs text-slate-500">میانگین قدرت خرید</div><div className="mt-1 text-xl font-black text-sky-300">{displayedRows.length ? fmt(displayedRows.reduce((sum, row) => sum + (row.buyPower || 0), 0) / displayedRows.length, 2) : '—'}</div></div>
          <div className="rounded-2xl bg-white/[0.03] p-3"><div className="text-xs text-slate-500">آخرین بروزرسانی کش</div><div className="mt-1 text-sm font-black text-slate-200">{universeUpdatedAt ? new Date(universeUpdatedAt).toLocaleTimeString('fa-IR') : '—'}</div></div>
        </div>

        {selectedFilter && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/20 bg-sky-400/5 px-3 py-2 text-xs text-sky-200"><span>نمایش فیلتر آماده: <strong>{selectedFilter.label}</strong> · {fmt(selectedFilter.rows.length)} نماد</span><button type="button" onClick={() => setSelectedFilterId(null)} className="rounded-lg bg-white/10 px-3 py-1.5 font-bold">بازگشت به فیلترساز اختصاصی</button></div>}
        {loading ? <div className="py-16 text-center text-sm text-slate-500">در حال دریافت داده بازار…</div> : error && !selectedFilter ? <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-8 text-center text-sm text-rose-300">{error}<button onClick={() => void load(true)} disabled={refreshing} className="mr-3 inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 disabled:opacity-50">{refreshing ? <span aria-hidden="true" className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}{refreshing ? 'در حال تلاش…' : 'تلاش مجدد'}</button></div> : !selectedFilter && !universeAvailable ? <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-10 text-center text-sm text-rose-300">کش کامل ALL SYMBOLS در دسترس نیست؛ فیلترساز برای جلوگیری از نمایش نتایج ناقص اجرا نشده است.</div> : !displayedRows.length ? <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-10 text-center text-sm text-slate-500">{selectedFilter ? 'این فیلتر آماده در حال حاضر نمادی برای نمایش ندارد.' : 'با معیارهای فعلی نمادی پیدا نشد.'}</div> : (
          <div className="overflow-x-auto rounded-2xl border border-white/5">
            <table className="min-w-[1150px] w-full text-xs text-right">
              <thead className="bg-white/[0.03] text-slate-500"><tr>{['#','نماد','قدرت خرید','آخرین','پایانی','تغییر','حجم','ارزش','حجم ماه','P/E','RSI','روند تکنیکال','امتیاز تکنیکال','MACD','خرید حقیقی','فروش حقیقی','خالص پول حقیقی','خریداران حقیقی','فروشندگان حقیقی','شناوری','حجم/مبنا','صنعت'].map((heading) => <th key={heading} className="px-3 py-3 font-bold">{heading}</th>)}</tr></thead>
              <tbody>{displayedRows.map((row, index) => <tr key={row.symbol} className="border-t border-white/5 hover:bg-white/[0.025]">
                <td className="px-3 py-3 text-slate-500">{fmt(index + 1)}</td>
                <td className="px-3 py-3 font-black text-slate-200">{row.symbol}</td>
                <td className="px-3 py-3 font-bold text-sky-300">{fmt(row.buyPower, 2)}</td>
                <td className="px-3 py-3 tabular-nums text-slate-300">{fmt(row.lastPrice)}</td>
                <td className="px-3 py-3 tabular-nums text-slate-300">{fmt(row.closingPrice)}</td>
                <td className={`px-3 py-3 font-black ${tone(row.lastChangePercent)}`}>{pct(row.lastChangePercent)}</td>
                <td className="px-3 py-3 tabular-nums text-slate-300">{fmt(row.volume)}</td>
                <td className="px-3 py-3 tabular-nums text-slate-300">{fmt(row.value)}</td>
                <td className="px-3 py-3 font-bold text-violet-300">{row.volumeAvg1m ? fmt(row.volumeAvg1m) : '—'}</td>
                <td className="px-3 py-3">{row.pe ? fmt(row.pe, 2) : '—'}</td>
                <td className="px-3 py-3">{row.technicalCacheAvailable ? fmt(row.rsi, 1) : '—'}</td>
                <td className="px-3 py-3">{row.technicalCacheAvailable ? row.technicalTrend || '—' : '—'}</td>
                <td className="px-3 py-3">{row.technicalCacheAvailable ? fmt(row.technicalScore, 0) : '—'}</td>
                <td className="px-3 py-3">{row.technicalCacheAvailable ? row.macdCrossover || '—' : '—'}</td>
                <td className="px-3 py-3 text-emerald-300">{fmt(row.realBuyVolume)}</td>
                <td className="px-3 py-3 text-rose-300">{fmt(row.realSellVolume)}</td>
                <td className={`px-3 py-3 font-bold ${tone(row.realMoneyFlow)}`}>{fmt(row.realMoneyFlow)}</td>
                <td className="px-3 py-3">{fmt(row.realBuyCount)}</td>
                <td className="px-3 py-3">{fmt(row.realSellCount)}</td>
                <td className="px-3 py-3">{row.freeFloatPercent > 0 ? pct(row.freeFloatPercent) : '—'}</td>
                <td className="px-3 py-3">{row.volumeToBaseRatio > 0 ? fmt(row.volumeToBaseRatio, 2) : '—'}</td>
                <td className="px-3 py-3">{row.sector || '—'}</td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="font-black text-[var(--color-text-primary)]">فیلترهای ذخیره‌شده</h2><p className="text-xs text-slate-500">در مرورگر شما ذخیره می‌شوند و وابسته به AI نیستند.</p></div>
          <div className="flex gap-2"><input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="نام فیلتر جدید" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200" /><button onClick={savePreset} disabled={!presetName.trim()} className="rounded-xl bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-300 disabled:opacity-40">ذخیره</button></div>
        </div>
        {presets.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{presets.map((preset) => <div key={preset.id} className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03]"><button onClick={() => applyPreset(preset)} className="px-3 py-2 text-xs font-bold text-slate-300">{preset.label}</button><button onClick={() => removePreset(preset.id)} className="px-2 py-2 text-xs text-rose-300" aria-label={`حذف ${preset.label}`}>×</button></div>)}</div>}
      </div>
    </section>
  );
};

export default ProfessionalScreener;
