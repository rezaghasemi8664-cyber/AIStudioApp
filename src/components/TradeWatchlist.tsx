import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../api/apiClient';
import { getSocket } from '../services/socketService';

type ListType = 'scalping' | 'valuable';
type ScalpingEngine = 'INTRADAY' | 'SWING' | 'UNKNOWN';
const engineLabels: Record<ScalpingEngine, string> = { INTRADAY: 'نوسان‌گیری روزانه', SWING: 'نوسان‌گیری چندروزه', UNKNOWN: 'نوع ثبت‌نشده' };
type WatchItem = {
  id: string; listType: ListType; symbol: string; name: string; entryDate: string; quantity: number; tradeIntent?: 'BUY' | 'WATCH'; engine?: ScalpingEngine;
  entryPrice: number; targetPrice: number | null; stopLoss: number | null; currentPrice: number | null;
  pnl: number | null; pnlPercent: number | null; targetAlertEnabled: boolean; stopLossAlertEnabled: boolean;
  targetAlertTriggered: boolean; stopLossAlertTriggered: boolean; quoteAvailable: boolean; entryPriceTriggered?: boolean;
};
const labels: Record<ListType, string> = { scalping: 'سبد نوسان‌گیری', valuable: 'سبد ارزنده‌ها' };
const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(value);
const jalaliToday = () => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '/').replace(/\s/g, '');
const errorMessage = (e: any) => e?.response?.data?.message || e?.message || 'خطا در ارتباط با سرور';

