import React from 'react';
import './HiddenOpportunitiesRadar.css';

type OpportunityGroupProps = {
  kind: 'early' | 'confirmed';
  title: string;
  subtitle: string;
  description: string;
};

const OpportunityGroup: React.FC<OpportunityGroupProps> = ({ kind, title, subtitle, description }) => (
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
      <span className="hor-panel__count">—</span>
    </div>
    <div className="hor-panel__heading">
      <div>
        <h2 id={`hor-${kind}-title`}>{title}</h2>
        <p>{description}</p>
      </div>
      <span className="hor-panel__state"><i /> در انتظار داده معتبر</span>
    </div>
    <div className="hor-empty">
      <div className="hor-empty__orbit" aria-hidden="true">
        <span className="hor-empty__orbit-ring" />
        <span className="hor-empty__orbit-core">{kind === 'early' ? '01' : '02'}</span>
        <span className="hor-empty__orbit-dot" />
      </div>
      <div className="hor-empty__copy">
        <strong>هنوز فرصتی برای نمایش تأیید نشده است</strong>
        <span>پس از آماده‌شدن خروجی موتور رادار، نمادهای این گروه همراه با دلیل شناسایی و وضعیت بررسی در این قسمت نمایش داده می‌شوند.</span>
      </div>
    </div>
    <div className="hor-panel__footer">
      <span><b /> داده ساختگی نمایش داده نمی‌شود</span>
      <span>جزئیات هر فرصت در همین بخش قابل مشاهده خواهد بود</span>
    </div>
  </section>
);

const HiddenOpportunitiesRadar: React.FC = () => (
  <main className="hidden-opportunities-radar" dir="rtl">
    <header className="hor-hero">
      <div className="hor-hero__content">
        <div className="hor-kicker"><span className="hor-kicker__pulse" /> رادار هوشمند بازار <span className="hor-kicker__line" /></div>
        <h1>رادار فرصت‌های <em>پنهان</em></h1>
        <p className="hor-hero__lead">نشانه‌های کمتر دیده‌شده بازار را پیدا کن؛ از اولین جرقه‌های تغییر تا موقعیت‌هایی که اعتبار بیشتری گرفته‌اند.</p>
        <div className="hor-hero__meta">
          <span className="hor-live"><i /> پایش مبتنی بر داده‌های ذخیره‌شده رونیا</span>
          <span className="hor-separator" />
          <span>بدون درخواست تاریخچه مستقیم از منبع بیرونی</span>
        </div>
      </div>
      <div className="hor-radar-art" aria-hidden="true">
        <div className="hor-radar-art__halo" />
        <div className="hor-radar-art__grid" />
        <div className="hor-radar-art__circle hor-radar-art__circle--outer" />
        <div className="hor-radar-art__circle hor-radar-art__circle--middle" />
        <div className="hor-radar-art__circle hor-radar-art__circle--inner" />
        <div className="hor-radar-art__cross hor-radar-art__cross--v" />
        <div className="hor-radar-art__cross hor-radar-art__cross--h" />
        <div className="hor-radar-art__sweep" />
        <i className="hor-radar-art__blip hor-radar-art__blip--one" />
        <i className="hor-radar-art__blip hor-radar-art__blip--two" />
        <i className="hor-radar-art__blip hor-radar-art__blip--three" />
        <div className="hor-radar-art__center"><span>R</span></div>
      </div>
      <div className="hor-hero__bottom">
        <div className="hor-hero__principle"><span>01</span><div><b>کشف زودهنگام</b><small>شناسایی نشانه‌های اولیه</small></div></div>
        <div className="hor-hero__principle"><span>02</span><div><b>تأیید نهایی</b><small>تفکیک موقعیت‌های معتبرتر</small></div></div>
        <div className="hor-hero__principle"><span>03</span><div><b>شفافیت سیگنال</b><small>نمایش دلیل و وضعیت هر فرصت</small></div></div>
      </div>
    </header>

    <div className="hor-section-heading">
      <div><span className="hor-section-heading__overline">OPPORTUNITY STREAM</span><h2>جریان فرصت‌های بازار</h2><p>فرصت‌های اولیه و تأییدشده جداگانه بررسی و نمایش داده می‌شوند.</p></div>
      <span className="hor-section-heading__badge"><i /> ساختار رادار</span>
    </div>

    <div className="hor-groups">
      <OpportunityGroup kind="early" title="فرصت‌های زودهنگام" subtitle="EARLY SIGNALS" description="نشانه‌هایی که ممکن است آغاز یک حرکت تازه باشند؛ این موارد هنوز نیازمند بررسی و تأیید بیشترند." />
      <OpportunityGroup kind="confirmed" title="فرصت‌های تأییدشده" subtitle="CONFIRMED SETUPS" description="موقعیت‌هایی که پس از عبور از مراحل اعتبارسنجی رادار، شرایط لازم برای نمایش نهایی را دارند." />
    </div>

    <footer className="hor-note">
      <span className="hor-note__icon" aria-hidden="true">i</span>
      <p><strong>اصل شفافیت رونیا:</strong> تا زمانی که داده و خروجی واقعی موتور رادار در دسترس نباشد، هیچ نماد، امتیاز، احتمال یا سیگنال نمایشی ساخته نمی‌شود.</p>
    </footer>
  </main>
);

export default HiddenOpportunitiesRadar;
