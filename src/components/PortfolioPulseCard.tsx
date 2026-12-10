import React, { useEffect, useMemo, useState } from 'react';
import { getCached } from '../services/apiClient';
import type { PortfolioItem } from '../types';
import { SignalIcon } from './Icons';

type PulseItem = PortfolioItem & { name?: string; currentPrice?: number | null };
type MarketRow = { symbol?: string; name?: string; industryName?: string; sectorName?: string; industry?: string; sector?: string; lastPrice?: number; closingPrice?: number; lastChangePercent?: number; closingChangePercent?: number };
type RadarOpportunity = { symbol: string; group?: string; score?: number; rsi14?: number; sma20?: number; sma50?: number; volumePaceRatio?: number; reasons?: string[]; pendingConditions?: string[] };
type RadarPayload = { opportunities?: { early?: RadarOpportunity[]; confirmed?: RadarOpportunity[] }; calculatedAt?: string; status?: string };
type Holding = { symbol: string; name: string; quantity: number; cost: number; averageEntry: number; price: number | null; currentValue: number | null; pnl: number | null; pnlPercent: number | null; sector: string; changePercent: number | null };

const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : Math.round(value).toLocaleString('fa-IR');
const pct = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${value.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;
const norm = (value: unknown) => String(value ?? '').trim().toUpperCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
const tabs = [
  { id: 'mirror', label: 'آینه زنده', icon: '◉' },
  { id: 'health', label: 'سلامت و ریسک', icon: '◇' },
  { id: 'price', label: 'سناریوی قیمت', icon: '↗' },
  { id: 'trade', label: 'معامله فرضی', icon: '⇄' },
  { id: 'technical', label: 'تکنیکال و رادار', icon: '⌁' },
] as const;

const PortfolioPulseCard: React.FC<{ items: PulseItem[] }> = ({ items }) => {
  const [active, setActive] = useState<(typeof tabs)[number]['id']>('mirror');
  const [marketRows, setMarketRows] = useState<MarketRow[]>([]);
  const [snapshotAt, setSnapshotAt] = useState<string | null>(null);
  const [radar, setRadar] = useState<RadarPayload | null>(null);
  const [loadError, setLoadError] = useState('');
  const [scenarioPercent, setScenarioPercent] = useState(5);
  const [tradeSymbol, setTradeSymbol] = useState('');
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [tradeQuantity, setTradeQuantity] = useState('100');
  const [tradePrice, setTradePrice] = useState('');
  const [tradeApplied, setTradeApplied] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      getCached<any>('/market/all-symbols', 300000),
      getCached<any>('/radar/opportunities', 300000),
    ]).then(([marketResponse, radarResponse]) => {
      if (!alive) return;
      const market = marketResponse?.data?.data ?? marketResponse?.data ?? {};
      if (marketResponse?.success && Array.isArray(market?.symbols)) {
        setMarketRows(market.symbols);
        setSnapshotAt(market.snapshotUpdatedAt ?? null);
      } else setLoadError('اسنپ‌شات مرکزی بازار در دسترس نیست؛ اطلاعات محاسباتی ناقص نمایش داده می‌شود.');
      const radarData = radarResponse?.data?.data ?? radarResponse?.data ?? null;
      if (radarResponse?.success && radarData?.opportunities) setRadar(radarData);
    }).catch(() => { if (alive) setLoadError('دریافت داده‌های ذخیره‌شده با خطا مواجه شد.'); });
    return () => { alive = false; };
  }, []);

  const holdings = useMemo<Holding[]>(() => {
    const grouped = new Map<string, { symbol: string; name: string; quantity: number; cost: number }>();
    items.forEach(item => {
      const symbol = norm(item.symbol);
      const quantity = Number(item.quantity);
      const entry = Number(item.entryPrice);
      if (!symbol || quantity <= 0 || entry <= 0 || !Number.isFinite(quantity * entry)) return;
      const current = grouped.get(symbol);
      if (current) { current.quantity += quantity; current.cost += quantity * entry; }
      else grouped.set(symbol, { symbol, name: item.name || symbol, quantity, cost: quantity * entry });
    });
    const rows = new Map(marketRows.map(row => [norm(row.symbol), row]));
    return [...grouped.values()].map(item => {
      const row = rows.get(item.symbol);
      const priceValue = Number(row?.closingPrice ?? row?.lastPrice);
      const price = Number.isFinite(priceValue) && priceValue > 0 ? priceValue : null;
      const currentValue = price == null ? null : price * item.quantity;
      const pnl = currentValue == null ? null : currentValue - item.cost;
      return {
        ...item, averageEntry: item.cost / item.quantity, price, currentValue, pnl,
        pnlPercent: pnl == null ? null : pnl / item.cost * 100,
        sector: row?.industryName || row?.sectorName || row?.industry || row?.sector || 'نامشخص',
        changePercent: Number.isFinite(Number(row?.closingChangePercent ?? row?.lastChangePercent)) ? Number(row?.closingChangePercent ?? row?.lastChangePercent) : null,
      };
    });
  }, [items, marketRows]);

  const priced = holdings.filter(item => item.currentValue != null);
  const totalCost = priced.reduce((sum, item) => sum + item.cost, 0);
  const totalValue = priced.reduce((sum, item) => sum + (item.currentValue || 0), 0);
  const totalPnl = totalValue - totalCost;
  const totalPnlPercent = totalCost ? totalPnl / totalCost * 100 : null;
  const radarMap = useMemo(() => {
    const map = new Map<string, RadarOpportunity>();
    [...(radar?.opportunities?.early || []), ...(radar?.opportunities?.confirmed || [])].forEach(row => map.set(norm(row.symbol), row));
    return map;
  }, [radar]);
  const sectorWeights = useMemo(() => {
    const sectors = new Map<string, number>();
    priced.forEach(item => sectors.set(item.sector, (sectors.get(item.sector) || 0) + (item.currentValue || 0)));
    return [...sectors.entries()].map(([name, value]) => ({ name, value, weight: totalValue ? value / totalValue * 100 : 0 })).sort((a, b) => b.value - a.value);
  }, [priced, totalValue]);
  const topWeight = priced.length ? Math.max(...priced.map(item => totalValue ? (item.currentValue || 0) / totalValue * 100 : 0)) : 0;
  const largestSector = sectorWeights[0]?.weight || 0;
  const healthScore = priced.length ? Math.max(0, Math.min(100, Math.round(100 - Math.max(0, topWeight - 20) * 1.1 - Math.max(0, largestSector - 40) * 0.65 - priced.filter(item => (item.pnlPercent ?? 0) < -10).length * 5))) : null;
  const simulatedValue = totalValue * (1 + scenarioPercent / 100);
  const selectedTrade = holdings.find(item => item.symbol === norm(tradeSymbol));
  const selectedMarket = marketRows.find(item => norm(item.symbol) === norm(tradeSymbol));
  const marketTradePrice = selectedTrade?.price ?? (Number(selectedMarket?.closingPrice ?? selectedMarket?.lastPrice) || null);
  const parsedQuantity = Number(tradeQuantity);
  const parsedPrice = Number(tradePrice || marketTradePrice || 0);
  const currentQuantity = selectedTrade?.quantity || 0;
  const tradeValid = !!norm(tradeSymbol) && parsedQuantity > 0 && parsedPrice > 0 && Number.isFinite(parsedQuantity * parsedPrice) && (tradeSide !== 'sell' || (currentQuantity > 0 && parsedQuantity <= currentQuantity));
  const postTradeQuantity = currentQuantity + (tradeSide === 'buy' ? parsedQuantity : -parsedQuantity);
  const postTradePositionValue = marketTradePrice && postTradeQuantity >= 0 ? postTradeQuantity * marketTradePrice : null;

  const panel = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/30 p-4';
  const metric = 'rounded-lg bg-gray-50 dark:bg-gray-800/70 p-3';
  const positive = 'text-emerald-600 dark:text-emerald-400';
  const negative = 'text-rose-600 dark:text-rose-400';

  return <section className="overflow-hidden rounded-2xl border border-teal-500/30 bg-gradient-to-br from-teal-50/80 via-white to-cyan-50/50 shadow-lg dark:from-gray-900 dark:via-gray-900 dark:to-teal-950/20 dark:border-teal-700/50" dir="rtl">
    <div className="relative overflow-hidden border-b border-teal-200/70 dark:border-teal-800/60 px-4 py-5 sm:px-6">
      <div className="absolute -left-8 -top-12 h-40 w-40 rounded-full border-[18px] border-teal-500/5" />
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-lg shadow-teal-600/20"><SignalIcon className="h-7 w-7" /></span><div><h2 className="text-xl font-black text-teal-800 dark:text-teal-300">نبض سبد</h2><p className="mt-1 text-xs text-gray-500 dark:text-gray-400">مرکز تحلیل، پایش و شبیه‌سازی سبد سهام شما</p></div></div>
        <div className="text-xs text-gray-500 dark:text-gray-400">{snapshotAt ? `آخرین اسنپ‌شات: ${new Date(snapshotAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}` : 'در انتظار داده اسنپ‌شات مرکزی'}</div>
      </div>
      <div className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className={metric}><p className="text-xs text-gray-500">ارزش قابل محاسبه</p><p className="mt-1 font-bold">{money(totalValue)} <small>ریال</small></p></div>
        <div className={metric}><p className="text-xs text-gray-500">بهای تمام‌شده</p><p className="mt-1 font-bold">{money(totalCost)} <small>ریال</small></p></div>
        <div className={metric}><p className="text-xs text-gray-500">سود / زیان</p><p className={`mt-1 font-bold ${totalPnl >= 0 ? positive : negative}`}>{money(totalPnl)} <small>ریال</small></p></div>
        <div className={metric}><p className="text-xs text-gray-500">بازده سبد</p><p className={`mt-1 font-bold ${(totalPnlPercent || 0) >= 0 ? positive : negative}`}>{pct(totalPnlPercent)}</p></div>
      </div>
      {loadError && <p className="relative mt-3 rounded-lg bg-amber-100/70 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{loadError}</p>}
    </div>
    <div className="flex gap-2 overflow-x-auto border-b border-gray-200 px-3 py-3 dark:border-gray-700" role="tablist" aria-label="بخش‌های نبض سبد">
      {tabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={active === tab.id} onClick={() => setActive(tab.id)} className={`shrink-0 rounded-xl px-3 py-2 text-xs font-bold transition-all sm:px-4 ${active === tab.id ? 'bg-teal-600 text-white shadow-md' : 'bg-gray-100 text-gray-600 hover:bg-teal-50 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-teal-950/40'}`}><span className="ml-1.5">{tab.icon}</span>{tab.label}</button>)}
    </div>
    <div className="p-3 sm:p-5">
      {active === 'mirror' && <div className="space-y-3"><div className={panel}><h3 className="mb-3 font-bold">نمای تجمیعی دارایی‌ها</h3>{holdings.length ? <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm"><thead><tr className="text-xs text-gray-500"><th className="p-2 text-right">نماد</th><th className="p-2 text-left">تعداد</th><th className="p-2 text-left">قیمت مبنا</th><th className="p-2 text-left">ارزش</th><th className="p-2 text-left">سود/زیان</th></tr></thead><tbody>{holdings.map(item => <tr key={item.symbol} className="border-t border-gray-100 dark:border-gray-700"><td className="p-2 font-bold">{item.symbol}<div className="text-xs font-normal text-gray-500">{item.name}</div></td><td className="p-2 text-left">{money(item.quantity)}</td><td className="p-2 text-left">{money(item.price)}</td><td className="p-2 text-left">{money(item.currentValue)}</td><td className={`p-2 text-left font-semibold ${(item.pnl || 0) >= 0 ? positive : negative}`}>{money(item.pnl)} <small>({pct(item.pnlPercent)})</small></td></tr>)}</tbody></table></div> : <p className="text-sm text-gray-500">سبد برای نمایش خالی است.</p>}<p className="mt-3 text-xs text-gray-500">قیمت مبنا از اسنپ‌شات مرکزی All Symbols خوانده می‌شود؛ در نبود قیمت معتبر، مقدار ساختگی جایگزین نمی‌شود.</p></div></div>}
      {active === 'health' && <div className="grid gap-3 lg:grid-cols-2"><div className={panel}><h3 className="font-bold">شاخص تمرکز و سلامت سبد</h3><div className="mt-4 flex items-center gap-4"><div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border-[7px] border-teal-500/30 text-2xl font-black text-teal-700 dark:text-teal-300">{healthScore ?? '—'}</div><div><p className="font-semibold">{healthScore == null ? 'داده کافی نیست' : healthScore >= 75 ? 'تمرکز و ریسک در محدوده متعادل‌تر' : healthScore >= 50 ? 'نیازمند توجه به تمرکز سبد' : 'تمرکز یا افت نمادها بالاست'}</p><p className="mt-1 text-xs leading-6 text-gray-500">امتیاز نمایشی بر اساس تمرکز وزنی نماد و صنعت و تعداد نمادهای دارای افت بیش از ۱۰٪ است؛ مدل ریسک پیش‌بینی‌کننده نیست.</p></div></div><div className="mt-4 grid grid-cols-2 gap-2"><div className={metric}><p className="text-xs text-gray-500">بیشترین وزن نماد</p><p className="mt-1 font-bold">{pct(topWeight)}</p></div><div className={metric}><p className="text-xs text-gray-500">بیشترین وزن صنعت</p><p className="mt-1 font-bold">{pct(largestSector)}</p></div></div></div><div className={panel}><h3 className="mb-3 font-bold">توزیع سرمایه در صنایع</h3>{sectorWeights.length ? sectorWeights.map(sector => <div key={sector.name} className="mb-3"><div className="mb-1 flex justify-between text-xs"><span>{sector.name}</span><b>{pct(sector.weight)}</b></div><div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800"><div className="h-full rounded-full bg-gradient-to-l from-teal-500 to-cyan-400" style={{ width: `${Math.min(100, sector.weight)}%` }} /></div></div>) : <p className="text-sm text-gray-500">اطلاعات صنعت یا قیمت معتبر در دسترس نیست.</p>}</div></div>}
      {active === 'price' && <div className={panel}><h3 className="font-bold">اثر تغییر هم‌زمان قیمت نمادهای سبد</h3><p className="mt-2 text-sm text-gray-500">این سناریو فرض می‌کند همه نمادهای دارای قیمت معتبر به یک نسبت تغییر کنند.</p><div className="mt-5 flex flex-wrap items-center gap-3"><label className="text-sm font-semibold">تغییر فرضی قیمت: {pct(scenarioPercent)}</label><input aria-label="درصد تغییر فرضی قیمت" type="range" min="-30" max="30" step="1" value={scenarioPercent} onChange={event => setScenarioPercent(Number(event.target.value))} className="min-w-[180px] flex-1 accent-teal-600" /></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className={metric}><p className="text-xs text-gray-500">ارزش فعلی</p><p className="mt-1 text-lg font-bold">{money(totalValue)} ریال</p></div><div className={metric}><p className="text-xs text-gray-500">ارزش در سناریو</p><p className="mt-1 text-lg font-bold">{money(simulatedValue)} ریال</p></div><div className={metric}><p className="text-xs text-gray-500">تغییر ارزش</p><p className={`mt-1 text-lg font-bold ${scenarioPercent >= 0 ? positive : negative}`}>{money(simulatedValue - totalValue)} ریال</p></div></div><p className="mt-3 text-xs text-gray-500">سناریو صرفاً محاسباتی است و پیش‌بینی قیمت یا توصیه معامله محسوب نمی‌شود.</p></div>}
      {active === 'trade' && <div className={panel}><h3 className="font-bold">آزمایش خرید و فروش فرضی</h3><p className="mt-2 text-sm text-gray-500">تغییرات فقط در همین شبیه‌ساز محاسبه می‌شوند و هیچ سفارشی ثبت نمی‌شود.</p><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><select value={tradeSymbol} onChange={event => { setTradeSymbol(event.target.value); setTradeApplied(false); setTradePrice(''); }} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800"><option value="">انتخاب نماد بازار</option>{[...new Map([...holdings.map(item => ({ symbol: item.symbol, name: item.name })), ...marketRows.filter(item => item.symbol).map(item => ({ symbol: norm(item.symbol), name: item.name || item.symbol || "" }))].map(item => [norm(item.symbol), item])).values()].map(item => <option key={item.symbol} value={item.symbol}>{item.symbol} — {item.name}</option>)}</select><select value={tradeSide} onChange={event => { setTradeSide(event.target.value as 'buy' | 'sell'); setTradeApplied(false); }} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800"><option value="buy">خرید فرضی</option><option value="sell">فروش فرضی</option></select><input type="number" min="1" value={tradeQuantity} onChange={event => { setTradeQuantity(event.target.value); setTradeApplied(false); }} placeholder="تعداد سهم" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800" /><input type="number" min="1" value={tradePrice} onChange={event => { setTradePrice(event.target.value); setTradeApplied(false); }} placeholder={selectedTrade?.price ? `قیمت فعلی: ${money(selectedTrade.price)}` : 'قیمت فرضی (ریال)'} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800" /></div><button type="button" disabled={!tradeValid} onClick={() => setTradeApplied(true)} className="mt-4 rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">محاسبه معامله فرضی</button>{tradeApplied && tradeValid && <div className="mt-4 grid gap-3 sm:grid-cols-3"><div className={metric}><p className="text-xs text-gray-500">مبلغ معامله فرضی</p><p className="mt-1 font-bold">{money(parsedQuantity * parsedPrice)} ریال</p></div><div className={metric}><p className="text-xs text-gray-500">تعداد جدید نماد</p><p className="mt-1 font-bold">{money(postTradeQuantity)} سهم</p></div><div className={metric}><p className="text-xs text-gray-500">ارزش موقعیت پس از معامله با قیمت بازار</p><p className="mt-1 font-bold">{money(postTradePositionValue)} ریال</p></div></div>}<p className="mt-3 text-xs text-gray-500">خرید نماد جدید نیز قابل شبیه‌سازی است. برای فروش باید نماد در سبد موجود باشد. وجه نقد آزاد، کارمزد و میانگین بهای تمام‌شده جدید در این نسخه محاسبه نمی‌شود.</p></div>}
      {active === 'technical' && <div className={panel}><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">تحلیل تکنیکال و وضعیت رادار</h3><span className="text-xs text-gray-500">{radar?.calculatedAt ? `آخرین محاسبه رادار: ${new Date(radar.calculatedAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}` : 'خروجی ذخیره‌شده رادار در دسترس نیست'}</span></div>{holdings.length ? <div className="grid gap-3 md:grid-cols-2">{holdings.map(item => { const opportunity = radarMap.get(item.symbol); return <div key={item.symbol} className="rounded-xl border border-gray-200 p-3 dark:border-gray-700"><div className="flex items-center justify-between gap-2"><b>{item.symbol}</b><span className={`rounded-full px-2 py-1 text-xs font-bold ${opportunity?.group === 'confirmed' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : opportunity?.group === 'early' ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'}`}>{opportunity?.group === 'confirmed' ? 'فرصت تأییدشده' : opportunity?.group === 'early' ? 'فرصت زودهنگام' : 'بدون فرصت ثبت‌شده'}</span></div>{opportunity ? <><div className="mt-3 grid grid-cols-3 gap-2 text-xs"><div><p className="text-gray-500">امتیاز</p><b>{money(opportunity.score)} از ۱۰۰</b></div><div><p className="text-gray-500">RSI</p><b>{money(opportunity.rsi14)}</b></div><div><p className="text-gray-500">شتاب حجم</p><b>{opportunity.volumePaceRatio == null ? '—' : `${opportunity.volumePaceRatio}x`}</b></div></div><p className="mt-2 text-xs text-gray-500">{(opportunity.reasons || []).slice(0, 3).join(' · ') || 'جزئیات شرایط در خروجی رادار موجود نیست.'}</p></> : <p className="mt-2 text-xs text-gray-500">در آخرین خروجی ذخیره‌شده رادار، فرصت زودهنگام یا تأییدشده‌ای برای این نماد ثبت نشده است؛ این وضعیت به‌تنهایی به معنی سیگنال فروش نیست.</p>}</div>; })}</div> : <p className="text-sm text-gray-500">نمادی در سبد برای تحلیل وجود ندارد.</p>}<p className="mt-3 text-xs text-gray-500">این بخش فقط خروجی ذخیره‌شده رادار را می‌خواند و اسکن جدید یا درخواست نمادبه‌نماد ایجاد نمی‌کند. شاخص‌های تکنیکال فقط در صورت وجود در خروجی رادار نمایش داده می‌شوند.</p></div>}
    </div>
    <div className="border-t border-teal-200/70 px-4 py-3 text-center text-xs text-teal-800 dark:border-teal-800/60 dark:text-teal-300">داده‌ها از کش و خروجی‌های ذخیره‌شده رونیا خوانده می‌شوند؛ این کارت هیچ درخواست مستقیمی به BRS ارسال نمی‌کند.</div>
  </section>;
};

export default PortfolioPulseCard;