const TradeWatchlist: React.FC<{ listType: ListType; isOnline: boolean }> = ({ listType, isOnline }) => {
  const [items, setItems] = useState<WatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [entryDate, setEntryDate] = useState(jalaliToday);
  const [quantity, setQuantity] = useState('');
  const [entryPrice, setEntryPrice] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [targetAlertEnabled, setTargetAlertEnabled] = useState(true);
  const [stopLossAlertEnabled, setStopLossAlertEnabled] = useState(true);
  const [tradeIntent, setTradeIntent] = useState<'BUY' | 'WATCH'>('WATCH');
  const [engine, setEngine] = useState<ScalpingEngine>('INTRADAY');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editDraft, setEditDraft] = useState<{ quantity: string; entryPrice: string; targetPrice: string; stopLoss: string; engine: ScalpingEngine }>({ quantity: '', entryPrice: '', targetPrice: '', stopLoss: '', engine: 'UNKNOWN' });

  const load = useCallback(async () => {
    if (!isOnline) { setLoading(false); setError('برای دریافت سبد به اتصال سرور نیاز است.'); return; }
    try {
      const response = await api.get(`/trade-watchlists/${listType}`, { params: { _ts: Date.now() } });
      const payload = response?.data?.data ?? response?.data;
      setItems(Array.isArray(payload?.items) ? payload.items : []);
      setError('');
    } catch (e) { setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, [isOnline, listType]);

  useEffect(() => {
    void load();
    const socket = getSocket();
    socket?.on('all-symbols-snapshot:updated', load);
    socket?.on('connect', load);
    return () => {
      socket?.off('all-symbols-snapshot:updated', load);
      socket?.off('connect', load);
    };
  }, [load]);

  const sortedItems = useMemo(() => [...items].sort((a, b) => Number((b.tradeIntent || 'WATCH') === 'BUY') - Number((a.tradeIntent || 'WATCH') === 'BUY')), [items]);

  const totals = useMemo(() => {
    const result = items.reduce((acc, item) => {
      const quantityValue = Number(item.quantity);
      const entryPriceValue = Number(item.entryPrice);
      const currentPriceValue = Number(item.currentPrice);
      const validQuantity = Number.isFinite(quantityValue) && quantityValue > 0;
      const validEntryPrice = Number.isFinite(entryPriceValue) && entryPriceValue > 0;
      const validCurrentPrice = Number.isFinite(currentPriceValue) && currentPriceValue > 0;

      if (validQuantity && validEntryPrice) {
        acc.invested += entryPriceValue * quantityValue;
      }
      if (validQuantity && validEntryPrice && validCurrentPrice) {
        acc.current += currentPriceValue * quantityValue;
        acc.quotedInvested += entryPriceValue * quantityValue;
        acc.pnl += (currentPriceValue - entryPriceValue) * quantityValue;
        acc.quoted += 1;
      }
      return acc;
    }, { invested: 0, current: 0, quotedInvested: 0, pnl: 0, quoted: 0 });

    // P&L uses only symbols with both a valid entry price and current quote.
    const pnl = result.quoted > 0 ? result.pnl : null;
    const pnlPercent = pnl !== null && result.quotedInvested > 0
      ? (pnl / result.quotedInvested) * 100
      : null;
    return { ...result, pnl, pnlPercent, missingQuotes: Math.max(0, items.length - result.quoted) };
  }, [items]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(''); setNotice('');
    try {
      await api.post(`/trade-watchlists/${listType}`, {
        symbol: symbol.trim().toUpperCase(), name: name.trim() || symbol.trim().toUpperCase(), entryDate,
        quantity, entryPrice, targetPrice, stopLoss, targetAlertEnabled, stopLossAlertEnabled, tradeIntent,
        ...(listType === 'scalping' ? { engine } : {}),
      });
      setSymbol(''); setName(''); setQuantity(''); setEntryPrice(''); setTargetPrice(''); setStopLoss('');
      setEntryDate(jalaliToday()); setTargetAlertEnabled(true); setStopLossAlertEnabled(true); setTradeIntent('WATCH'); setEngine('INTRADAY');
      setNotice('نماد با موفقیت در سبد ذخیره شد.');
      await load();
    } catch (e) { setError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const beginEdit = (item: WatchItem) => {
    setEditingItemId(item.id);
    setEditDraft({ quantity: String(item.quantity), entryPrice: String(item.entryPrice), targetPrice: item.targetPrice == null ? '' : String(item.targetPrice), stopLoss: item.stopLoss == null ? '' : String(item.stopLoss), engine: item.engine === 'INTRADAY' || item.engine === 'SWING' ? item.engine : 'UNKNOWN' });
    setError(''); setNotice('');
  };

  const saveEdit = async (event: React.FormEvent, item: WatchItem) => {
    event.preventDefault();
    const quantityValue = Number(editDraft.quantity);
    const entryValue = Number(editDraft.entryPrice);
    const targetValue = editDraft.targetPrice.trim() === '' ? null : Number(editDraft.targetPrice);
    const stopValue = editDraft.stopLoss.trim() === '' ? null : Number(editDraft.stopLoss);
    if (!Number.isFinite(quantityValue) || quantityValue <= 0 || !Number.isFinite(entryValue) || entryValue <= 0 || (targetValue !== null && (!Number.isFinite(targetValue) || targetValue <= 0)) || (stopValue !== null && (!Number.isFinite(stopValue) || stopValue <= 0))) {
      setError('تعداد سهم و قیمت ورود باید بزرگ‌تر از صفر باشند؛ هدف و حد ضرر نیز در صورت ثبت باید معتبر باشند.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      await api.put(`/trade-watchlists/${listType}/${encodeURIComponent(item.id)}`, { quantity: quantityValue, entryPrice: entryValue, targetPrice: targetValue == null ? '' : targetValue, stopLoss: stopValue == null ? '' : stopValue, ...(listType === 'scalping' ? { engine: editDraft.engine } : {}) });
      setEditingItemId(null);
      setNotice(`اطلاعات نماد ${item.symbol} با موفقیت به‌روزرسانی شد.`);
      await load();
    } catch (e) { setError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const editAlerts = async (item: WatchItem) => {
    const target = window.prompt(`هدف قیمتی ${item.symbol} را وارد کنید؛ برای غیرفعال‌کردن خالی بگذارید.`, item.targetPrice == null ? '' : String(item.targetPrice));
    if (target === null) return;
    const stop = window.prompt(`حد ضرر ${item.symbol} را وارد کنید؛ برای غیرفعال‌کردن خالی بگذارید.`, item.stopLoss == null ? '' : String(item.stopLoss));
    if (stop === null) return;
    try {
      await api.put(`/trade-watchlists/${listType}/${encodeURIComponent(item.id)}`, {
        targetPrice: target.trim(), stopLoss: stop.trim(),
        targetAlertEnabled: target.trim() !== '', stopLossAlertEnabled: stop.trim() !== '',
      });
      setNotice(`تنظیم هشدارهای ${item.symbol} ذخیره شد.`); setError('');
      await load();
    } catch (e) { setError(errorMessage(e)); }
  };

  const toggleSelected = (id: string) => setSelectedIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);

  const removeSelected = async () => {
    const targets = items.filter(item => selectedIds.includes(item.id));
    if (!targets.length) return;
    if (!window.confirm(`آیا از حذف ${targets.length.toLocaleString('fa-IR')} نماد انتخاب‌شده از ${labels[listType]} اطمینان دارید؟`)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const results = await Promise.allSettled(targets.map(item => api.delete(`/trade-watchlists/${listType}/${encodeURIComponent(item.id)}`)));
      const removedIds = targets.filter((_, index) => results[index].status === 'fulfilled').map(item => item.id);
      setItems(current => current.filter(item => !removedIds.includes(item.id)));
      setSelectedIds(current => current.filter(id => !removedIds.includes(id)));
      const failed = targets.length - removedIds.length;
      if (failed) setError(`${removedIds.length.toLocaleString('fa-IR')} نماد حذف شد؛ حذف ${failed.toLocaleString('fa-IR')} نماد ناموفق بود. دوباره تلاش کنید.`);
      else setNotice(`${removedIds.length.toLocaleString('fa-IR')} نماد انتخاب‌شده از ${labels[listType]} حذف شد.`);
    } catch (e) { setError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const remove = async (item: WatchItem) => {
    if (!window.confirm(`نماد ${item.symbol} از ${labels[listType]} حذف شود؟`)) return;
    try {
      await api.delete(`/trade-watchlists/${listType}/${encodeURIComponent(item.id)}`);
      setItems(current => current.filter(row => row.id !== item.id));
      setNotice(`نماد ${item.symbol} حذف شد.`); setError('');
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <section className="space-y-5" dir="rtl">
      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">{labels[listType]}</h2><button type="button" onClick={() => void removeSelected()} disabled={saving || selectedIds.length === 0} className="rounded-lg border border-red-500/40 px-3 py-2 text-sm font-semibold text-red-600 disabled:cursor-not-allowed disabled:opacity-40">حذف نمادهای انتخابی ({selectedIds.length.toLocaleString('fa-IR')})</button></div>
        <form onSubmit={save} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">نماد
            <input required value={symbol} onChange={e => setSymbol(e.target.value)} placeholder="مثلاً خودرو" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <label className="text-sm">نام سهم (اختیاری)
            <input value={name} onChange={e => setName(e.target.value)} placeholder="نام شرکت" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <label className="text-sm">تاریخ ورود شمسی
            <input required value={entryDate} onChange={e => setEntryDate(e.target.value)} placeholder="۱۴۰۵/۰۸/۰۳" pattern="[۰-۹0-9]{4}/[۰-۹0-9]{1,2}/[۰-۹0-9]{1,2}" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <label className="text-sm">تعداد سهم خریداری‌شده
            <input required type="number" min="0.000001" step="any" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="تعداد" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <label className="text-sm">قیمت ورود
            <input required type="number" min="0.01" step="any" value={entryPrice} onChange={e => setEntryPrice(e.target.value)} placeholder="ریال" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <label className="text-sm">هدف قیمتی (اختیاری)
            <input type="number" min="0.01" step="any" value={targetPrice} onChange={e => setTargetPrice(e.target.value)} placeholder="ریال" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <label className="text-sm">حد ضرر (اختیاری)
            <input type="number" min="0.01" step="any" value={stopLoss} onChange={e => setStopLoss(e.target.value)} placeholder="ریال" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
          </label>
          <div className="flex flex-col justify-center gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={targetAlertEnabled} onChange={e => setTargetAlertEnabled(e.target.checked)} /> هشدار هدف قیمتی</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={stopLossAlertEnabled} onChange={e => setStopLossAlertEnabled(e.target.checked)} /> هشدار حد ضرر</label>
            <label className="text-sm">وضعیت نماد در سبد<select value={tradeIntent} onChange={e => setTradeIntent(e.target.value as 'BUY' | 'WATCH')} className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2"><option value="BUY">خرید</option><option value="WATCH">پایش</option></select></label>
            {listType === 'scalping' && <label className="text-sm">نوع نوسان‌گیری<select required value={engine} onChange={e => setEngine(e.target.value as ScalpingEngine)} className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2"><option value="INTRADAY">نوسان‌گیری روزانه</option><option value="SWING">نوسان‌گیری چندروزه</option></select></label>}
          </div>
          <div className="flex items-end"><button disabled={saving} type="submit" className="w-full rounded-lg bg-cyan-600 px-4 py-2 font-bold text-white disabled:opacity-50">{saving ? 'در حال ذخیره…' : 'ذخیره در سبد'}</button></div>
        </form>
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}
        {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-500/10 p-2 text-sm text-emerald-600">{notice}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3"><div className="text-xs text-[var(--color-text-secondary)]">تعداد نمادها</div><strong>{money(items.length)}</strong></div>
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3"><div className="text-xs text-[var(--color-text-secondary)]">ارزش خرید کل سبد</div><strong>{money(totals.invested)}</strong></div>
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3"><div className="text-xs text-[var(--color-text-secondary)]">ارزش خرید نمادهای قیمت‌دار</div><strong>{money(totals.quotedInvested)}</strong></div>
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3"><div className="text-xs text-[var(--color-text-secondary)]">ارزش فعلی همان نمادها</div><strong>{money(totals.current)}</strong></div>
        <div className={`rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 ${totals.pnl == null ? 'text-[var(--color-text-primary)]' : totals.pnl > 0 ? 'text-emerald-600' : totals.pnl < 0 ? 'text-red-600' : 'text-[var(--color-text-primary)]'}`}><div className="text-xs">سود/زیان نمادهای قیمت‌دار</div><strong className="block mt-1">{totals.pnl == null ? '—' : `${totals.pnl > 0 ? '+' : totals.pnl < 0 ? '−' : ''}${money(Math.abs(totals.pnl))}`}</strong><div className="mt-1 text-xs font-bold">{totals.pnlPercent == null ? 'درصد: —' : `${totals.pnlPercent > 0 ? '+' : totals.pnlPercent < 0 ? '−' : ''}${money(Math.abs(totals.pnlPercent))}٪`}</div><div className="mt-1 text-[10px] opacity-70">{totals.quoted.toLocaleString('fa-IR')} نماد دارای قیمت · {totals.missingQuotes.toLocaleString('fa-IR')} نماد بدون قیمت</div></div>
      </div>
      {loading ? <p className="py-8 text-center text-sm text-[var(--color-text-secondary)]">در حال دریافت سبد…</p> : items.length === 0 ? <div className="rounded-xl border border-dashed border-[var(--color-border)] p-8 text-center text-sm text-[var(--color-text-secondary)]">هنوز نمادی در این سبد ثبت نشده است.</div> : (
        <div className="overflow-x-auto rounded-xl border border-[var(--color-border)]">
          <table className="min-w-[1100px] w-full text-sm">
            <thead className="bg-[var(--color-surface)]"><tr>{['انتخاب','نماد',...(listType === 'scalping' ? ['نوع نوسان‌گیری'] : []),'وضعیت','تاریخ ورود','تعداد','قیمت ورود','هدف قیمتی','حد ضرر','قیمت فعلی','سود/زیان مبلغی','سود/زیان درصدی','هشدارها','عملیات'].map(title => <th key={title} className="whitespace-nowrap p-3 text-right">{title}</th>)}</tr></thead>
            <tbody>{sortedItems.map(item => <><tr key={item.id} className={`border-t border-[var(--color-border)] ${item.tradeIntent === 'BUY' ? 'bg-emerald-500/10' : 'bg-amber-500/5'}`}>
              <td className="p-3"><input type="checkbox" aria-label={`انتخاب ${item.symbol} برای حذف`} checked={selectedIds.includes(item.id)} onChange={() => toggleSelected(item.id)} disabled={saving} className="h-4 w-4 accent-red-600" /></td><td className="p-3 font-bold">{item.symbol}<div className="text-xs font-normal text-[var(--color-text-secondary)]">{item.name}</div></td>
              {listType === 'scalping' && <td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-bold ${item.engine === 'INTRADAY' ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : item.engine === 'SWING' ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'bg-gray-500/15 text-gray-600'}`}>{engineLabels[item.engine === 'INTRADAY' || item.engine === 'SWING' ? item.engine : 'UNKNOWN']}</span></td>}<td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-bold ${item.tradeIntent === 'BUY' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>{item.tradeIntent === 'BUY' ? 'خرید' : 'پایش'}</span></td>
              <td className="whitespace-nowrap p-3">{item.entryDate}</td><td className="p-3">{money(item.quantity)}</td><td className="p-3"><div>{money(item.entryPrice)}</div>{item.entryPriceTriggered && <div className="mt-1 text-xs font-bold text-emerald-600">تاچ شد</div>}</td>
              <td className="p-3">{money(item.targetPrice)}</td><td className="p-3">{money(item.stopLoss)}</td><td className="p-3">{money(item.currentPrice)}</td>
              <td className={`p-3 font-bold ${(item.pnl ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{money(item.pnl)}</td>
              <td className={`p-3 font-bold ${(item.pnlPercent ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{item.pnlPercent == null ? '—' : `${money(item.pnlPercent)}٪`}</td>
              <td className="p-3"><div className="flex flex-col gap-1 text-xs"><span className={item.targetAlertEnabled ? 'text-emerald-600' : 'text-gray-400'}>{item.targetAlertEnabled ? 'هدف فعال' : 'هدف غیرفعال'}{item.targetAlertTriggered ? ' · صادر شد' : ''}</span><span className={item.stopLossAlertEnabled ? 'text-red-600' : 'text-gray-400'}>{item.stopLossAlertEnabled ? 'حد ضرر فعال' : 'حد ضرر غیرفعال'}{item.stopLossAlertTriggered ? ' · صادر شد' : ''}</span></div></td>
              <td className="p-3"><div className="flex flex-col gap-2"><button type="button" onClick={() => beginEdit(item)} className="whitespace-nowrap rounded-md border border-emerald-500/30 px-3 py-1 text-emerald-600 hover:bg-emerald-500/10">ویرایش</button><button type="button" onClick={() => void editAlerts(item)} className="whitespace-nowrap rounded-md border border-cyan-500/30 px-3 py-1 text-cyan-600 hover:bg-cyan-500/10">تنظیم هشدار</button><button type="button" onClick={() => void remove(item)} className="whitespace-nowrap rounded-md border border-red-500/30 px-3 py-1 text-red-600 hover:bg-red-500/10">حذف</button></div></td>
            </tr>{editingItemId === item.id && <tr className="border-t border-[var(--color-border)] bg-[var(--color-surface)]"><td colSpan={listType === 'scalping' ? 14 : 13} className="p-4"><form onSubmit={event => void saveEdit(event, item)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5" dir="rtl">
                <div className="min-w-0"><label htmlFor={`edit-quantity-${item.id}`} className="mb-1 block text-xs font-medium">تعداد سهم</label><input id={`edit-quantity-${item.id}`} required type="number" min="0.000001" step="any" value={editDraft.quantity} onChange={e => setEditDraft(current => ({ ...current, quantity: e.target.value }))} className="block w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2 text-sm" /></div>
                <div className="min-w-0"><label htmlFor={`edit-entry-price-${item.id}`} className="mb-1 block text-xs font-medium">قیمت ورود</label><input id={`edit-entry-price-${item.id}`} required type="number" min="0.01" step="any" value={editDraft.entryPrice} onChange={e => setEditDraft(current => ({ ...current, entryPrice: e.target.value }))} className="block w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2 text-sm" /></div>
                <div className="min-w-0"><label htmlFor={`edit-target-price-${item.id}`} className="mb-1 block text-xs font-medium">هدف قیمتی</label><input id={`edit-target-price-${item.id}`} type="number" min="0.01" step="any" value={editDraft.targetPrice} onChange={e => setEditDraft(current => ({ ...current, targetPrice: e.target.value }))} placeholder="اختیاری" className="block w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2 text-sm" /></div>
                {listType === 'scalping' && <div className="min-w-0"><label htmlFor={`edit-engine-${item.id}`} className="mb-1 block text-xs font-medium">نوع نوسان‌گیری</label><select id={`edit-engine-${item.id}`} value={editDraft.engine} onChange={e => setEditDraft(current => ({ ...current, engine: e.target.value as ScalpingEngine }))} className="block w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2 text-sm"><option value="UNKNOWN">نوع ثبت‌نشده</option><option value="INTRADAY">نوسان‌گیری روزانه</option><option value="SWING">نوسان‌گیری چندروزه</option></select></div>}
                <div className="min-w-0"><label htmlFor={`edit-stop-loss-${item.id}`} className="mb-1 block text-xs font-medium">حد ضرر</label><input id={`edit-stop-loss-${item.id}`} type="number" min="0.01" step="any" value={editDraft.stopLoss} onChange={e => setEditDraft(current => ({ ...current, stopLoss: e.target.value }))} placeholder="اختیاری" className="block w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2 text-sm" /></div>
                <div className="flex items-end gap-2"><button type="submit" disabled={saving} className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}</button><button type="button" onClick={() => setEditingItemId(null)} className="rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm">انصراف</button></div>
              </form></td></tr>}</>)}</tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-[var(--color-text-secondary)]">{items.length > 0 && items.every(item => !item.quoteAvailable) ? 'قیمت قابل استفاده در اسنپ‌شات مرکزی موجود نیست؛ هیچ درخواست مستقیم به BRS ارسال نمی‌شود.' : 'قیمت‌ها از آخرین اسنپ‌شات ذخیره‌شده خوانده می‌شوند؛ سود و زیان تحقق‌نیافته است و کارمزد معاملات را شامل نمی‌شود.'}</p>
    </section>
  );
};
export default TradeWatchlist;
