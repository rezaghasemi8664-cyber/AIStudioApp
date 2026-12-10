import React, { useCallback, useEffect, useState } from 'react';
import { getSmartScore, type SmartScoreResult } from '../services/smartScoreService';
import * as watchlistService from '../services/watchlistService';

interface Props { symbol?: string; isOnline: boolean; }
const statusText: Record<SmartScoreResult['status'], string> = { Bullish: 'مثبت', Neutral: 'خنثی', Bearish: 'منفی' };
const statusClass: Record<SmartScoreResult['status'], string> = { Bullish: 'text-emerald-600', Neutral: 'text-amber-600', Bearish: 'text-red-600' };
const scoreClass = (score: number) => score >= 67 ? 'text-emerald-600' : score <= 33 ? 'text-red-600' : 'text-amber-600';
const faNumber = (value: number) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(value);
const faDigits = (value: string) => value.replace(/[0-9]/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);

const SmartScore: React.FC<Props> = ({ symbol: externalSymbol = '', isOnline }) => {
  const [symbol, setSymbol] = useState(externalSymbol.trim().toUpperCase());
  const [input, setInput] = useState(externalSymbol.trim().toUpperCase());
  const [watchlistSymbols, setWatchlistSymbols] = useState<watchlistService.WatchlistSymbol[]>([]);
  const [result, setResult] = useState<SmartScoreResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setSymbol(externalSymbol.trim().toUpperCase()); setInput(externalSymbol.trim().toUpperCase()); }, [externalSymbol]);
  useEffect(() => { void (async () => { try { const lists = await watchlistService.getWatchlists(); const map = new Map<string, watchlistService.WatchlistSymbol>(); lists.forEach(list => list.symbols.forEach(item => map.set(item.symbol, item))); setWatchlistSymbols(Array.from(map.values())); } catch { setWatchlistSymbols([]); } })(); }, []);
  const load = useCallback(async () => { if (!symbol || !isOnline) return; setLoading(true); setError(''); try { setResult(await getSmartScore(symbol)); } catch (err: any) { setResult(null); setError(err?.response?.data?.message || err?.message || 'دریافت امتیاز ناموفق بود.'); } finally { setLoading(false); } }, [symbol, isOnline]);
  useEffect(() => { void load(); }, [load]);
  const submit = (event: React.FormEvent) => { event.preventDefault(); const clean = input.trim().toUpperCase(); if (clean) setSymbol(clean); };

  return <div dir="rtl" className="smart-score-workstation space-y-4">
    <div className="smart-score-toolbar rounded-2xl border border-[var(--color-border)] bg-white/80 dark:bg-gray-900/60 p-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3"><div><h2 className="text-xl font-black">امتیاز هوشمند</h2><p className="text-xs text-gray-500 mt-1">امتیاز کاملاً داده‌محور و قابل ممیزی؛ بدون هوش مصنوعی</p></div><form onSubmit={submit} className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto"><select value={symbol} onChange={e => { setSymbol(e.target.value); setInput(e.target.value); }} className="rounded-xl border border-[var(--color-border)] bg-transparent px-3 py-2 min-w-52"><option value="">انتخاب از دیده‌بان</option>{watchlistSymbols.map(item => <option key={item.symbol} value={item.symbol}>{item.symbol} — {item.name}</option>)}</select><input value={input} onChange={e => setInput(e.target.value)} placeholder="مثلاً فملی" className="rounded-xl border border-[var(--color-border)] bg-transparent px-3 py-2 min-w-40"/><button type="submit" disabled={!isOnline || loading} className="rounded-xl bg-cyan-600 text-white px-5 py-2 font-bold disabled:opacity-50">محاسبه امتیاز</button></form></div>
    </div>
    {!symbol && <div className="rounded-2xl border border-dashed border-[var(--color-border)] p-10 text-center text-gray-500">یک نماد را انتخاب یا وارد کنید تا امتیاز هوشمند محاسبه شود.</div>}
    {!isOnline && symbol && <div className="rounded-2xl border border-dashed border-[var(--color-border)] p-8 text-center text-gray-500">برای دریافت امتیاز هوشمند باید آنلاین باشید.</div>}
    {loading && <div className="rounded-2xl border border-[var(--color-border)] p-8 text-center text-gray-500">در حال محاسبه امتیاز داده‌محور…</div>}
    {error && <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/20 p-4 text-sm text-red-700 dark:text-red-300">{error}</div>}
    {result && !loading && <>
      <div className="rounded-2xl border border-[var(--color-border)] bg-white/80 dark:bg-gray-900/60 p-5"><div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"><div><h3 className="text-lg font-black">امتیاز هوشمند — {symbol}</h3><p className="text-xs text-gray-500 mt-1">محاسبه‌شده از داده واقعی بازار</p></div><div className="flex items-center gap-4"><div className={`text-5xl font-black ${scoreClass(result.score)}`}>{faNumber(result.score)}</div><div><div className={`font-black ${statusClass[result.status]}`}>{statusText[result.status]}</div><div className="text-[11px] text-gray-500">از ۱۰۰</div></div></div></div></div>
      <div className="rounded-2xl border border-[var(--color-border)] bg-white/80 dark:bg-gray-900/60 p-4"><div className="flex items-center justify-between gap-3"><div><h3 className="font-black">ساختار محاسبه</h3><p className="text-xs text-gray-500 mt-1">وزن‌ها جمعاً {faNumber(result.totalWeight)}٪ هستند و سهم هر شاخص در امتیاز نهایی است.</p></div><div className="text-xs font-bold text-cyan-600">قابل ممیزی</div></div><div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">{result.components.map(item => <div key={`weight-${item.label}`} className="rounded-xl bg-gray-50 dark:bg-gray-800/60 p-3"><div className="text-xs text-gray-500">{faDigits(item.label)}</div><div className="mt-1 font-black">{faNumber(item.weight)}٪ وزن</div><div className="text-[11px] text-gray-400">سهم: {faNumber(item.contribution)}</div></div>)}</div></div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">{result.components.map(item => <div key={item.label} className="rounded-2xl border border-[var(--color-border)] bg-white/80 dark:bg-gray-900/60 p-4"><div className="flex justify-between gap-3"><span className="font-bold text-sm">{faDigits(item.label)}</span><span className={`font-black ${scoreClass(item.score)}`}>{faNumber(item.score)}</span></div><div className="mt-2 flex justify-between text-[11px] text-gray-400"><span>وزن {faNumber(item.weight)}٪</span><span>سهم {faNumber(item.contribution)}</span></div><div className="mt-2 h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden"><div className="h-full rounded-full bg-cyan-500" style={{ width: `${Math.max(0, Math.min(100, item.score))}%` }} /></div><p className="mt-2 text-xs text-gray-500 leading-5">{faDigits(item.details)}</p></div>)}</div>
      <div className="text-[11px] text-gray-400">منبع: {faDigits(result.source)} · تاریخچه: {faNumber(result.historyRecords ?? 0)} رکورد · زمان محاسبه: {new Date(result.calculatedAt).toLocaleString('fa-IR')}</div>
    </>}
  </div>;
};

export default SmartScore;
