import React, { useCallback, useEffect, useState } from 'react';
import { get, put } from '../services/apiClient';

type AlertConfig = { enabled: boolean; threshold: number };
type SymbolConfig = { name?: string; alerts: Record<string, AlertConfig> };
type ConfigMap = Record<string, SymbolConfig>;

const ALERTS: Array<{ key: string; label: string; thresholdLabel?: string; defaultValue?: number; unit?: string }> = [
  { key: 'targetPrice', label: 'قیمت هدف', thresholdLabel: 'قیمت (ریال)', unit: 'ریال' },
  { key: 'stopLoss', label: 'حد ضرر', thresholdLabel: 'قیمت (ریال)', unit: 'ریال' },
  { key: 'profitPercent', label: 'درصد سود', thresholdLabel: 'حد سود (%)', defaultValue: 5, unit: '%' },
  { key: 'lossPercent', label: 'درصد زیان', thresholdLabel: 'حد زیان (%)', defaultValue: 5, unit: '%' },
  { key: 'dailyRise', label: 'رشد غیرعادی روزانه', thresholdLabel: 'درصد رشد (%)', defaultValue: 3, unit: '%' },
  { key: 'dailyFall', label: 'افت غیرعادی روزانه', thresholdLabel: 'درصد افت (%)', defaultValue: 3, unit: '%' },
  { key: 'realMoneyInflow', label: 'ورود پول حقیقی', thresholdLabel: 'حداقل خالص خرید (سهم)', defaultValue: 0, unit: 'سهم' },
  { key: 'realMoneyOutflow', label: 'خروج پول حقیقی', thresholdLabel: 'حداقل خالص فروش (سهم)', defaultValue: 0, unit: 'سهم' },
  { key: 'volumeSurge', label: 'افزایش غیرعادی حجم', thresholdLabel: 'ضریب میانگین حجم ۲۰روزه', defaultValue: 1.5, unit: 'برابر' },
  { key: 'sma20Cross', label: 'عبور قیمت از SMA20' },
  { key: 'sma50Cross', label: 'عبور قیمت از SMA50' },
  { key: 'rsiOverbought', label: 'RSI اشباع خرید', thresholdLabel: 'حد RSI', defaultValue: 70 },
  { key: 'rsiOversold', label: 'RSI اشباع فروش', thresholdLabel: 'حد RSI', defaultValue: 30 },
  { key: 'macdBullish', label: 'تقاطع صعودی MACD' },
  { key: 'macdBearish', label: 'تقاطع نزولی MACD' },
  { key: 'supportBreak', label: 'شکست حمایت ۲۰روزه' },
  { key: 'resistanceBreak', label: 'شکست مقاومت ۲۰روزه' },
  { key: 'radarEarly', label: 'ورود به فرصت زودهنگام رادار' },
  { key: 'radarConfirmed', label: 'ورود به فرصت تأییدشده رادار' },
  { key: 'radarInvalidated', label: 'از بین رفتن تأیید رادار' },
  { key: 'codalImportant', label: 'انتشار اطلاعیه مهم کدال' },
];

const PortfolioMonitorAlerts: React.FC<{ symbols: Array<{ symbol: string; name: string }> }> = ({ symbols }) => {
  const [config, setConfig] = useState<ConfigMap>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const result = await get<ConfigMap>('/portfolio-monitor-alerts');
      if (!result.success || !result.data) throw new Error(result.message || 'دریافت تنظیمات هشدارها ناموفق بود.');
      setConfig(result.data);
      setError('');
    } catch (e: any) { setError(e?.message || 'دریافت تنظیمات هشدارها ناموفق بود.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const updateAlert = (symbol: string, key: string, patch: Partial<AlertConfig>) => {
    setConfig(current => {
      const existing = current[symbol] || { alerts: {} };
      const previous = existing.alerts[key] || { enabled: false, threshold: ALERTS.find(a => a.key === key)?.defaultValue ?? 0 };
      return { ...current, [symbol]: { ...existing, alerts: { ...existing.alerts, [key]: { ...previous, ...patch } } } };
    });
  };
  const save = async (symbol: string) => {
    setSaving(symbol);
    try {
      const result = await put<SymbolConfig>(`/portfolio-monitor-alerts/${encodeURIComponent(symbol)}`, { alerts: config[symbol]?.alerts || {} });
      if (!result.success) throw new Error(result.message || 'ذخیره تنظیمات هشدار ناموفق بود.');
      setConfig(current => ({ ...current, [symbol]: result.data || current[symbol] }));
      setError('');
    } catch (e: any) { setError(e?.message || 'ذخیره تنظیمات هشدار ناموفق بود.'); }
    finally { setSaving(null); }
  };

  return <div className="border-t border-gray-200 dark:border-gray-700 p-4 space-y-3">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <div><h4 className="font-bold text-base">هشدارهای سبد سهام</h4><p className="text-xs text-gray-500 mt-1">تنظیمات مستقل برای هر نماد؛ فقط نمادهای همین پایش بررسی می‌شوند.</p></div>
      <span className="text-xs text-gray-500">{symbols.length.toLocaleString('fa-IR')} نماد</span>
    </div>
    {loading ? <p className="text-sm text-gray-500">در حال دریافت تنظیمات…</p> : null}
    {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
      {symbols.map(item => {
        const symbolConfig = config[item.symbol] || { alerts: {} };
        const activeCount = ALERTS.filter(alert => symbolConfig.alerts[alert.key]?.enabled).length;
        const isOpen = expanded === item.symbol;
        return <article key={item.symbol} className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/30 overflow-hidden">
          <button type="button" onClick={() => setExpanded(isOpen ? null : item.symbol)} className="w-full p-3 flex items-center justify-between text-right gap-3 hover:bg-gray-50 dark:hover:bg-gray-800/60">
            <span><strong className="block text-sm">{item.symbol}</strong><small className="text-gray-500">{item.name}</small></span>
            <span className="text-xs text-cyan-700 dark:text-cyan-300">{activeCount.toLocaleString('fa-IR')} هشدار فعال · {isOpen ? 'بستن' : 'تنظیم'}</span>
          </button>
          {isOpen && <div className="p-3 border-t border-gray-200 dark:border-gray-700 space-y-2">
            {ALERTS.map(alert => {
              const value = symbolConfig.alerts[alert.key] || { enabled: false, threshold: alert.defaultValue ?? 0 };
              return <div key={alert.key} className="flex items-center justify-between gap-3 py-1.5 border-b border-gray-100 dark:border-gray-800 last:border-0">
                <label className="flex items-center gap-2 text-xs min-w-0">
                  <input type="checkbox" checked={value.enabled} onChange={e => updateAlert(item.symbol, alert.key, { enabled: e.target.checked })} />
                  <span>{alert.label}</span>
                </label>
                {alert.thresholdLabel && <label className="flex items-center gap-1 text-[11px] text-gray-500 whitespace-nowrap">
                  <span>{alert.thresholdLabel}</span>
                  <input aria-label={alert.thresholdLabel} type="number" min="0" step="any" value={value.threshold} onChange={e => updateAlert(item.symbol, alert.key, { threshold: Number(e.target.value) })} className="w-20 rounded border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1 text-left" />
                </label>}
              </div>;
            })}
            <button type="button" disabled={saving === item.symbol} onClick={() => void save(item.symbol)} className="w-full rounded-lg bg-cyan-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{saving === item.symbol ? 'در حال ذخیره…' : 'ذخیره تنظیمات هشدارهای نماد'}</button>
          </div>}
        </article>;
      })}
    </div>
  </div>;
};
export default PortfolioMonitorAlerts;
