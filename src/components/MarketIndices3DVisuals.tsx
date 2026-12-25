import React, { useMemo, useState } from 'react';
import type { MarketRadarSnapshot, MarketRadarSector } from '../types/marketRadar';

type Props = { data: MarketRadarSnapshot | null; score: number | null };
const fa = (value: number | null | undefined, digits = 0) => value == null || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('fa-IR', { maximumFractionDigits: digits }).format(value);
const pct = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : (value > 0 ? '+' : value < 0 ? '−' : '') + fa(Math.abs(value), 2) + '٪';
const signedTone = (value: number | null | undefined) => value == null ? 'neutral' : value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral';
const clamp = (value: number, min = 5, max = 100) => Math.max(min, Math.min(max, value));

const Panel: React.FC<{ eyebrow: string; title: string; note: string; children: React.ReactNode; className?: string; icon: string }> = ({ eyebrow, title, note, children, className = '', icon }) => (
  <article className={'mi3d-panel ' + className}>
    <div className="mi3d-panel-heading"><div className="mi3d-panel-title"><span className="mi3d-card-icon" aria-hidden="true">{icon}</span><div><span className="mi3d-eyebrow">{eyebrow}</span><h3>{title}</h3></div></div><span className="mi3d-live-mark" aria-hidden="true" /></div>
    {children}
    <p className="mi3d-note">{note}</p>
  </article>
);

