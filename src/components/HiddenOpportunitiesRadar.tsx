import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './HiddenOpportunitiesRadar.css';
import {
  getHiddenOpportunitiesRadar,
  invalidateHiddenOpportunitiesRadarCache,
  type RadarOpportunity,
  type RadarSnapshot
} from '../services/hiddenOpportunitiesRadarService';
import { getSocket } from '../services/socketService';

const fa = (value: number | null | undefined, digits = 0): string =>
  value == null || !Number.isFinite(value)
    ? '—'
    : new Intl.NumberFormat('fa-IR', { maximumFractionDigits: digits }).format(value);
const price = (value: number | null | undefined): string => fa(value, 0);
const percent = (value: number | null | undefined): string =>
  value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${fa(Math.abs(value), 2)}٪`;
const normalizeFilterText = (value: string): string => value.normalize('NFKC').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u064B-\u065F\u0670]/g, '').replace(/\s+/g, '').toLocaleLowerCase('fa-IR');

const dateTime = (value: string | null | undefined): string => {
  if (!value) return 'نامشخص';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-arabext', { timeZone: 'Asia/Tehran', calendar: 'persian', numberingSystem: 'arabext', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
    : 'نامشخص';
};

const OpportunityCard: React.FC<{ item: RadarOpportunity }> = ({ item }) => (
  <article className="hor-opportunity-card">
    <div className="hor-opportunity-card__top">
      <div className="hor-opportunity-card__identity">
        <strong>{item.symbol}</strong>
        <span>{item.name || item.sector || 'نماد بازار'}</span>
      </div>
      <div className="hor-score" aria-label={`امتیاز ${item.score} از ۱۰۰`}>
        <b>{fa(item.score)}</b><small>امتیاز</small>
      </div>
    </div>
    <div className="hor-opportunity-card__price">
      <strong>{price(item.currentPrice)}</strong>
      <span className={item.changePercent == null ? '' : item.changePercent > 0 ? 'is-positive' : item.changePercent < 0 ? 'is-negative' : ''}>{percent(item.changePercent)}</span>
    </div>
    <div className="hor-opportunity-card__metrics">
      <div><small>RSI ۱۴</small><b>{fa(item.rsi14, 1)}</b></div>
      <div><small>شتاب حجم</small><b>{fa(item.volumePaceRatio, 2)}×</b></div>
      <div><small>میانگین ۲۰روزه</small><b>{price(item.sma20)}</b></div>
    </div>
    <details className="hor-opportunity-card__details">
      <summary>مشاهده دلایل و شرایط اعتبار</summary>
      <div className="hor-opportunity-card__detail-grid">
        <section>
          <b className="hor-detail-title is-positive">دلایل شناسایی</b>
          {item.reasons.length ? <ul>{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>دلیل ثبت نشده است.</p>}
        </section>
        <section>
          <b className="hor-detail-title">شرایط تأییدنشده</b>
          {item.pendingConditions.length ? <ul>{item.pendingConditions.map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>همه شرایط لازم برقرارند.</p>}
        </section>
      </div>
      <div className="hor-invalidation">
        <span>سطح هشدار میانگین ۲۰روزه: <b>{price(item.invalidation.belowSma20)}</b></span>
        <span>کف ۲۰روزه: <b>{price(item.invalidation.belowRecentLow20)}</b></span>
      </div>
      <small className="hor-card-timestamp">Snapshot: {dateTime(item.snapshotUpdatedAt)}</small>
    </details>
  </article>
);

type GroupProps = {
  kind: 'early' | 'confirmed';
  title: string;
  subtitle: string;
  description: string;
  items: RadarOpportunity[];
  available: boolean;
  filterControls?: React.ReactNode;
  noMatchesMessage?: string;
};

const OpportunityGroup: React.FC<GroupProps> = ({ kind, title, subtitle, description, items, available, filterControls, noMatchesMessage }) => (
  <section className={`hor-panel hor-panel--${kind}`} aria-labelledby={`hor-${kind}-title`}>
    <div className="hor-panel__topline">
      <span className="hor-panel__symbol" aria-hidden="true">
        {kind === 'early' ? (
          <svg viewBox="0 0 24 24"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.64 5.64l2.12 2.12m8.48 8.48 2.12 2.12m0-12.72-2.12 2.12m-8.48 8.48-2.12 2.12"/><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="1.5"/></svg>
        ) : (
          <svg viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19.5 6.8"/><path d="M12 2.8a9.2 9.2 0 1 0 9.2 9.2"/></svg>
        )}
      </span>
      <span className="hor-panel__eyebrow">{subtitle}</span>
      <span className="hor-panel__count">{fa(items.length)}</span>
    </div>
    <div className="hor-panel__heading">
      <div><h2 id={`hor-${kind}-title`}>{title}</h2><p>{description}</p></div>
      <span className="hor-panel__state"><i /> {items.length ? 'خروجی محاسبه‌شده' : 'فرصتی شناسایی نشد'}</span>
    </div>
    {filterControls}
    {items.length ? (
      <div className="hor-opportunity-list">{items.map(item => <OpportunityCard key={item.symbol} item={item} />)}</div>
    ) : noMatchesMessage ? (
      <div className="hor-filter-empty" role="status">{noMatchesMessage}</div>
    ) : (
      <div className="hor-empty">
        <div className="hor-empty__orbit" aria-hidden="true"><span className="hor-empty__orbit-ring" /><span className="hor-empty__orbit-core">{kind === 'early' ? '01' : '02'}</span><span className="hor-empty__orbit-dot" /></div>
        <div className="hor-empty__copy"><strong>{available ? 'در آخرین محاسبه فرصتی در این گروه یافت نشد' : 'در انتظار خروجی موتور رادار'}</strong><span>{available ? 'این وضعیت به معنی نبود سیگنال واجد شرایط است؛ هیچ نماد یا امتیاز نمایشی ساخته نمی‌شود.' : 'پس از تولید داده معتبر، نمادهای واقعی در این قسمت نمایش داده می‌شوند.'}</span></div>
      </div>
    )}
    <div className="hor-panel__footer"><span><b /> فقط خروجی قواعد محاسباتی</span><span>مرتب‌شده بر اساس امتیاز</span></div>
  </section>
);

const HiddenOpportunitiesRadar: React.FC = () => {
  const [snapshot, setSnapshot] = useState<RadarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [symbolFilterInput, setSymbolFilterInput] = useState('');
  const [industryFilterInput, setIndustryFilterInput] = useState('');
  const [appliedSymbolFilter, setAppliedSymbolFilter] = useState('');
  const [appliedIndustryFilter, setAppliedIndustryFilter] = useState('');

  const refresh = useCallback(async () => {
    try {
      const result = await getHiddenOpportunitiesRadar();
      setSnapshot(result.data);
      setStale(result.stale);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'دریافت خروجی رادار ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const run = () => {
      if (!active) return;
      invalidateHiddenOpportunitiesRadarCache();
      void refresh();
    };
    void refresh();
    const socket = getSocket();
    socket?.on('hidden-opportunities-radar:updated', run);
    socket?.on('market-snapshot:updated', run);
    const timer = window.setInterval(() => {
      if (active && !socket?.connected) run();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      socket?.off('hidden-opportunities-radar:updated', run);
      socket?.off('market-snapshot:updated', run);
    };
  }, [refresh]);

  const early = useMemo(() => snapshot?.opportunities.early ?? [], [snapshot]);
  const confirmed = useMemo(() => snapshot?.opportunities.confirmed ?? [], [snapshot]);
  const filteredEarly = useMemo(() => {
    const symbolQuery = normalizeFilterText(appliedSymbolFilter);
    const industryQuery = normalizeFilterText(appliedIndustryFilter);
    if (!symbolQuery && !industryQuery) return early;
    return early.filter(item => (!symbolQuery || normalizeFilterText(item.symbol).includes(symbolQuery)) && (!industryQuery || normalizeFilterText(item.sector || '').includes(industryQuery)));
  }, [early, appliedSymbolFilter, appliedIndustryFilter]);
  const earlyFilterActive = Boolean(appliedSymbolFilter || appliedIndustryFilter);
  const applyEarlyFilters = () => { setAppliedSymbolFilter(symbolFilterInput.trim()); setAppliedIndustryFilter(industryFilterInput.trim()); };
  const clearEarlyFilters = () => { setSymbolFilterInput(''); setIndustryFilterInput(''); setAppliedSymbolFilter(''); setAppliedIndustryFilter(''); };
  const updatedLabel = dateTime(snapshot?.calculatedAt);

  return (
    <div className="hidden-opportunities-radar" dir="rtl">
      <header className="hor-hero">
        <div className="hor-hero__content">
          <div className="hor-kicker"><span className="hor-kicker__pulse" /> رادار الگوریتمی بازار <span className="hor-kicker__line" /></div>
          <h1>رادار فرصت‌های <em>پنهان</em></h1>
          
          <div className="hor-hero__meta">
            <span className="hor-live"><i /> {snapshot ? (stale ? 'آخرین خروجی قدیمی است' : 'متصل به داده ذخیره‌شده رونیا') : 'در انتظار خروجی موتور رادار'}</span>
            <span className="hor-separator" /><span>آخرین محاسبه: {updatedLabel}</span>
          </div>
        </div>
        <div className="hor-radar-art" aria-hidden="true">
          <div className="hor-radar-art__halo" /><div className="hor-radar-art__grid" />
          <div className="hor-radar-art__circle hor-radar-art__circle--outer" /><div className="hor-radar-art__circle hor-radar-art__circle--middle" /><div className="hor-radar-art__circle hor-radar-art__circle--inner" />
          <div className="hor-radar-art__cross hor-radar-art__cross--v" /><div className="hor-radar-art__cross hor-radar-art__cross--h" /><div className="hor-radar-art__sweep" />
          <i className="hor-radar-art__blip hor-radar-art__blip--one" /><i className="hor-radar-art__blip hor-radar-art__blip--two" /><i className="hor-radar-art__blip hor-radar-art__blip--three" />
          <div className="hor-radar-art__center"><span>R</span></div>
        </div>
        <div className="hor-hero__bottom">
          <div className="hor-hero__principle"><span>01</span><div><b>کشف زودهنگام</b><small>امتیاز حداقل ۵۵ از ۱۰۰</small></div></div>
          <div className="hor-hero__principle"><span>02</span><div><b>تأیید نهایی</b><small>عبور از شروط شکست و حجم</small></div></div>
          <div className="hor-hero__principle"><span>03</span><div><b>شفافیت سیگنال</b><small>نمایش دلایل و شروط ابطال</small></div></div>
        </div>
      </header>

      <div className="hor-section-heading">
        <div><span className="hor-section-heading__overline">OPPORTUNITY STREAM</span><h2>جریان فرصت‌های بازار</h2><p>فرصت‌های اولیه و تأییدشده مستقل از یکدیگر نمایش داده می‌شوند.</p></div>
        <span className="hor-section-heading__badge"><i /> {loading ? 'در حال دریافت' : snapshot?.status === 'READY' ? 'محاسبه انجام شده' : 'داده ناکافی'}</span>
      </div>

      {error && !snapshot && <div className="hor-status hor-status--warning" role="status"><strong>خروجی رادار در دسترس نیست</strong><span>{error}</span></div>}
      {snapshot && (
        <>
          <div className="hor-coverage">
            <div><small>نمادهای بازار</small><b>{fa(snapshot.coverage.totalSymbols)}</b></div>
            <div><small>نمادهای دارای داده کافی</small><b>{fa(snapshot.coverage.analyzedSymbols)}</b></div>
            <div><small>فاقد تاریخچه کافی</small><b>{fa(snapshot.coverage.insufficientHistory)}</b></div>
            <div><small>فرصت‌های شناسایی‌شده</small><b>{fa(snapshot.counts.early + snapshot.counts.confirmed)}</b></div>
          </div>
          {snapshot.status === 'INSUFFICIENT_HISTORY' && <div className="hor-status hor-status--warning"><strong>پوشش تاریخچه برای تحلیل بازار کافی نیست</strong><span>رادار فقط نمادهایی را ارزیابی می‌کند که حداقل {fa(snapshot.rules.minAdjustedCandles)} کندل تعدیل‌شده و {fa(snapshot.rules.minVolumeCandles)} سابقه حجم معتبر داشته باشند.</span></div>}
          {stale && <div className="hor-status hor-status--warning"><strong>داده‌ها ممکن است به‌روز نباشند</strong><span>آخرین محاسبه: {updatedLabel}</span></div>}
        </>
      )}

      <div className="hor-groups">
        <OpportunityGroup kind="confirmed" title="فرصت‌های تأییدشده" subtitle="CONFIRMED SETUPS" description="این بخش نمادهایی را نشان می‌دهد که علاوه بر برخورداری از نشانه‌های اولیه بهبود شرایط معاملاتی، تأییدیه‌های قوی‌تری مانند بهبود روند قیمت، افزایش حجم معاملات و عبور از مقاومت‌های مهم را نیز دریافت کرده‌اند. این شرایط نشان می‌دهد احتمال شکل‌گیری یا ادامه حرکت صعودی در آن‌ها از فرصت‌های زودهنگام بیشتر است؛ با این حال، همچنان احتمال تغییر روند و افت قیمت وجود دارد." items={confirmed} available={Boolean(snapshot)} />
        <OpportunityGroup
          kind="early"
          title="فرصت‌های زودهنگام"
          subtitle="EARLY SIGNALS"
          description="این بخش نمادهایی را نشان می‌دهد که نشانه‌های اولیه‌ای از بهبود شرایط معاملاتی و احتمال شکل‌گیری حرکت صعودی در آن‌ها دیده شده است؛ اما هنوز همه شروط لازم برای تأیید فرصت را ندارند."
          items={filteredEarly}
          available={Boolean(snapshot)}
          noMatchesMessage={earlyFilterActive ? 'نمادی با فیلتر انتخابی در لیست یافت نشد.' : undefined}
          filterControls={(
            <div className="hor-early-filters" aria-label="فیلتر فرصت‌های زودهنگام">
              <label className="hor-early-filters__field"><span>نام نماد</span><input value={symbolFilterInput} onChange={event => setSymbolFilterInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') applyEarlyFilters(); }} placeholder="مثلاً خودرو" /></label>
              <label className="hor-early-filters__field"><span>نام صنعت</span><input value={industryFilterInput} onChange={event => setIndustryFilterInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') applyEarlyFilters(); }} placeholder="مثلاً خودرو و ساخت قطعات" /></label>
              <div className="hor-early-filters__actions"><button type="button" className="hor-early-filters__apply" onClick={applyEarlyFilters}>اعمال فیلتر</button><button type="button" className="hor-early-filters__clear" onClick={clearEarlyFilters}>حذف فیلتر</button></div>
            </div>
          )}
        />
      </div>

      <footer className="hor-note">
        <span className="hor-note__icon" aria-hidden="true">i</span>
        <p><strong>روش محاسبه:</strong> امتیاز از قواعد قطعی و وزن‌های مشخص ساخته می‌شود و احتمال موفقیت نیست. سطح‌های نمایش‌داده‌شده، معیارهای هشدار و ابطال الگوریتم‌اند و توصیه قطعی خرید یا فروش محسوب نمی‌شوند.</p>
      </footer>
    </div>
  );
};

export default HiddenOpportunitiesRadar;
