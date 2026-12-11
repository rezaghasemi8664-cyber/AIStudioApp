import React, { useEffect, useMemo, useState } from 'react';
import { appApiFetch } from '../services/apiConfigService';

interface RoniaAssistantProps { isOnline: boolean; onNavigate?: (tab: string) => void; }
interface AssistantAction { label: string; tab: string; symbol?: string; }
interface AssistantRow {
  symbol: string; currentPrice: number | null; closingPrice: number | null; priceChangePercent: number | null;
  technicalScore: number | null; fundamentalScore: number | null; totalScore: number | null;
  trend: string; riskLevel: string; pe: number | null; eps: number | null;
  tradedVolume: number | null; tradedValue: number | null; netMoneyFlow: number | null;
  realMoneyFlow: number | null; legalMoneyFlow: number | null; monthlyReturnPercent?: number | null; qualityText?: string;
}
interface AssistantResult { title?: string; answer: string; type?: string; status?: string; actions?: AssistantAction[]; rows?: AssistantRow[]; row?: AssistantRow; failed?: any[]; warnings?: string[]; dataSources?: string[]; calculatedAt?: string; }
interface ToolField { name: string; label: string; type: 'number'|'text'|'select'|'textarea'; required?: boolean; min?: number; max?: number; placeholder?: string; options?: Array<{value:string;label:string}>; }
interface AssistantTool { id: string; title: string; description: string; fields: ToolField[]; }
interface ToolHistory { id: string; toolId: string; title: string; status: string; inputs: Record<string, any>; result: any; notes?: string[]; calculatedAt: string; dataSources?: string[]; warnings?: string[]; }

const n = (v: any, digits = 0) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('fa-IR', { maximumFractionDigits: digits });
const p = (v: any) => v == null || !Number.isFinite(Number(v)) ? '—' : `${n(v, 2)}٪`;
const unwrap = (response: any) => response?.data?.data ?? response?.data ?? response;