const MarketIndices3DVisuals: React.FC<Props> = ({ data, score }) => {
  const [flat, setFlat] = useState(false);
  const indices = data?.indices ?? [];
  const main = indices.find(item => /کل/.test(item.name) && !/هم.?وزن/.test(item.name));
  const equal = indices.find(item => /هم.?وزن/.test(item.name));
  const breadth = data?.breadth;
  const flow = breadth?.realFlow;
  const sectorRows = breadth?.sectors.rows ?? [];
  const hasSectorMoneyFlow = sectorRows.some(item => item.realMoneyFlow != null);
  const sectors = useMemo(() => [...sectorRows]
    .filter(item => !hasSectorMoneyFlow || item.realMoneyFlow != null)
    .sort((a, b) => hasSectorMoneyFlow ? (b.realMoneyFlow ?? 0) - (a.realMoneyFlow ?? 0) : (b.changePercent || 0) - (a.changePercent || 0))
    .slice(0, 8), [sectorRows, hasSectorMoneyFlow]);
  const maxSectorValue = Math.max(1, ...sectors.map(item => Math.abs(hasSectorMoneyFlow ? item.realMoneyFlow ?? 0 : item.changePercent ?? 0)));
  const buy = flow?.available ? flow.totalRealBuyVolume : null;
  const sell = flow?.available ? flow.totalRealSellVolume : null;
  const maxFlow = Math.max(1, buy ?? 0, sell ?? 0);
  const positive = breadth?.available ? breadth.positive : null;
  const negative = breadth?.available ? breadth.negative : null;
  const neutral = breadth?.available ? breadth.neutral : null;
  const maxBreadth = Math.max(1, positive ?? 0, negative ?? 0, neutral ?? 0);

  const indexItems = [{ label: 'شاخص کل', item: main }, { label: 'هم‌وزن', item: equal }];
  return <section className={'mi3d-suite ' + (flat ? 'mi3d-flat' : '')} aria-label="نمودارهای سه‌بعدی بازار">
    <div className="mi3d-suite-header">
      <div><span className="mi3d-eyebrow">RONIYA · MARKET DEPTH</span><h2>نمای زنده سه‌بعدی نبض بازار</h2></div>
      <button type="button" className="mi3d-view-toggle" onClick={() => setFlat(value => !value)} aria-pressed={flat}>{flat ? 'نمای عمقی' : 'نمای تخت'}</button>
    </div>
    <div className="mi3d-grid">
      <Panel eyebrow="01 / INDEX PULSE" title="نبض شاخص‌ها" note="ارتفاع ستون‌ها تغییر درصدی شاخص را در مقیاس دیداری مشترک نشان می‌دهد؛ مقدار و درصد واقعی کنار هر ستون درج شده است." className="mi3d-index-panel" icon="📈">
        <div className="mi3d-index-stage">
          {indexItems.map(({ label, item }) => {
            const change = item?.changePercent ?? null;
            const height = change == null ? 8 : clamp(Math.abs(change) * 13 + 12, 12, 100);
            return <div className="mi3d-index-column" key={label}>
              <div className="mi3d-index-value">{pct(change)}</div>
              <div className={'mi3d-column-shell ' + signedTone(change)}><div className="mi3d-column" style={{ height: height + '%' }} /></div>
              <strong>{label}</strong><span>{fa(item?.value, 2)}</span>
            </div>;
          })}
        </div>
      </Panel>
      <Panel eyebrow="02 / MARKET BREADTH" title="توزیع سه‌بعدی پهنای بازار" note="ارتفاع هر ستون متناسب با تعداد نمادهای مثبت، منفی و خنثی است؛ داده ناموجود به‌صورت ستون صفر/ساختگی نمایش داده نمی‌شود." className="mi3d-breadth-panel" icon="🌐">
        <div className="mi3d-breadth-stage">
          {([{ label: 'مثبت', value: positive, tone: 'positive' }, { label: 'منفی', value: negative, tone: 'negative' }, { label: 'خنثی', value: neutral, tone: 'neutral' }] as const).map(item => (
            <div className="mi3d-breadth-column" key={item.label}>
              <strong>{item.value == null ? '—' : fa(item.value)}</strong>
              <div className={'mi3d-column-shell ' + item.tone}><div className="mi3d-column" style={{ height: item.value == null ? '0%' : clamp((item.value / maxBreadth) * 100) + '%' }} /></div>
              <span>{item.label}</span>
            </div>
          ))}
        </div>
        <div className="mi3d-coverage">پوشش داده: {breadth?.available ? fa(breadth.coveragePercent, 1) + '٪' : 'در دسترس نیست'}</div>
      </Panel>
      <Panel eyebrow="03 / REAL FLOW" title="مقایسه خریداران و فروشندگان حقیقی" note={flow?.available ? 'مقایسه بر اساس حجم خرید و فروش حقیقی گزارش‌شده در داده بازار است؛ این نمودار ارزش پول یا تعداد افراد را جایگزین حجم نمی‌کند.' : 'داده معتبر حجم خرید و فروش حقیقی در این دریافت موجود نیست.'} className="mi3d-flow-panel" icon="💸">
        {flow?.available && buy != null && sell != null ? <div className="mi3d-flow-stage">
          {[{ label: 'خرید حقیقی', value: buy, tone: 'positive' }, { label: 'فروش حقیقی', value: sell, tone: 'negative' }].map(item => (
            <div className="mi3d-flow-row" key={item.label}><div className="mi3d-flow-meta"><strong>{item.label}</strong><b>{fa(item.value)}</b></div><div className="mi3d-flow-track"><div className={'mi3d-flow-fill ' + item.tone} style={{ width: Math.max(2, item.value / maxFlow * 100) + '%' }} /></div></div>
          ))}
          <div className="mi3d-flow-net">خالص حجم حقیقی: <strong>{fa(flow.netRealBuyVolume)} سهم</strong></div>
        </div> : <div className="mi3d-unavailable">اطلاعات کافی برای نمایش این نمودار وجود ندارد.</div>}
      </Panel>
      <Panel eyebrow="04 / SECTOR ROTATION" title="چرخش و عملکرد صنایع" note={sectors.some(item => item.realMoneyFlow != null) ? 'ترتیب بر اساس خالص جریان پول صنایع در موارد دارای داده؛ صنایع فاقد آن با تغییر قیمت قابل مقایسه‌اند.' : 'جریان پول تفکیک‌شده صنایع در داده فعلی موجود نیست؛ این نما فقط عملکرد درصدی و ارزش معاملات صنایع را نشان می‌دهد، نه ورود و خروج نقدینگی.'} className="mi3d-sector-panel" icon="🏭">
        {sectors.length ? <div className="mi3d-sector-list">{sectors.map((sector: MarketRadarSector) => {
          const metric = hasSectorMoneyFlow ? sector.realMoneyFlow : sector.changePercent;
          const width = metric == null ? 0 : clamp(Math.abs(metric) / maxSectorValue * 100, 4, 100);
          const hasFlow = hasSectorMoneyFlow && sector.realMoneyFlow != null;
          return <div className="mi3d-sector-row" key={sector.name}>
            <span className="mi3d-sector-name" title={sector.name}>{sector.name}</span>
            <div className="mi3d-sector-track"><div className={'mi3d-sector-fill ' + signedTone(metric)} style={{ width: width + '%' }} /></div>
            <strong>{hasFlow ? fa(sector.realMoneyFlow) : pct(sector.changePercent)}</strong>
          </div>;
        })}</div> : <div className="mi3d-unavailable">اطلاعات صنایع در دسترس نیست.</div>}
      </Panel>
      <Panel eyebrow="05 / MARKET CONDITION" title="چشم‌انداز ترکیبی بازار" note="این نما صرفاً شاخص‌های موجود و امتیاز توصیفی فعلی را تجسم می‌کند و سیگنال مستقل یا پیش‌بینی بازار نیست." className="mi3d-summary-panel" icon="🔭">
        <div className="mi3d-summary-stage">
          {[{ label: 'امتیاز بازار', value: score, max: 100, tone: 'neutral' }, { label: 'نماد مثبت', value: positive, max: maxBreadth, tone: 'positive' }, { label: 'نماد منفی', value: negative, max: maxBreadth, tone: 'negative' }].map(item => (
            <div className="mi3d-summary-pillar" key={item.label}>
              <div className={'mi3d-pillar-shell ' + item.tone}><div className="mi3d-pillar" style={{ height: item.value == null ? '0%' : clamp((item.value / item.max) * 100) + '%' }} /></div>
              <strong>{item.value == null ? '—' : fa(item.value)}</strong><span>{item.label}</span>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  </section>;
};

export default MarketIndices3DVisuals;
