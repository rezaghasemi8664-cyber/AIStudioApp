import React, { useCallback, useEffect, useState } from 'react';
import { valuableSymbolsService, type ValuableSymbol } from '../services/valuableSymbolsService';
import { getSocket } from '../services/socketService';
import apiClient from '../api/apiClient';

let cachedValuableSymbols: Awaited<ReturnType<typeof valuableSymbolsService.getSignals>> | null = null;

const faDigits = (value: string) => value.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
const fundamentalDate = (value?: string | null) => {
  if (!value) return '';
  const raw = value.trim();
  const jalali = raw.match(/^(1[2-5]\d{2})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (jalali) return faDigits(jalali[1] + '/' + jalali[2].padStart(2, '0') + '/' + jalali[3].padStart(2, '0'));
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? faDigits(raw) : new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
};
const price = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(value)
    : '—';

const dateTime = (value: string | null) => {
  if (!value) return 'هنوز ارزیابی ثبت نشده';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'نامشخص'
    : new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran', hour12: false }).format(date);
};

const ValuableSymbolCard: React.FC<{
  item: ValuableSymbol; index: number; onSave: (item: ValuableSymbol, quantity: string, tradeIntent: 'BUY' | 'WATCH', entryPriceInput: string) => void; saving: boolean;
}> = ({ item, index, onSave, saving }) => {
  const [quantity, setQuantity] = useState('');
  const [tradeIntent, setTradeIntent] = useState<'BUY' | 'WATCH'>('WATCH');
  const [entryPriceInput, setEntryPriceInput] = useState('');
  return (
  <article className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-sm">
    <div className="mb-3 flex items-start justify-between gap-3">
      <div>
        <div className="text-xs text-[var(--color-text-secondary)]">رتبه {new Intl.NumberFormat('fa-IR').format(index + 1)}</div>
        <h3 className="mt-1 text-lg font-bold text-[var(--color-accent)]">{item.symbol}</h3>
        <p className="text-xs text-[var(--color-text-secondary)]">{item.name}{item.sector ? ` · ${item.sector}` : ''}</p>
      </div>
      <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-center">
        <div className="text-[10px] text-amber-600">{item.instrumentCategory === 'fund_or_etf' && item.fundamental?.score == null ? 'امتیاز تکنیکال' : 'امتیاز ترکیبی'}</div>
        <div className="font-mono font-bold text-amber-500">{new Intl.NumberFormat('fa-IR').format(item.score)}</div>
      </div>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-lg bg-gray-500/5 p-2"><div className="text-[10px] text-[var(--color-text-secondary)]">قیمت فعلی</div><strong className="font-mono text-sm">{price(item.currentPrice)}</strong></div>
      <div className="rounded-lg bg-cyan-500/10 p-2"><div className="text-[10px] text-cyan-600">قیمت ورود مرجع</div><strong className="font-mono text-sm">{price(item.entryPrice)}</strong></div>
      <div className="rounded-lg bg-emerald-500/10 p-2"><div className="text-[10px] text-emerald-600">هدف قیمتی</div><strong className="font-mono text-sm">{price(item.targetPrice)}</strong></div>
      <div className="rounded-lg bg-red-500/10 p-2"><div className="text-[10px] text-red-600">حد ضرر</div><strong className="font-mono text-sm">{price(item.stopLoss)}</strong></div>
    </div>
    <p className="mt-3 rounded-lg bg-gray-500/5 p-2 text-[10px] leading-5 text-[var(--color-text-secondary)]">
      {item.marketStatus === 'OPEN' ? 'قیمت ثبت‌شده در ساعات بازار' : 'آخرین قیمت ثبت‌شده؛ بازار بسته است'} · زمان ثبت قیمت: {dateTime(item.marketUpdatedAt || null)}
      {typeof item.marketDataAgeMinutes === 'number' ? ` · سن داده: ${new Intl.NumberFormat('fa-IR').format(item.marketDataAgeMinutes < 60 ? item.marketDataAgeMinutes : Math.floor(item.marketDataAgeMinutes / 60))} ${item.marketDataAgeMinutes < 60 ? 'دقیقه' : 'ساعت'}` : ''}
    </p>
    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--color-border)] pt-3 text-xs">
      <div><span className="text-[var(--color-text-secondary)]">RSI 14: </span><strong>{price(item.rsi14)}</strong></div>
      <div><span className="text-[var(--color-text-secondary)]">SMA 20: </span><strong>{price(item.sma20)}</strong></div>
    </div>
    <p className="mt-3 text-[10px] leading-5 text-[var(--color-text-secondary)]">
      {item.instrumentCategory === 'fund_or_etf' || item.fundamental?.evaluationType === 'fund_or_etf' ? (
        <>
          ارزیابی اختصاصی صندوق
          {typeof item.fundamental?.score === 'number' ? ' · امتیاز: ' + faDigits(String(item.fundamental.score)) : ' · امتیاز بنیادی اختصاصی به‌دلیل نبود داده کافی محاسبه نشده است'}
          {typeof item.fundamental?.scoreCoverage === 'number' ? ' · پوشش داده: ' + faDigits(String(Math.round(item.fundamental.scoreCoverage * 100))) + '٪' : ''}
          {item.fundamental?.components?.find(component => component.key === 'navPremiumDiscount')?.premiumDiscountPercent !== undefined
            ? ' · فاصله از NAV: ' + faDigits(String(item.fundamental.components.find(component => component.key === 'navPremiumDiscount')!.premiumDiscountPercent)) + '٪'
            : ''}
        </>
      ) : (
        <>بررسی بنیادی: داده کدال {item.fundamental?.reportTitle ? '· ' + faDigits(item.fundamental.reportTitle) : ''}{item.fundamental?.reportDate ? ' · تاریخ گزارش: ' + fundamentalDate(item.fundamental.reportDate) : ''}</>
      )}
    </p>
    <label className="mt-4 block text-sm text-[var(--color-text-secondary)]">تعداد واقعی سهام خریداری‌شده
      <input type="number" min="1" step="1" required value={quantity} onChange={event => setQuantity(event.target.value)} placeholder="تعداد سهم را وارد کنید" className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
    </label>
    <label className="mt-3 block text-sm text-[var(--color-text-secondary)]">وضعیت در سبد
      <select value={tradeIntent} onChange={event => setTradeIntent(event.target.value as 'BUY' | 'WATCH')} className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2"><option value="BUY">خرید</option><option value="WATCH">پایش</option></select>
    </label>
    {tradeIntent === 'BUY' && <label className="mt-3 block text-sm text-[var(--color-text-secondary)]">قیمت ورود در سبد (ریال)
      <input type="number" min="1" step="any" inputMode="decimal" value={entryPriceInput} onChange={event => setEntryPriceInput(event.target.value)} placeholder={`خالی بماند: قیمت پیشنهادی ${price(item.entryPrice)}`} className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-transparent p-2" />
    </label>}
    <button type="button" onClick={() => onSave(item, quantity, tradeIntent, entryPriceInput)} disabled={saving || !(Number(quantity) > 0 && Number.isInteger(Number(quantity)) && item.stopLoss > 0 && item.entryPrice > item.stopLoss && item.targetPrice > item.entryPrice)}
      className="mt-4 w-full rounded-lg bg-cyan-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50">
      {saving ? 'در حال ذخیره…' : 'ذخیره در سبد ارزنده‌ها'}
    </button>
  </article>
  );
};

