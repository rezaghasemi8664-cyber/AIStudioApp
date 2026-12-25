import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import type { PortfolioItem, AnalysisResult, PortfolioAlertType, StoredUser, PortfolioOptimizationResult } from '../types';
import * as analysisUsageService from '../services/analysisUsageService';
import * as portfolioService from '../services/portfolioService';
import { getSocket, onAllSymbolsSnapshotUpdated } from '../services/socketService';
import { getCached, invalidateCachedGet } from '../services/apiClient';
import { useNotification } from './NotificationSystem';
import { PlusIcon, TrashIcon, SparklesIcon, ChevronDownIcon, CheckCircleIcon, XCircleIcon, XMarkIcon } from './Icons';
import SoldPortfolioSection from './SoldPortfolioSection';
import JalaliDatePicker from './JalaliDatePicker';
import { formatPortfolioDate, formatPortfolioDateTime } from '../utils/portfolioDate';
import PortfolioMonitorAlerts from './PortfolioMonitorAlerts';

interface AnalyzedPortfolioItem extends PortfolioItem { name?: string; currentPrice?: number | null; lastKnownPrice?: number | null; lastTradeDate?: string | null; priceSource?: 'SNAPSHOT' | 'HISTORY' | null; priceDate?: string | null; valuationStatus?: 'LIVE' | 'HALTED' | 'NO_RECENT_TRADES' | 'UNAVAILABLE'; dataStatus?: 'LIVE' | 'CACHED' | 'UNAVAILABLE'; source?: string | null; changePercent?: number | null; fetchedAt?: string | null; stale?: boolean; analysis?: AnalysisResult; analysisLoading?: boolean; analysisError?: string; }
interface PortfolioOptimizationView extends PortfolioOptimizationResult { totalCurrentValue: number; totalCost: number; totalPnl: number; totalPnlPercent: number; symbolCount: number; realizedPnl: number; realizedPnlPercent: number; realizedCostBasis: number; realizedTradeCount: number; }
const formatNumber = (num: number) => Number(num || 0).toLocaleString('fa-IR');
const formatJalaliDate = (value: string) => formatPortfolioDate(value);
const formatPercent = (value: number) => Number(value).toLocaleString('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayJalali = () => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '/');
function normalizeJalaliDate(value: string) { return value.replace(/[^0-9۰-۹/]/g, '').replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[\/]+/g, '/').replace(/^\/+|\/+$/g, ''); }
function jalaliDateValue(value: string): { year: number; month: number; day: number } | null { const m = normalizeJalaliDate(value).match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/); return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null; }
function normalizeAnalysis(raw: AnalysisResult, symbol: string): AnalysisResult { const recommendationRaw = String(raw?.recommendation || '').toUpperCase(); const recommendation = recommendationRaw.includes('BUY') || recommendationRaw.includes('خرید') ? 'BUY' : recommendationRaw.includes('SELL') || recommendationRaw.includes('فروش') ? 'SELL' : 'HOLD'; return { ...raw, symbol, recommendation, currentPrice: Number(raw?.currentPrice || raw?.closingPrice || 0) }; }
const PnLDisplay: React.FC<{ value: number; isPercent?: boolean }> = ({ value, isPercent = false }) => { if (!Number.isFinite(value)) return null; const color = value > 0 ? 'text-[var(--color-positive)]' : value < 0 ? 'text-[var(--color-negative)]' : 'text-gray-500 dark:text-gray-400'; const sign = value > 0 ? '+' : ''; return <span className={`font-mono font-bold ${color}`}>{isPercent ? `${sign}${formatPercent(value)}٪` : `${sign}${formatNumber(Math.round(value))}`}</span>; };
interface CardProps { item: AnalyzedPortfolioItem; onRemove: (id: string) => void; onEdit: (item: AnalyzedPortfolioItem) => void; isOnline: boolean; isRefreshing: boolean; }
const PortfolioItemCard: React.FC<CardProps> = ({ item, onRemove, onEdit, isRefreshing }) => {
  const [open, setOpen] = useState(false);
  const livePrice = Number(item.currentPrice);
  const historicalPrice = Number(item.lastKnownPrice);
  const hasLivePrice = Number.isFinite(livePrice) && livePrice > 0;
  const hasHistoricalPrice = !hasLivePrice && Number.isFinite(historicalPrice) && historicalPrice > 0;
  const valuationPrice = hasLivePrice ? livePrice : hasHistoricalPrice ? historicalPrice : null;
  const hasValuationPrice = valuationPrice != null;
  const hasAnalysis = !!item.analysis && Number(item.analysis.currentPrice) > 0;
  const costBasis = item.entryPrice * item.quantity;
  const currentValue = hasValuationPrice ? valuationPrice * item.quantity : null;
  const pnl = currentValue == null ? null : currentValue - costBasis;
  const pnlPercent = pnl == null || costBasis <= 0 ? null : (pnl / costBasis) * 100;
  const waitingForPrice = !hasValuationPrice && item.dataStatus === 'UNAVAILABLE';
  const RecommendationIcon = item.analysis?.recommendation === 'BUY' ? CheckCircleIcon : item.analysis?.recommendation === 'SELL' ? XCircleIcon : null;
  const recommendationColor = item.analysis?.recommendation === 'BUY' ? 'text-[var(--color-positive)]' : item.analysis?.recommendation === 'SELL' ? 'text-[var(--color-negative)]' : 'text-yellow-500';
  const historicalStatus = item.valuationStatus === 'HALTED' ? 'متوقف' : 'بدون معامله در آخرین روزهای بازار';

  return <div className="rounded-lg shadow-md" style={{ backgroundColor: 'var(--portfolio-item-card-bg)', color: 'var(--portfolio-item-card-color)', borderWidth: 'var(--portfolio-item-card-border-width)', borderStyle: 'var(--portfolio-item-card-border-style)', borderColor: 'var(--portfolio-item-card-border-color)' }}>
    {(item.analysisLoading || isRefreshing || waitingForPrice) && <div className="px-4 pt-3"><div role="status" aria-live="polite" className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${item.analysisLoading || isRefreshing ? 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300'}`}>
      {(item.analysisLoading || isRefreshing) && <span aria-hidden="true" className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />}
      {item.analysisLoading ? 'در حال محاسبه تحلیل نماد…' : isRefreshing ? 'در حال به‌روزرسانی قیمت واقعی…' : 'در انتظار دریافت قیمت معتبر'}
    </div></div>}
    <div className="p-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0 flex-1">{RecommendationIcon && <RecommendationIcon className="flex-shrink-0" />}<div className="min-w-0">
        <h3 className="text-xl font-bold text-cyan-600 dark:text-cyan-400">{item.symbol}</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{item.name || item.symbol}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">{formatNumber(item.quantity)} سهم × {formatNumber(item.entryPrice)} ریال</p>
        {hasValuationPrice && <p className={`mt-1 text-xs font-semibold ${hasHistoricalPrice ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{hasHistoricalPrice ? 'آخرین قیمت ثبت‌شده' : 'قیمت فعلی'}: {formatNumber(valuationPrice as number)} ریال{hasHistoricalPrice && item.lastTradeDate ? ` · ${formatJalaliDate(item.lastTradeDate)} · ${historicalStatus}` : ''}</p>}
      </div></div>
      <div className="flex items-center gap-1 sm:gap-2">
        {hasValuationPrice && <div className="text-right hidden md:block"><PnLDisplay value={pnl as number} /><br /><PnLDisplay value={pnlPercent as number} isPercent />{hasHistoricalPrice && <div className="text-[10px] text-amber-600">بر مبنای قیمت تاریخی</div>}</div>}
        <button onClick={() => onEdit(item)} className="px-2 py-1 text-xs font-semibold text-cyan-600 hover:bg-cyan-50 dark:hover:bg-cyan-900/30 rounded" title="ویرایش سهم">ویرایش</button>
        <button onClick={() => onRemove(item.id)} className="p-2 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-full" title="حذف سهم"><TrashIcon /></button>
        <button onClick={() => setOpen(v => !v)} className="p-2 text-gray-500" title="جزئیات"><ChevronDownIcon className={open ? 'rotate-180 transition-transform' : 'transition-transform'} /></button>
      </div>
    </div>
    {open && <div className="border-t p-4 space-y-4" style={{ borderColor: 'var(--portfolio-item-card-border-color)' }}>
      {item.analysisError && <p className="text-sm text-center font-semibold text-[var(--color-negative)]">{item.analysisError}</p>}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-center">
        <div><p className="text-xs text-gray-500">تاریخ خرید</p><p className="font-semibold font-mono">{formatJalaliDate(item.entryDate)}</p></div>
        <div><p className="text-xs text-gray-500">قیمت ورود (ریال)</p><p className="font-semibold">{formatNumber(item.entryPrice)}</p></div>
        <div><p className="text-xs text-gray-500">{hasLivePrice ? 'قیمت مبنا' : 'آخرین قیمت معامله'}</p><p className="font-semibold">{hasValuationPrice ? formatNumber(valuationPrice as number) : '—'}</p>{hasHistoricalPrice && <p className="text-[11px] text-amber-600">{item.lastTradeDate ? formatJalaliDate(item.lastTradeDate) : 'تاریخ نامشخص'}</p>}</div>
        <div><p className="text-xs text-gray-500">{hasHistoricalPrice ? 'ارزش برآوردی' : 'ارزش کل'}</p><p className="font-semibold">{currentValue == null ? '—' : formatNumber(currentValue)}</p></div>
        <div><p className="text-xs text-gray-500">{hasHistoricalPrice ? 'سود/زیان برآوردی' : 'سود/زیان'}</p>{pnl == null ? <span>داده در دسترس نیست</span> : <><PnLDisplay value={pnl} /><br /><PnLDisplay value={pnlPercent as number} isPercent /></>}</div>
      </div>
      {hasHistoricalPrice && <p className="text-xs text-center text-amber-700 dark:text-amber-400">این ارزش‌گذاری بر اساس آخرین معامله ثبت‌شده است و قیمت زنده محسوب نمی‌شود. وضعیت نماد: {historicalStatus}.</p>}
      {hasAnalysis && <div className="text-sm space-y-2 pt-3 border-t" style={{ borderColor: 'var(--portfolio-item-card-border-color)' }}><p className={`font-bold text-lg ${recommendationColor}`}>توصیه: {item.analysis!.recommendation === 'BUY' ? 'خرید / افزایش' : item.analysis!.recommendation === 'SELL' ? 'فروش / خروج' : 'نگهداری'}</p><p className="leading-7">{item.analysis!.summary}</p>{item.analysis!.exitPrice && <p><strong>توصیه خروج:</strong> {item.analysis!.exitPrice}</p>}</div>}
      {hasLivePrice && <p className="text-xs text-center text-gray-500">منبع قیمت: {item.source || 'BRS'}{item.stale ? ' — داده ذخیره‌شده' : ' — داده زنده'}</p>}
      {!hasValuationPrice && !item.analysisError && !item.analysisLoading && <p className="text-center text-gray-500">قیمت معتبر در اسنپ‌شات و تاریخچه بازار پیدا نشد؛ هیچ مقدار ساختگی نمایش داده نمی‌شود.</p>}
    </div>}
  </div>;
};

type PortfolioMonitorMarketRow = {
  symbol: string; name?: string | null; lastPrice?: number | null; lastTradedPrice?: number | null; lastChange?: number | null; lastChangePercent?: number | null;
  closingPrice?: number | null; closingChange?: number | null; closingChangePercent?: number | null;
};
type PortfolioMonitorSnapshot = { symbols: PortfolioMonitorMarketRow[]; snapshotUpdatedAt?: string | null };
const PORTFOLIO_MONITOR_ENDPOINT = '/market/all-symbols';
const normalizePortfolioSymbol = (value: unknown) => String(value ?? '').normalize('NFKC').trim().toUpperCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200f\u200e\s]/g, '');
const PortfolioMonitorCard: React.FC<{ items: AnalyzedPortfolioItem[] }> = ({ items }) => {
  const [snapshot, setSnapshot] = useState<PortfolioMonitorSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);
  const loadSnapshot = useCallback(async () => {
    const sequence = ++requestSequence.current;
    try {
      const response: any = await getCached(PORTFOLIO_MONITOR_ENDPOINT, 300000);
      const data = response?.data?.data ?? response?.data ?? null;
      if (sequence !== requestSequence.current) return;
      if (response?.success && Array.isArray(data?.symbols)) { setSnapshot(data); setError(''); }
      else if (!data) setError('اسنپ‌شات نمادهای بازار در دسترس نیست.');
    } catch { if (sequence === requestSequence.current) setError('دریافت اسنپ‌شات بازار ناموفق بود.'); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const refresh = () => { invalidateCachedGet(PORTFOLIO_MONITOR_ENDPOINT); void loadSnapshot(); };
    const unsubscribe = onAllSymbolsSnapshotUpdated(refresh);
    void loadSnapshot();
    return () => { requestSequence.current += 1; unsubscribe(); };
  }, [loadSnapshot]);
  const holdings = useMemo(() => {
    const grouped = new Map<string, { symbol: string; name: string; quantity: number; totalCost: number; currentPrice: number | null; lastKnownPrice: number | null; lastTradeDate: string | null; priceSource?: AnalyzedPortfolioItem['priceSource']; priceDate?: string | null; valuationStatus?: AnalyzedPortfolioItem['valuationStatus'] }>();
    items.forEach(item => {
      const symbol = normalizePortfolioSymbol(item.symbol);
      const quantity = Number(item.quantity); const entryPrice = Number(item.entryPrice);
      if (!symbol || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) return;
      const existing = grouped.get(symbol);
      const snapshotPrice = Number(item.currentPrice);
      const historicalPrice = Number(item.lastKnownPrice);
      const validSnapshotPrice = Number.isFinite(snapshotPrice) && snapshotPrice > 0 ? snapshotPrice : null;
      const validHistoricalPrice = !validSnapshotPrice && Number.isFinite(historicalPrice) && historicalPrice > 0 ? historicalPrice : null;
      if (existing) {
        existing.quantity += quantity;
        existing.totalCost += quantity * entryPrice;
        if ((!existing.name || existing.name === existing.symbol) && item.name) existing.name = item.name;
        if (existing.currentPrice == null && validSnapshotPrice != null) existing.currentPrice = validSnapshotPrice;
        if (existing.lastKnownPrice == null && validHistoricalPrice != null) existing.lastKnownPrice = validHistoricalPrice;
        if (!existing.lastTradeDate && item.lastTradeDate) existing.lastTradeDate = item.lastTradeDate;
        if (!existing.priceSource && item.priceSource) existing.priceSource = item.priceSource;
        if (!existing.priceDate && item.priceDate) existing.priceDate = item.priceDate;
        if (!existing.valuationStatus && item.valuationStatus) existing.valuationStatus = item.valuationStatus;
      } else grouped.set(symbol, { symbol, name: item.name || symbol, quantity, totalCost: quantity * entryPrice, currentPrice: validSnapshotPrice, lastKnownPrice: validHistoricalPrice, lastTradeDate: item.lastTradeDate || null, priceSource: item.priceSource, priceDate: item.priceDate || null, valuationStatus: item.valuationStatus });
    });
    const marketRows = new Map((snapshot?.symbols || []).map(row => [normalizePortfolioSymbol(row.symbol), row]));
    return Array.from(grouped.values()).map(holding => {
      const market = marketRows.get(holding.symbol);
      const close = Number(market?.closingPrice); const last = Number(market?.lastPrice);
      const hasClose = Number.isFinite(close) && close > 0; const hasLast = (Number.isFinite(last) && last > 0) || (Number.isFinite(Number(market?.lastTradedPrice)) && Number(market?.lastTradedPrice) > 0);
      const snapshotPrice = Number(holding.currentPrice);
      const historicalPrice = Number(holding.lastKnownPrice);
      const hasResolvedSnapshotPrice = Number.isFinite(snapshotPrice) && snapshotPrice > 0;
      const hasHistoricalPrice = !hasResolvedSnapshotPrice && Number.isFinite(historicalPrice) && historicalPrice > 0;
      // The exact same resolved price drives cards, composition, optimization and monitoring valuation.
      const valuationPrice = hasResolvedSnapshotPrice ? snapshotPrice : hasHistoricalPrice ? historicalPrice : null;
      const averageEntry = holding.totalCost / holding.quantity;
      const currentValue = valuationPrice == null ? null : holding.quantity * valuationPrice;
      const pnl = currentValue == null ? null : currentValue - holding.totalCost;
      const pnlPercent = pnl == null || holding.totalCost <= 0 ? null : pnl / holding.totalCost * 100;
      return { ...holding, market, averageEntry, currentValue, pnl, pnlPercent, hasClose, hasLast, hasResolvedSnapshotPrice, hasHistoricalPrice, valuationPrice };
    });
  }, [items, snapshot]);
  const numberText = (value: unknown) => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('fa-IR', { maximumFractionDigits: 2 });
  const changeClass = (value: unknown) => value == null || !Number.isFinite(Number(value)) || Number(value) === 0 ? 'text-gray-500' : Number(value) > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400';
  const changeText = (value: unknown, percent = false) => value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value) > 0 ? '+' : ''}${numberText(value)}${percent ? '٪' : ''}`;
  return <section className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-50 px-4 py-3 dark:bg-gray-800">
      <div><h3 className="font-bold text-lg">پایش سبد سهام</h3><p className="mt-1 text-xs text-gray-500">تجمیع سبد سهام</p></div>
      <div className="text-xs text-gray-500">{snapshot?.snapshotUpdatedAt ? `آخرین به‌روزرسانی: ${formatPortfolioDateTime(snapshot.snapshotUpdatedAt)}` : ''}</div>
    </div>
    {loading && !snapshot ? <div className="p-5 text-center text-sm text-gray-500">در حال دریافت اطلاعات بازار…</div> : holdings.length === 0 && error && !snapshot ? <div className="p-5 text-center text-sm text-amber-600">{error}</div> : holdings.length === 0 ? <div className="p-5 text-center text-sm text-gray-500">سبد سهام برای پایش خالی است.</div> :
      <div className="overflow-x-auto"><table className="min-w-[1450px] w-full border-collapse text-xs">
        <thead className="bg-gray-50 text-gray-600 dark:bg-gray-800/70 dark:text-gray-300"><tr>
          {['نماد','نام نماد','تعداد کل سهم','میانگین موزون ورود (ریال)','قیمت مبنا از اسنپ‌شات (ریال)','تغییر لحظه‌ای','درصد تغییر لحظه‌ای','قیمت پایانی (ریال)','تغییر پایانی','درصد تغییر پایانی','آخرین قیمت ثبت‌شده (ریال)','تاریخ آخرین معامله','ارزش کل بر اساس قیمت مبنا (ریال)','سود/زیان (ریال)','درصد سود/زیان'].map(label => <th key={label} className="whitespace-nowrap px-3 py-3 text-center font-semibold">{label}</th>)}
        </tr></thead><tbody>{holdings.map(row => <tr key={row.symbol} className="border-t border-gray-100 hover:bg-gray-50/70 dark:border-gray-700 dark:hover:bg-gray-800/40">
          <td className="px-3 py-3 text-center font-bold" dir="ltr">{row.symbol}</td><td className="whitespace-nowrap px-3 py-3 text-center">{row.name}</td>
          <td className="px-3 py-3 text-center">{numberText(row.quantity)}</td><td className="px-3 py-3 text-center">{numberText(row.averageEntry)}</td>
          <td className={`px-3 py-3 text-center font-semibold ${changeClass(row.market?.lastChange)}`}>{row.hasLast ? numberText(Number(row.market?.lastPrice) > 0 ? row.market?.lastPrice : row.market?.lastTradedPrice) : row.hasResolvedSnapshotPrice ? numberText(row.valuationPrice) : '—'}</td>
          <td className={`px-3 py-3 text-center ${changeClass(row.market?.lastChange)}`}>{changeText(row.hasResolvedSnapshotPrice ? row.market?.lastChange : null)}</td><td className={`px-3 py-3 text-center ${changeClass(row.hasResolvedSnapshotPrice ? row.market?.lastChangePercent : null)}`}>{changeText(row.hasResolvedSnapshotPrice ? row.market?.lastChangePercent : null, true)}</td>
          <td className={`px-3 py-3 text-center font-semibold ${changeClass(row.market?.closingChange)}`}>{row.hasClose ? numberText(row.market?.closingPrice) : numberText(row.valuationPrice)}</td>
          <td className={`px-3 py-3 text-center ${changeClass(row.market?.closingChange)}`}>{changeText(row.hasResolvedSnapshotPrice ? row.market?.closingChange : null)}</td><td className={`px-3 py-3 text-center ${changeClass(row.hasResolvedSnapshotPrice ? row.market?.closingChangePercent : null)}`}>{changeText(row.hasResolvedSnapshotPrice ? row.market?.closingChangePercent : null, true)}</td>
          <td className={`px-3 py-3 text-center font-semibold ${row.hasHistoricalPrice ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500'}`}>{row.hasHistoricalPrice ? numberText(row.lastKnownPrice) : '—'}{row.hasHistoricalPrice && <div className="text-[10px]">آخرین قیمت ثبت‌شده از تاریخچه خام</div>}</td>
          <td className="px-3 py-3 text-center">{row.hasHistoricalPrice && (row.priceDate || row.lastTradeDate) ? formatJalaliDate((row.priceDate || row.lastTradeDate) as string) : '—'}</td>
          <td className="px-3 py-3 text-center">{row.currentValue == null ? '—' : numberText(row.currentValue)}{row.hasHistoricalPrice && <div className="text-[10px] text-amber-600">برآوردی</div>}</td><td className={`px-3 py-3 text-center font-semibold ${changeClass(row.pnl)}`}>{row.pnl == null ? '—' : numberText(row.pnl)}</td><td className={`px-3 py-3 text-center font-semibold ${changeClass(row.pnlPercent)}`}>{row.pnlPercent == null ? '—' : changeText(row.pnlPercent, true)}</td>
        </tr>)}</tbody></table></div>}
    <PortfolioMonitorAlerts symbols={holdings.map(item => ({ symbol: item.symbol, name: item.name }))} />
  </section>;
};

interface PortfolioProps { onAlertChange: (alertType: PortfolioAlertType) => void; currentUser: StoredUser; isOnline: boolean; }
type EditState = { id: string; symbol: string; name: string; entryPrice: string; quantity: string; entryDate: string } | null;
const Portfolio: React.FC<PortfolioProps> = ({ onAlertChange, currentUser, isOnline }) => {
 const { addNotification } = useNotification(); const [portfolio,setPortfolio]=useState<AnalyzedPortfolioItem[]>([]); const [loading,setLoading]=useState(true); const [quoteRefreshLoading,setQuoteRefreshLoading]=useState(false); const [newSymbol,setNewSymbol]=useState(''); const [newName,setNewName]=useState(''); const [newPrice,setNewPrice]=useState(''); const [newQuantity,setNewQuantity]=useState(''); const [newDate,setNewDate]=useState(todayJalali()); const [newDatePicker,setNewDatePicker]=useState<{ year:number; month:number; day:number } | null>(jalaliDateValue(todayJalali())); const [editState,setEditState]=useState<EditState>(null); const [optimizationResult,setOptimizationResult]=useState<PortfolioOptimizationView|null>(null); const [optimizationLoading,setOptimizationLoading]=useState(false); const [optimizationError,setOptimizationError]=useState<string|null>(null); const [bulkAnalysisLoading,setBulkAnalysisLoading]=useState(false); const [bulkAnalysisProgress,setBulkAnalysisProgress]=useState({current:0,total:0}); const portfolioRef=useRef(portfolio); portfolioRef.current=portfolio;
 const loadPortfolio=useCallback(async()=>{setLoading(true);try{
    const dbItems=await portfolioService.getPortfolio();
    setPortfolio(dbItems as AnalyzedPortfolioItem[]);
    setLoading(false);
    if(isOnline && dbItems.length){
      setQuoteRefreshLoading(true);
      try{
        const liveItems=await portfolioService.refreshPortfolioQuotes();
        setPortfolio(liveItems as AnalyzedPortfolioItem[]);
      }catch(error){
        console.warn('[Portfolio] BRS quote refresh failed:',error);
      }finally{setQuoteRefreshLoading(false);}
    }
  }catch(error:any){console.error('[Portfolio] load failed:',error);addNotification(error?.response?.data?.message||'دریافت سبد سهام از سرور ناموفق بود.','error');setLoading(false);}},[addNotification,isOnline]);
 const refreshPortfolioFromSnapshot = useCallback(async () => {
   if (!isOnline || !portfolioRef.current.length) return;
   setQuoteRefreshLoading(true);
   try {
     const updatedItems = await portfolioService.refreshPortfolioQuotes();
     setPortfolio(updatedItems as AnalyzedPortfolioItem[]);
   } catch (error) {
     console.warn('[Portfolio] automatic snapshot quote refresh failed:', error);
   } finally {
     setQuoteRefreshLoading(false);
   }
 }, [isOnline]);
 useEffect(()=>{loadPortfolio();},[loadPortfolio]);
 useEffect(() => {
   const socket = getSocket();
   if (!socket) return;
   const refresh = () => { void refreshPortfolioFromSnapshot(); };
   socket.on('market-snapshot:updated', refresh);
   socket.on('connect', refresh);
   return () => {
     socket.off('market-snapshot:updated', refresh);
     socket.off('connect', refresh);
   };
 }, [refreshPortfolioFromSnapshot]);
 useEffect(()=>{const hasSell=portfolio.some(item=>item.analysis?.recommendation==='SELL');const hasBuy=portfolio.some(item=>item.analysis?.recommendation==='BUY');onAlertChange(hasSell?'sell':hasBuy?'buy':'none');},[portfolio,onAlertChange]);
 const resetAddForm=()=>{setNewSymbol('');setNewName('');setNewPrice('');setNewQuantity('');const today=todayJalali();setNewDate(today);setNewDatePicker(jalaliDateValue(today));};
 const handleAddItem=async(e:React.FormEvent)=>{e.preventDefault();if(!isOnline)return addNotification('برای افزودن سهم باید آنلاین باشید.','error');const symbol=newSymbol.trim().toUpperCase();const name=newName.trim()||symbol;const price=Number(newPrice);const quantity=Number(newQuantity);const entryDate=normalizeJalaliDate(newDate);if(!symbol||!name||!Number.isFinite(price)||price<=0||!Number.isFinite(quantity)||quantity<=0||!/\d{4}\/\d{1,2}\/\d{1,2}/.test(entryDate))return addNotification('نماد، نام، قیمت، تعداد و تاریخ خرید معتبر الزامی است.','error');try{const created=await portfolioService.addPortfolioItem({symbol,name,entryPrice:price,quantity,entryDate});setPortfolio(prev=>[...prev,created as AnalyzedPortfolioItem]);resetAddForm();addNotification(`سهم ${symbol} در دیتابیس ذخیره شد.`,'info');}catch(error:any){addNotification(error?.response?.data?.message||'ذخیره سهم ناموفق بود.','error');}};
 const handleRemoveItem=async(id:string)=>{if(!isOnline)return addNotification('برای حذف سهم باید آنلاین باشید.','error');if(!window.confirm('آیا از حذف این سهم از سبد اطمینان دارید؟'))return;try{await portfolioService.deletePortfolioItem(id);setPortfolio(prev=>prev.filter(item=>item.id!==id));addNotification('سهم از سبد و دیتابیس حذف شد.','info');}catch(error:any){addNotification(error?.response?.data?.message||'حذف سهم ناموفق بود.','error');}};
 const startEdit=(item:AnalyzedPortfolioItem)=>setEditState({id:item.id,symbol:item.symbol,name:item.name||item.symbol,entryPrice:String(item.entryPrice),quantity:String(item.quantity),entryDate:item.entryDate});
 const saveEdit=async(e:React.FormEvent)=>{e.preventDefault();if(!editState)return;const symbol=editState.symbol.trim().toUpperCase();const name=editState.name.trim()||symbol;const entryPrice=Number(editState.entryPrice);const quantity=Number(editState.quantity);const entryDate=normalizeJalaliDate(editState.entryDate);if(!symbol||!name||!Number.isFinite(entryPrice)||entryPrice<=0||!Number.isFinite(quantity)||quantity<=0||!/\d{4}\/\d{1,2}\/\d{1,2}/.test(entryDate))return addNotification('اطلاعات ویرایش‌شده معتبر نیست.','error');try{const updated=await portfolioService.updatePortfolioItem(editState.id,{symbol,name,entryPrice,quantity,entryDate});setPortfolio(prev=>prev.map(item=>item.id===editState.id?{...(updated as AnalyzedPortfolioItem),analysis:undefined,analysisError:undefined}:item));setEditState(null);addNotification(`اطلاعات ${symbol} در دیتابیس به‌روزرسانی شد.`,'info');}catch(error:any){addNotification(error?.response?.data?.message||'ویرایش سهم ناموفق بود.','error');}};
 const handleBulkAnalysis=useCallback(async()=>{if(!isOnline)return addNotification('برای به‌روزرسانی قیمت‌ها باید آنلاین باشید.','error');if(!portfolioRef.current.length)return addNotification('سبد سهام خالی است.','error');if(bulkAnalysisLoading)return;setBulkAnalysisLoading(true);setQuoteRefreshLoading(true);setBulkAnalysisProgress({current:0,total:portfolioRef.current.length});try{
    const liveItems=await portfolioService.refreshPortfolioQuotes();
    setPortfolio(liveItems as AnalyzedPortfolioItem[]);
    setBulkAnalysisProgress({current:portfolioRef.current.length,total:portfolioRef.current.length});
    addNotification('قیمت‌های واقعی سبد از BRS به‌روزرسانی شد.','info');
  }catch(error:any){addNotification(error?.message||'به‌روزرسانی قیمت‌های سبد ناموفق بود.','error');}finally{setBulkAnalysisLoading(false);setQuoteRefreshLoading(false);}},[addNotification,bulkAnalysisLoading,isOnline]);
 const handleOptimizePortfolio=async()=>{if(!isOnline)return addNotification('برای محاسبه سبد باید آنلاین باشید.','error');if(!portfolio.length)return addNotification('سبد سهام خالی است.','error');setOptimizationLoading(true);setOptimizationError(null);setOptimizationResult(null);try{const grouped=new Map<string,{symbol:string;name?:string;totalQuantity:number;totalCost:number;currentPrice:number|null}>();portfolio.forEach(item=>{const symbol=String(item.symbol||'').trim().toUpperCase();if(!symbol)return;const quantity=Number(item.quantity);const entryPrice=Number(item.entryPrice);if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(entryPrice)||entryPrice<=0)return;const livePrice=Number(item.currentPrice);const historicalPrice=Number(item.lastKnownPrice);const currentPrice=Number.isFinite(livePrice)&&livePrice>0?livePrice:Number.isFinite(historicalPrice)&&historicalPrice>0?historicalPrice:null;const existing=grouped.get(symbol);if(existing){existing.totalQuantity+=quantity;existing.totalCost+=entryPrice*quantity;if(existing.currentPrice==null&&currentPrice!=null)existing.currentPrice=currentPrice;if(!existing.name&&item.name)existing.name=item.name;}else{grouped.set(symbol,{symbol,name:item.name,totalQuantity:quantity,totalCost:entryPrice*quantity,currentPrice});}});const symbolCount=grouped.size;const holdings=Array.from(grouped.values()).filter(item=>item.currentPrice!=null).map(item=>{const currentPrice=item.currentPrice as number;const averageEntryPrice=item.totalCost/item.totalQuantity;const currentValue=currentPrice*item.totalQuantity;const pnl=currentValue-item.totalCost;const pnlPercent=item.totalCost>0?(pnl/item.totalCost)*100:0;return{symbol:item.symbol,name:item.name,totalQuantity:item.totalQuantity,averageEntryPrice,totalCost:item.totalCost,currentPrice,currentValue,pnl,pnlPercent};});if(!holdings.length){setOptimizationError('برای هیچ نماد موجود در سبد قیمت واقعی در دسترس نیست؛ محاسبه سبد انجام نشد.');return;}const totalCost=holdings.reduce((sum,item)=>sum+item.totalCost,0);const totalCurrentValue=holdings.reduce((sum,item)=>sum+item.currentValue,0);const totalPnl=totalCurrentValue-totalCost;const totalPnlPercent=totalCost>0?(totalPnl/totalCost)*100:0;const realized=await portfolioService.getSoldTrades();const realizedPnl=Number(realized?.realizedPnl||0);const realizedCostBasis=Number(realized?.costBasis||0);const realizedTradeCount=Array.isArray(realized?.trades)?realized.trades.length:0;const realizedPnlPercent=realizedCostBasis>0?(realizedPnl/realizedCostBasis)*100:0;const suggestions: PortfolioOptimizationResult['suggestions'] = holdings.map(item=>({symbol:item.symbol,action:item.pnlPercent>5?'INCREASE':item.pnlPercent<-5?'DECREASE':'HOLD',reason:item.pnlPercent>5?'سود تحقق‌نیافته بالاتر از ۵٪ بر اساس قیمت واقعی بازار است.':item.pnlPercent<-5?'زیان تحقق‌نیافته بیشتر از ۵٪ بر اساس قیمت واقعی بازار است.':'تغییر قیمت در محدوده ۵٪- تا ۵٪ قرار دارد.'}));setOptimizationResult({summary:'محاسبه سبد بر اساس معاملات ثبت‌شده انجام شد؛ در نبود قیمت جاری، آخرین قیمت معتبر ثبت‌شده مبنای ارزش‌گذاری برآوردی قرار گرفته است.',suggestions,totalCurrentValue,totalCost,totalPnl,totalPnlPercent,symbolCount,realizedPnl,realizedPnlPercent,realizedCostBasis,realizedTradeCount,holdingsSummary:holdings});}catch(error:any){setOptimizationError(error?.message||'محاسبه سبد ناموفق بود.');}finally{setOptimizationLoading(false);}}; const pieData=useMemo(()=>{const grouped=new Map<string,{name:string;value:number}>();portfolio.forEach(item=>{const symbol=String(item.symbol||'').trim().toUpperCase();const livePrice=Number(item.currentPrice);const historicalPrice=Number(item.lastKnownPrice);const price=Number.isFinite(livePrice)&&livePrice>0?livePrice:historicalPrice;const quantity=Number(item.quantity);if(!symbol||!Number.isFinite(price)||price<=0||!Number.isFinite(quantity)||quantity<=0)return;const value=price*quantity;const existing=grouped.get(symbol);if(existing)existing.value+=value;else grouped.set(symbol,{name:symbol,value});});return Array.from(grouped.values());},[portfolio]); const COLORS=['#06b6d4','#14b8a6','#8b5cf6','#ec4899','#f59e0b','#6366f1'];
 return <div className="page-shell portfolio-page space-y-5" dir="rtl"><h2 className="text-2xl font-bold text-cyan-600 dark:text-cyan-400 mb-2">مدیریت سبد سهام</h2>{pieData.length>0&&<div className="p-4 rounded-lg shadow-md mb-8 bg-gray-50 dark:bg-gray-800/50"><h3 className="text-lg font-semibold mb-2 text-center">ترکیب سبد دارایی</h3><ResponsiveContainer width="100%" height={250}><PieChart><Pie data={pieData} cx="50%" cy="50%" outerRadius={80} dataKey="value">{pieData.map((_,i)=><Cell key={i} fill={COLORS[i%COLORS.length]}/>)}</Pie><Tooltip formatter={(v:number)=>`${formatNumber(v)} ریال`}/><Legend/></PieChart></ResponsiveContainer></div>}<div className="p-4 rounded-lg shadow-md mb-8" style={{backgroundColor:'var(--portfolio-add-form-bg)',color:'var(--portfolio-add-form-color)',borderWidth:'var(--portfolio-add-form-border-width)',borderStyle:'var(--portfolio-add-form-border-style)',borderColor:'var(--portfolio-add-form-border-color)'}}><h3 className="text-lg font-semibold mb-3">افزودن سهم جدید</h3><form onSubmit={handleAddItem}><div className="grid grid-cols-1 md:grid-cols-6 gap-3"><input value={newSymbol} onChange={e=>setNewSymbol(e.target.value.toUpperCase())} placeholder="نماد سهم" required className="border rounded px-3 py-2"/><input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="نام سهم" required className="border rounded px-3 py-2"/><input type="number" min="0" step="any" value={newPrice} onChange={e=>setNewPrice(e.target.value)} placeholder="قیمت ورود (ریال)" required className="border rounded px-3 py-2"/><input type="number" min="1" step="1" value={newQuantity} onChange={e=>setNewQuantity(e.target.value)} placeholder="تعداد سهم" required className="border rounded px-3 py-2"/><JalaliDatePicker value={newDatePicker} onChange={date=>{setNewDatePicker(date);setNewDate(`${date.year}/${String(date.month).padStart(2,'0')}/${String(date.day).padStart(2,'0')}`);}} placeholder="تاریخ خرید" /><button type="submit" disabled={!isOnline} className="font-bold rounded flex items-center justify-center gap-2 disabled:opacity-50" style={{backgroundColor:'var(--btn-primary-bg)',color:'var(--btn-primary-color)'}}><PlusIcon/> افزودن</button></div></form><p className="text-xs text-gray-500 mt-2">هر رکورد خرید مستقل ذخیره می‌شود و به‌عنوان یک Lot قابل تخصیص در فروش است.</p></div>{loading?<div className="text-center py-10">در حال دریافت سبد از دیتابیس...</div>:<div className="space-y-4">{portfolio.length?portfolio.map(item=><PortfolioItemCard key={item.id} item={item} onRemove={handleRemoveItem} onEdit={startEdit} isOnline={isOnline} isRefreshing={quoteRefreshLoading || bulkAnalysisLoading}/>):<div className="text-center py-10 bg-gray-100 dark:bg-gray-800/50 rounded-lg">سبد سهام شما خالی است.</div>}</div>}<PortfolioMonitorCard items={portfolio}/>{portfolio.length>0&&<div className="mt-8 flex flex-col sm:flex-row justify-center gap-3"><button onClick={handleBulkAnalysis} disabled={bulkAnalysisLoading||!isOnline} className="px-6 py-3 bg-cyan-600 text-white font-bold rounded-lg shadow-lg disabled:opacity-50 inline-flex items-center justify-center gap-2">{bulkAnalysisLoading?<><div className="w-5 h-5 border-2 border-t-transparent border-white rounded-full animate-spin"/> تحلیل {bulkAnalysisProgress.current} از {bulkAnalysisProgress.total}</>:<><SparklesIcon/> به‌روزرسانی قیمت واقعی سبد</>}</button><button onClick={handleOptimizePortfolio} disabled={optimizationLoading||bulkAnalysisLoading||!isOnline} className="px-6 py-3 bg-indigo-600 text-white font-bold rounded-lg shadow-lg disabled:opacity-50 inline-flex items-center justify-center gap-2">{optimizationLoading?<div className="w-5 h-5 border-2 border-t-transparent border-white rounded-full animate-spin"/>:<SparklesIcon/>} تحلیل و بهینه‌سازی کل سبد</button></div>}<SoldPortfolioSection lots={portfolio} isOnline={isOnline} onChanged={loadPortfolio}/>{optimizationError&&<div className="mt-4 p-3 rounded bg-red-50 text-red-700 text-center">{optimizationError}</div>}{editState&&<div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={()=>setEditState(null)}><form onSubmit={saveEdit} onClick={e=>e.stopPropagation()} className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-xl p-6 space-y-4"><div className="flex justify-between items-center"><h3 className="font-bold text-lg">ویرایش سهم</h3><button type="button" onClick={()=>setEditState(null)}><XMarkIcon className="h-5 w-5"/></button></div><div className="grid grid-cols-1 md:grid-cols-2 gap-3"><input value={editState.symbol} onChange={e=>setEditState({...editState,symbol:e.target.value.toUpperCase()})} placeholder="نماد" required className="border rounded px-3 py-2"/><input value={editState.name} onChange={e=>setEditState({...editState,name:e.target.value})} placeholder="نام سهم" required className="border rounded px-3 py-2"/><input type="number" min="0" step="any" value={editState.entryPrice} onChange={e=>setEditState({...editState,entryPrice:e.target.value})} placeholder="قیمت ورود (ریال)" required className="border rounded px-3 py-2"/><input type="number" min="1" step="1" value={editState.quantity} onChange={e=>setEditState({...editState,quantity:e.target.value})} placeholder="تعداد" required className="border rounded px-3 py-2"/><input value={editState.entryDate} onChange={e=>setEditState({...editState,entryDate:normalizeJalaliDate(e.target.value)})} placeholder="تاریخ خرید شمسی" required className="border rounded px-3 py-2" dir="ltr"/></div><button type="submit" className="w-full py-2 rounded font-bold bg-cyan-600 text-white">ذخیره تغییرات در دیتابیس</button></form></div>}{optimizationResult&&<div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={()=>setOptimizationResult(null)}><div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-2xl p-6 max-h-[80vh] overflow-y-auto" onClick={e=>e.stopPropagation()}><div className="flex justify-between items-center mb-5"><h3 className="font-bold text-lg">تحلیل و بهینه‌سازی سبد</h3><button onClick={()=>setOptimizationResult(null)}><XMarkIcon className="h-5 w-5"/></button></div><div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-6"><div className="p-3 rounded-lg bg-cyan-50 dark:bg-cyan-950/30"><p className="text-xs text-gray-500">ارزش کل دارایی‌های سبد</p><p className="text-lg font-bold text-cyan-700 dark:text-cyan-300">{formatNumber(optimizationResult.totalCurrentValue)} ریال</p></div><div className="p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/30"><p className="text-xs text-gray-500">بهای تمام‌شده کل سبد</p><p className="text-lg font-bold text-indigo-700 dark:text-indigo-300">{formatNumber(optimizationResult.totalCost)} ریال</p></div><div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-800"><p className="text-xs text-gray-500">سود/زیان کل سبد</p><PnLDisplay value={optimizationResult.totalPnl}/></div><div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-800"><p className="text-xs text-gray-500">درصد سود/زیان کل سبد</p><PnLDisplay value={optimizationResult.totalPnlPercent} isPercent /></div><div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-800"><p className="text-xs text-gray-500">تعداد کل نمادها</p><p className="text-lg font-bold">{formatNumber(optimizationResult.symbolCount)} نماد</p></div>{optimizationResult.realizedTradeCount>0&&<><div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30"><p className="text-xs text-gray-500">سود/زیان تحقق‌یافته</p><PnLDisplay value={optimizationResult.realizedPnl}/><p className="text-xs mt-1 text-gray-500">{formatNumber(optimizationResult.realizedTradeCount)} معامله فروش · <span className="font-mono">{formatPercent(optimizationResult.realizedPnlPercent)}٪</span></p></div><div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30"><p className="text-xs text-gray-500">عملکرد تجمیعی سبد</p><PnLDisplay value={optimizationResult.totalPnl+optimizationResult.realizedPnl}/><p className="text-xs mt-1 text-gray-500">سود/زیان جاری + تحقق‌یافته؛ معاملات فروخته‌شده در ارزش فعلی دوباره محاسبه نشده‌اند.</p><p className="text-xs mt-1 text-gray-500">بازده تجمیعی: <PnLDisplay value={(optimizationResult.totalCost + optimizationResult.realizedCostBasis) > 0 ? ((optimizationResult.totalPnl + optimizationResult.realizedPnl) / (optimizationResult.totalCost + optimizationResult.realizedCostBasis)) * 100 : 0} isPercent /></p></div></>}</div><p className="leading-7 mb-5 whitespace-pre-wrap">{optimizationResult.summary.replace(/^.*?سود\/زیان تحقق‌یافته:[^\n]*\n\n/s, '')}</p>{(optimizationResult.holdingsSummary?.length??0)>0&&<div className="mb-5 overflow-x-auto rounded-xl border border-[var(--color-border)]"><table className="w-full text-sm"><thead><tr className="bg-gray-50 dark:bg-gray-800/70"><th className="p-3 text-right">نماد</th><th className="p-3 text-right">تعداد کل</th><th className="p-3 text-right">میانگین قیمت ورود</th><th className="p-3 text-right">قیمت فعلی</th><th className="p-3 text-right">ارزش کل</th><th className="p-3 text-right">سود/زیان</th><th className="p-3 text-right">درصد سود/زیان</th></tr></thead><tbody>{optimizationResult.holdingsSummary?.map(item=><tr key={item.symbol} className="border-t border-[var(--color-border)]"><td className="p-3 font-black">{item.symbol}<div className="text-xs text-gray-500 font-normal">{item.name||item.symbol}</div></td><td className="p-3 font-mono">{formatNumber(item.totalQuantity)}</td><td className="p-3 font-mono">{formatNumber(Math.round(item.averageEntryPrice))}</td><td className="p-3 font-mono">{formatNumber(Math.round(item.currentPrice))}</td><td className="p-3 font-mono">{formatNumber(Math.round(item.currentValue))} ریال</td><td className="p-3"><PnLDisplay value={item.pnl}/></td><td className="p-3"><PnLDisplay value={item.pnlPercent} isPercent/></td></tr>)}</tbody></table></div>}<div className="space-y-3">{(optimizationResult.suggestions??[]).map(s=><div key={`${s.symbol}-${s.action}`} className="p-3 border-r-4 border-cyan-500 rounded bg-gray-50 dark:bg-gray-700/40"><div className="flex justify-between"><span className="font-bold text-cyan-600">{s.symbol}</span><span className="font-semibold">{s.action==='INCREASE'?'افزایش':s.action==='DECREASE'?'کاهش':s.action==='SELL'?'فروش کامل':'نگهداری'}</span></div><p className="text-sm mt-1">{s.reason}</p></div>)}</div></div></div>}</div>;
};
export default Portfolio;