const RoniaAssistant: React.FC<RoniaAssistantProps> = ({ isOnline, onNavigate }) => {
  const [message, setMessage] = useState('');
  const [history, setHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [lastResult, setLastResult] = useState<AssistantResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [tools, setTools] = useState<AssistantTool[]>([]);
  const [selectedTool, setSelectedTool] = useState('');
  const [toolInputs, setToolInputs] = useState<Record<string, any>>({});
  const [toolBusy, setToolBusy] = useState(false);
  const [toolResult, setToolResult] = useState<ToolHistory | null>(null);
  const [toolHistory, setToolHistory] = useState<ToolHistory[]>([]);
  const [toolError, setToolError] = useState('');

  const activeTool = useMemo(() => tools.find(tool => tool.id === selectedTool) || null, [tools, selectedTool]);

  useEffect(() => {
    if (!isOnline) return;
    let active = true;
    Promise.all([
      appApiFetch<any>('/ronia-assistant/tools'),
      appApiFetch<any>('/ronia-assistant/history')
    ]).then(([toolResponse, historyResponse]) => {
      if (!active) return;
      const toolData = unwrap(toolResponse);
      const historyData = unwrap(historyResponse);
      const list = Array.isArray(toolData) ? toolData : Array.isArray(toolData?.data) ? toolData.data : [];
      setTools(list);
      setSelectedTool(current => current || list[0]?.id || '');
      setToolHistory(Array.isArray(historyData) ? historyData : Array.isArray(historyData?.data) ? historyData.data : []);
    }).catch(() => { if (active) setToolError('دریافت فهرست ابزارها یا تاریخچه انجام نشد.'); });
    return () => { active = false; };
  }, [isOnline]);

  useEffect(() => {
    if (!activeTool) return;
    setToolInputs(current => {
      const next: Record<string, any> = {};
      activeTool.fields.forEach(field => { next[field.name] = current[field.name] ?? (field.type === 'select' ? field.options?.[0]?.value ?? '' : ''); });
      return next;
    });
    setToolResult(null);
    setToolError('');
  }, [activeTool?.id]);

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = message.trim();
    if (!text || !isOnline || loading) return;
    setHistory(items => [...items, { role: 'user', text }]);
    setMessage(''); setLoading(true);
    try {
      const response = await appApiFetch<any>('/ronia-assistant/query', { method: 'POST', body: JSON.stringify({ message: text }) });
      const result: AssistantResult = unwrap(response);
      setLastResult(result);
      setHistory(items => [...items, { role: 'assistant', text: result?.answer || 'پاسخی برای درخواست پیدا نشد.' }]);
    } catch (error: any) {
      setLastResult(null);
      setHistory(items => [...items, { role: 'assistant', text: error?.message || 'دریافت پاسخ ناموفق بود.' }]);
    } finally { setLoading(false); }
  };

  const executeTool = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeTool || !isOnline || toolBusy) return;
    setToolBusy(true); setToolError(''); setToolResult(null);
    try {
      const payload: Record<string, any> = { ...toolInputs };
      activeTool.fields.forEach(field => {
        if (field.type === 'number' && payload[field.name] !== '') payload[field.name] = Number(payload[field.name]);
      });
      const response = await appApiFetch<any>(`/ronia-assistant/tools/${activeTool.id}/execute`, { method: 'POST', body: JSON.stringify(payload) });
      const result: ToolHistory = unwrap(response);
      setToolResult(result);
      setToolHistory(items => [result, ...items.filter(item => item.id !== result.id)].slice(0, 50));
    } catch (error: any) {
      setToolError(error?.message || 'اجرای محاسبه ناموفق بود؛ ورودی‌ها را بررسی کنید.');
    } finally { setToolBusy(false); }
  };

  const examples = ['قیمت فملی چیست؟', 'امتیاز فملی', 'جریان پول فولاد', 'ریسک شپنا', 'بازده یک ماه فملی', 'کیفیت داده فملی', 'فملی و فولاد را مقایسه کن'];
  const visibleActions = lastResult?.actions ?? [];

  return (
    <div className="roniya-assistant-workstation max-w-6xl mx-auto space-y-6" dir="rtl">
      <div className="mb-2"><h2 className="text-2xl font-black text-cyan-600 dark:text-cyan-400">دستیار رونیا</h2><p className="mt-1 text-xs text-slate-500">موتور محاسبات قطعی، شفاف و بدون وابستگی به BRS</p></div>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 p-5 shadow-sm">
        <h3 className="mb-4 font-black">پرسش درباره بازار و نمادها</h3>
        <div className="flex flex-wrap gap-2 mb-5">{examples.map(example => <button key={example} type="button" onClick={() => setMessage(example)} className="px-3 py-2 rounded-full border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800">{example}</button>)}</div>
        <form onSubmit={submit} className="flex gap-2"><input value={message} onChange={e => setMessage(e.target.value)} placeholder="سؤال خود را درباره یک یا چند نماد وارد کنید..." className="flex-1 rounded-xl border border-slate-300 dark:border-slate-600 bg-transparent px-4 py-3 outline-none focus:ring-2 focus:ring-cyan-500" /><button type="submit" disabled={!isOnline || loading || !message.trim()} aria-busy={loading} className="inline-flex min-w-[104px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 px-5 py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-60">{loading ? 'در حال پاسخ‌گویی…' : 'پرسش'}</button></form>
        <div className="mt-5 space-y-3 min-h-20">
          {!history.length && <div className="text-center text-sm text-slate-400 py-6">نمونه سؤال را انتخاب کنید یا نام نماد را بنویسید.</div>}
          {history.map((item, index) => <div key={index} className={item.role === 'user' ? 'mr-8 rounded-xl bg-cyan-50 dark:bg-cyan-950/30 p-4' : 'ml-8 rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4'}><div className="text-xs text-slate-500 mb-1">{item.role === 'user' ? 'شما' : 'دستیار رونیا'}</div><div className="text-sm leading-7">{item.text}</div></div>)}
        </div>
        {lastResult?.row && <div className="mt-5 grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            ['قیمت پایانی', n(lastResult.row.closingPrice)], ['تغییر روزانه', p(lastResult.row.priceChangePercent)],
            ['امتیاز کل', n(lastResult.row.totalScore)], ['P/E', n(lastResult.row.pe, 2)],
            ['جریان پول', n(lastResult.row.netMoneyFlow)], ['بازده یک‌ماهه', p(lastResult.row.monthlyReturnPercent)],
            ['ریسک', lastResult.row.riskLevel || '—'], ['روند', lastResult.row.trend || '—'],
          ].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 bg-slate-50 dark:bg-slate-900/40"><div className="text-xs text-slate-500">{label}</div><div className="font-black mt-1">{value}</div></div>)}
          <div className="col-span-2 md:col-span-4 text-xs text-slate-500">{lastResult.row.qualityText}</div>
        </div>}
        {lastResult?.rows && lastResult.rows.length > 1 && <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><table className="w-full text-sm"><thead><tr className="bg-slate-100 dark:bg-slate-800"><th className="p-2">نماد</th><th className="p-2">قیمت پایانی</th><th className="p-2">تغییر</th><th className="p-2">امتیاز کل</th><th className="p-2">P/E</th><th className="p-2">جریان پول</th><th className="p-2">بازده ماه</th><th className="p-2">ریسک</th></tr></thead><tbody>{lastResult.rows.map(row => <tr key={row.symbol} className="border-t border-slate-100 dark:border-slate-800"><td className="p-2 font-bold">{row.symbol}</td><td className="p-2">{n(row.closingPrice)}</td><td className="p-2">{p(row.priceChangePercent)}</td><td className="p-2">{n(row.totalScore)}</td><td className="p-2">{n(row.pe, 2)}</td><td className="p-2">{n(row.netMoneyFlow)}</td><td className="p-2">{p(row.monthlyReturnPercent)}</td><td className="p-2">{row.riskLevel || '—'}</td></tr>)}</tbody></table></div>}
        {lastResult?.failed?.length ? <div className="mt-4 text-xs text-amber-600">برخی نمادها قابل پردازش نبودند: {lastResult.failed.map(item => item.symbol || item).join('، ')}</div> : null}
        {lastResult?.warnings?.length ? <div className="mt-3 rounded-lg bg-amber-50 dark:bg-amber-950/20 p-3 text-xs leading-6 text-amber-700 dark:text-amber-300">{lastResult.warnings.map((warning, index) => <div key={index}>{warning}</div>)}</div> : null}
        {(lastResult?.dataSources?.length || lastResult?.calculatedAt) ? <div className="mt-3 text-[11px] leading-6 text-slate-500">منابع داده: {(lastResult.dataSources ?? []).join('، ') || 'نامشخص'}{lastResult.calculatedAt ? ` · زمان محاسبه: ${new Date(lastResult.calculatedAt).toLocaleString('fa-IR')}` : ''}</div> : null}
        {visibleActions.length ? <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-700 flex flex-wrap gap-2">{visibleActions.map((action, index) => <button key={index} type="button" onClick={() => onNavigate?.(action.tab)} className="px-3 py-2 rounded-lg border text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800">{action.label}</button>)}</div> : null}
      </section>

      <section className="rounded-2xl border border-teal-200 dark:border-teal-800 bg-white/80 dark:bg-slate-900/60 p-5 shadow-sm">
        <div className="mb-4"><h3 className="text-lg font-black text-teal-700 dark:text-teal-300">ابزارهای محاسبات مالی</h3><p className="mt-1 text-xs leading-6 text-slate-500">تمام محاسبات بر اساس داده‌ای است که وارد می‌کنید؛ هیچ داده بازار یا نرخ کارمزدی حدس زده نمی‌شود.</p></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{tools.map(tool => <button key={tool.id} type="button" onClick={() => setSelectedTool(tool.id)} className={`rounded-xl border p-3 text-right transition-colors ${selectedTool === tool.id ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'}`}><div className="text-sm font-bold">{tool.title}</div><div className="mt-1 text-xs leading-5 text-slate-500">{tool.description}</div></button>)}</div>
        {activeTool && <form onSubmit={executeTool} className="mt-5 rounded-xl border border-slate-200 dark:border-slate-700 p-4">
          <h4 className="font-bold">{activeTool.title}</h4><p className="mt-1 mb-4 text-xs text-slate-500">{activeTool.description}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {activeTool.fields.map(field => <label key={field.name} className={field.type === 'textarea' ? 'sm:col-span-2 block' : 'block'}>
              <span className="mb-1 block text-xs font-semibold">{field.label}{field.required ? ' *' : ''}</span>
              {field.type === 'select' ? <select required={field.required} value={toolInputs[field.name] ?? ''} onChange={e => setToolInputs(values => ({...values,[field.name]:e.target.value}))} className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent px-3 py-2 text-sm">{field.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                : field.type === 'textarea' ? <textarea required={field.required} rows={4} value={toolInputs[field.name] ?? ''} placeholder={field.placeholder} onChange={e => setToolInputs(values => ({...values,[field.name]:e.target.value}))} className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent px-3 py-2 text-sm font-mono" />
                : <input required={field.required} type={field.type === 'number' ? 'number' : 'text'} min={field.min} max={field.max} step={field.type === 'number' ? 'any' : undefined} value={toolInputs[field.name] ?? ''} placeholder={field.placeholder} onChange={e => setToolInputs(values => ({...values,[field.name]:e.target.value}))} className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent px-3 py-2 text-sm" />}
            </label>)}
          </div>
          <button type="submit" disabled={!isOnline || toolBusy} className="mt-4 rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{toolBusy ? 'در حال محاسبه…' : 'اجرای محاسبه'}</button>
          {toolError && <p className="mt-3 rounded-lg bg-rose-50 dark:bg-rose-950/20 p-3 text-xs text-rose-700 dark:text-rose-300">{toolError}</p>}
          {toolResult && <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><b>{toolResult.title}</b><span className="text-xs text-slate-500">{new Date(toolResult.calculatedAt).toLocaleString('fa-IR')}</span></div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">{Object.entries(toolResult.result || {}).filter(([,value]) => typeof value === 'number' || typeof value === 'boolean').map(([key,value]) => <div key={key} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3"><div className="text-xs text-slate-500">{key}</div><div className="mt-1 font-bold">{typeof value === 'boolean' ? (value ? 'بله' : 'خیر') : n(value, 2)}</div></div>)}</div>
            {Array.isArray(toolResult.notes) && <ul className="mt-3 list-disc space-y-1 pr-5 text-xs leading-6 text-slate-600 dark:text-slate-300">{toolResult.notes.map((note,index) => <li key={index}>{note}</li>)}</ul>}
            <details className="mt-3"><summary className="cursor-pointer text-xs font-semibold">نمایش جزئیات کامل محاسبه</summary><pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100" dir="ltr">{JSON.stringify(toolResult.result,null,2)}</pre></details>
            <div className="mt-2 text-[11px] text-slate-500">منبع: ورودی‌های شما و موتور محاسبات قطعی رونیا · بدون BRS</div>
          </div>}
        </form>}
      </section>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 p-5">
        <div className="mb-3 flex items-center justify-between"><h3 className="font-black">تاریخچه محاسبات</h3><span className="text-xs text-slate-500">{n(toolHistory.length)} مورد · نگهداری ۵۰ اجرای اخیر</span></div>
        {!toolHistory.length ? <p className="text-sm text-slate-500">هنوز محاسبه‌ای ثبت نشده است.</p> : <div className="space-y-2">{toolHistory.map(item => <details key={item.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3"><summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm"><b>{item.title}</b><span className="text-xs text-slate-500">{new Date(item.calculatedAt).toLocaleString('fa-IR')}</span></summary><pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100" dir="ltr">{JSON.stringify({inputs:item.inputs,result:item.result,notes:item.notes},null,2)}</pre></details>)}</div>}
      </section>
    </div>
  );
};

export default RoniaAssistant;