const ValuableSymbols: React.FC<{ isOnline: boolean }> = ({ isOnline }) => {
  const [items, setItems] = useState<ValuableSymbol[]>(() => cachedValuableSymbols?.signals ?? []);
  const [lastEvaluatedAt, setLastEvaluatedAt] = useState<string | null>(() => cachedValuableSymbols?.lastEvaluatedAt ?? null);
  const [stale, setStale] = useState(() => cachedValuableSymbols?.stale ?? false);
  const [marketStatus, setMarketStatus] = useState<'OPEN' | 'CLOSED'>(() => cachedValuableSymbols?.marketStatus ?? 'CLOSED');
  const [noQualifiedSymbols, setNoQualifiedSymbols] = useState(() => cachedValuableSymbols?.noQualifiedSymbols ?? false);
  const [loading, setLoading] = useState(() => !cachedValuableSymbols);
  const [error, setError] = useState('');
  const [savingSymbol, setSavingSymbol] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const saveToValuableWatchlist = async (item: ValuableSymbol, quantityInput: string, tradeIntent: 'BUY' | 'WATCH', entryPriceInput: string) => {
    const symbol = String(item.symbol || '').trim().toUpperCase();
    const quantity = Number(quantityInput);
    const customEntryPrice = entryPriceInput.trim() === '' ? null : Number(entryPriceInput);
    const entryPrice = tradeIntent === 'BUY' && customEntryPrice !== null ? customEntryPrice : Number(item.entryPrice);
    if (tradeIntent === 'BUY' && customEntryPrice !== null && (!Number.isFinite(customEntryPrice) || customEntryPrice <= 0)) { setSaveError('قیمت ورود باید عددی معتبر و بزرگ‌تر از صفر باشد.'); setSaveNotice(''); return; }
    if (!Number.isInteger(quantity) || quantity <= 0) { setSaveError('تعداد واقعی سهام را به‌صورت عدد صحیح بزرگ‌تر از صفر وارد کنید.'); setSaveNotice(''); return; }
    if (!symbol || !(item.stopLoss > 0 && entryPrice > item.stopLoss && item.targetPrice > entryPrice)) {
      setSaveError('سطوح ورود، حد ضرر و خروج این نماد معتبر نیستند و قابل ذخیره نیستند.');
      setSaveNotice('');
      return;
    }
    setSavingSymbol(symbol); setSaveError(''); setSaveNotice('');
    try {
      const dateParts = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      const date = Object.fromEntries(dateParts.map(part => [part.type, part.value]));
      await apiClient.post('/trade-watchlists/valuable', {
        symbol, name: item.name || symbol, entryDate: `${date.year}/${date.month}/${date.day}`,
        quantity, entryPrice, targetPrice: item.targetPrice, stopLoss: item.stopLoss, tradeIntent,
        targetAlertEnabled: true, stopLossAlertEnabled: true,
      });
      setSaveNotice(`نماد ${symbol} با قیمت ورود ${price(entryPrice)} ریال و وضعیت ${tradeIntent === 'BUY' ? 'خرید' : 'پایش'} در سبد ارزنده‌ها ذخیره شد؛ هشدارهای قیمتی فعال هستند.`);
    } catch (error: any) {
      setSaveError(error?.response?.data?.message || error?.message || 'ذخیره نماد در سبد ارزنده‌ها ناموفق بود.');
    } finally { setSavingSymbol(null); }
  };

  const load = useCallback(async () => {
    if (!isOnline) {
      setLoading(false);
      setError('برای دریافت اطلاعات، اتصال اینترنت برنامه لازم است.');
      return;
    }
    try {
      if (!cachedValuableSymbols) setLoading(true);
      const response = await valuableSymbolsService.getSignals();
      cachedValuableSymbols = response;
      setItems(response.signals);
      setLastEvaluatedAt(response.lastEvaluatedAt);
      setStale(response.stale);
      setMarketStatus(response.marketStatus);
      setNoQualifiedSymbols(response.noQualifiedSymbols);
      setError('');
    } catch (e) {
      console.error('[ValuableSymbols] Failed to load:', e);
      setError('دریافت فهرست نمادهای ارزنده ناموفق بود. لطفاً بعداً دوباره تلاش کنید.');
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void load();
    const socket = getSocket();
    const refresh = () => { void load(); };
    socket?.on('valuable-symbols:updated', refresh);
    socket?.on('connect', refresh);
    const timer = window.setInterval(() => {
      if (!socket?.connected) refresh();
    }, 60000);
    return () => {
      window.clearInterval(timer);
      socket?.off('valuable-symbols:updated', refresh);
      socket?.off('connect', refresh);
    };
  }, [load]);

  return (
    <section className="space-y-4" dir="rtl">
      <div>
        <h3 className="text-lg font-bold text-[var(--color-text-primary)]">نمادهای ارزنده</h3>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <div className="text-sm text-[var(--color-text-secondary)]">وضعیت بازار بورس (ساعت تهران)</div>
          <div className={`mt-2 font-bold ${marketStatus === 'OPEN' ? 'text-emerald-600' : 'text-amber-600'}`}>{marketStatus === 'OPEN' ? 'بازار باز است' : 'بازار بسته است'}</div>
        </div>
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <div className="text-sm text-[var(--color-text-secondary)]">روز و زمان آخرین ارزیابی (ساعت تهران)</div>
          <div className="mt-2 text-sm font-bold tabular-nums">{dateTime(lastEvaluatedAt)}</div>
          {stale && <div className="mt-1 text-xs font-medium text-amber-600">نتیجه ارزیابی قدیمی است</div>}
        </div>
      </div>
      <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-6 text-[var(--color-text-secondary)]">
        این فهرست غربالگری داده‌محور است، نه تضمین بازده. قیمت ورود، هدف و حد ضرر مقادیر محاسباتی هستند؛ پیش از معامله تازگی داده و شرایط بازار را بررسی کنید.
      </div>
      {(saveNotice || saveError) && <div role="status" className={`rounded-lg border p-3 text-sm ${saveError ? 'border-red-500/30 bg-red-500/5 text-red-600' : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700'}`}>{saveError || saveNotice}</div>}
      {loading && items.length === 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{[1,2,3].map(n => <div key={n} className="h-48 animate-pulse rounded-xl bg-gray-500/10" />)}</div>
      ) : error && items.length === 0 ? (
        <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-6 text-center text-sm text-[var(--color-text-secondary)]">{error}</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--color-border)] p-10 text-center">
          <p className="font-semibold text-[var(--color-text-primary)]">{noQualifiedSymbols ? 'در آخرین ارزیابی معتبر، هیچ نمادی واجد شرایط ورود نبود.' : 'فهرست قابل اتکایی برای نمایش در دسترس نیست.'}</p>
          <p className="mt-2 text-xs text-[var(--color-text-secondary)]">{noQualifiedSymbols ? 'این نتیجه به معنی موفقیت ارزیابی و نبود فرصت منطبق با معیارهای ورود است؛ با ارزیابی بعدی به‌روزرسانی می‌شود.' : 'به‌دلیل نبود یا ناکافی‌بودن داده معتبر، نتیجه قبلی جایگزین نشده است.'}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{items.slice(0,20).map((item,index) => <ValuableSymbolCard key={item.symbol} item={item} index={index} onSave={saveToValuableWatchlist} saving={savingSymbol === item.symbol} />)}</div>
      )}
    </section>
  );
};

export default ValuableSymbols;
