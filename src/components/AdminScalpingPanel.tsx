import React, { useState } from 'react';
import apiClient from '../api/apiClient';

type EngineKey = 'options' | 'valuable' | 'summary' | 'radar' | 'scalping';
type EngineResult = { message: string; count?: number; evaluatedAt?: string; details?: Record<string, any> };
const engines: Array<{ key: EngineKey; title: string; description: string }> = [
  { key: 'options', title: 'بازار آپشن', description: 'دریافت قراردادها، تحلیل شرایط بازار و ذخیره نتیجه ارزیابی' },
  { key: 'valuable', title: 'نمادهای ارزنده', description: 'ارزیابی تکنیکال و بنیادی نمادها و ثبت نتیجه معتبر در دیتابیس' },
  { key: 'summary', title: 'خلاصه بازار', description: 'تولید خلاصه روزانه از آخرین داده معتبر بازار و ذخیره آن' },
  { key: 'radar', title: 'رادار فرصت‌های پنهان', description: 'اسکن فرصت‌های زودهنگام و تأییدشده با تاریخچه تعدیل‌شده' },
  { key: 'scalping', title: 'نوسانگیری', description: 'دریافت آخرین خروجی موتور مرکزی نوسانگیری و نمایش سیگنال‌های ثبت‌شده' }
];
const faNumber = (value: unknown) => Number(value || 0).toLocaleString('fa-IR');
const faDate = (value?: string) => value ? new Date(value).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' }) : '—';

const AdminScalpingPanel: React.FC<{ onComplete?: () => void }> = ({ onComplete = () => undefined }) => {
  const [busyEngines, setBusyEngines] = useState<Set<EngineKey>>(new Set());
  const [results, setResults] = useState<Partial<Record<EngineKey, EngineResult>>>({});
  const [errors, setErrors] = useState<Partial<Record<EngineKey, string>>>({});
  const run = async (engine: EngineKey) => {
    if (busyEngines.has(engine)) return;
    setBusyEngines(previous => new Set(previous).add(engine));
    setErrors(previous => ({ ...previous, [engine]: undefined }));
    try {
      const response = await apiClient.post(`/admin-engines/${engine}/run`);
      const body = response?.data ?? response;
      if (!body?.success) throw new Error(body?.message || 'اجرای موتور ناموفق بود.');
      const data = body.data || {};
      const count = Number(data.count ?? data.total ?? data.resultsCount ?? data.contractCount ?? data.counts?.early + data.counts?.confirmed);
      setResults(previous => ({ ...previous, [engine]: {
        message: 'موتور با موفقیت فعال و نتایج ثبت گردید',
        count: Number.isFinite(count) ? count : undefined,
        evaluatedAt: data.evaluatedAt || data.calculatedAt || data.updatedAt || data.generatedAt || new Date().toISOString(),
        details: data
      }}));
      onComplete();
    } catch (error) {
      const candidate = error as { message?: string; response?: { data?: { message?: string } } };
      const raw = candidate?.response?.data?.message || candidate?.message || 'خطای نامشخص هنگام اجرای موتور';
      const message = /[\u0600-\u06FF]/.test(raw) ? raw : 'اجرای موتور با خطا مواجه شد. لطفاً دوباره تلاش کنید.';
      setErrors(previous => ({ ...previous, [engine]: message }));
    } finally {
      setBusyEngines(previous => { const next = new Set(previous); next.delete(engine); return next; });
    }
  };

  return <div dir="rtl" className="space-y-5">
    <div><h2 className="text-2xl font-extrabold">مدیریت موتورها</h2><p className="mt-1 text-sm text-gray-500">هر موتور را مستقل اجرا کنید؛ دکمه همان موتور تا پایان ارزیابی و ثبت نتیجه غیرفعال می‌ماند.</p></div>
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {engines.map(engine => {
        const result = results[engine.key];
        const isBusy = busyEngines.has(engine.key);
        const details = result?.details || {};
        const radarRows = [...(details.opportunities?.confirmed || []), ...(details.opportunities?.early || [])];
        const previewRows: any[] = engine.key === 'valuable' ? (details.results || []) :
          engine.key === 'options' ? (details.analysis?.candidates || details.analysis?.ranked || []) :
          engine.key === 'radar' ? radarRows :
          engine.key === 'scalping' ? (details.results || []) : [];
        const summaryText = engine.key === 'summary' ? String(details.content || details.summary || '') : '';
        return <section key={engine.key} className="rounded-2xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-5 space-y-4">
          <div><h3 className="text-lg font-bold">{engine.title}</h3><p className="mt-1 text-sm text-gray-500">{engine.description}</p></div>
          <button type="button" disabled={isBusy} onClick={() => void run(engine.key)} className="w-full rounded-xl bg-cyan-600 px-4 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {isBusy ? 'در حال اجرا و ثبت نتایج…' : 'فعال‌سازی موتور'}
          </button>
          {isBusy && <div className="text-sm text-cyan-700 dark:text-cyan-300">لطفاً تا پایان ارزیابی و ذخیره نتایج منتظر بمانید.</div>}
          {errors[engine.key] && <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/20 dark:text-rose-300">{errors[engine.key]}</div>}
          {result && <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-300">
            <div className="font-bold">{result.message}</div>
            {result.count !== undefined && <div className="mt-2">تعداد نتایج ثبت‌شده: {faNumber(result.count)}</div>}
            <div className="mt-1 text-xs">زمان تکمیل: {faDate(result.evaluatedAt)}</div>
            {previewRows.length > 0 && <div className="mt-3 space-y-1 border-t border-emerald-300/60 pt-2">
              <div className="font-semibold">نمونه نتایج ثبت‌شده</div>
              {previewRows.slice(0, 8).map((item, index) => <div key={String(item.symbol || item.contractSymbol || index)} className="flex justify-between gap-3 text-xs">
                <span>{item.symbol || item.contractSymbol || item.baseSymbol || item.name || 'نتیجه'}</span>
                <span>{item.score !== undefined ? `امتیاز ${faNumber(item.score)}` : item.qualityScore !== undefined ? `امتیاز ${faNumber(item.qualityScore)}` : ''}</span>
              </div>)}
            </div>}
            {summaryText && <div className="mt-3 max-h-52 overflow-y-auto whitespace-pre-wrap border-t border-emerald-300/60 pt-2 text-xs leading-6">{summaryText}</div>}
          </div>}
        </section>;
      })}
    </div>
  </div>;
};
export default AdminScalpingPanel;
