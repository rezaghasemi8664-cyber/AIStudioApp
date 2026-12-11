import React, { useCallback, useEffect, useState } from 'react';
import {
  getMarketingAttributionReport, getMarketingAdSlots, saveMarketingAdSlot, deleteMarketingAdArchive,
  saveMarketingAdCampaign,
  type MarketingAttributionReport, type MarketingAdSlot, type MarketingAdArchive, type MarketingAttributionChannelReport,
} from '../services/marketingAttributionReportService';

const fmt = (value: number) => Number(value || 0).toLocaleString('fa-IR');
const dateFmt = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' });
};
const EMPTY_SLOT_NAMES = ['کانال بورس‌بازار', 'کانال ارزآنلاین', 'کانال رونیا', 'جایگاه تبلیغاتی ۴', 'جایگاه تبلیغاتی ۵'];

const sanitizeRichTextHtml = (html: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const allowed = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'BR', 'P', 'DIV', 'A']);
  const clean = (node: Node) => {
    Array.from(node.childNodes).forEach(child => {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const element = child as HTMLElement;
        const tag = element.tagName;
        const boldStyle = /font-weight\s*:\s*(bold|[6-9]00)/i.test(element.getAttribute('style') || '');
        clean(element);
        if (!allowed.has(tag)) {
          if (boldStyle) {
            const strong = doc.createElement('strong');
            while (element.firstChild) strong.appendChild(element.firstChild);
            element.replaceWith(strong);
          } else {
            element.replaceWith(...Array.from(element.childNodes));
          }
        } else {
          Array.from(element.attributes).forEach(attribute => element.removeAttribute(attribute.name));
          if (tag === 'A') element.removeAttribute('href');
        }
      } else if (child.nodeType === Node.COMMENT_NODE) child.remove();
    });
  };
  clean(doc.body);
  return doc.body.innerHTML;
};

const richTextToPlainText = (html: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blockTags = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE']);
  const render = (parent: ParentNode): string => {
    const segments: string[] = [];
    let inline = '';
    const flush = () => {
      const value = inline.replace(/[ \t]+\n/g, '\n').trim();
      if (value) segments.push(value);
      inline = '';
    };
    Array.from(parent.childNodes).forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) inline += child.textContent || '';
      else if (child.nodeType === Node.ELEMENT_NODE) {
        const element = child as HTMLElement;
        if (element.tagName === 'BR') inline += '\n';
        else if (blockTags.has(element.tagName)) {
          flush();
          const block = render(element);
          if (block) segments.push(block);
        } else inline += render(element);
      }
    });
    flush();
    return segments.join('\n\n');
  };
  return render(doc.body).replace(/\n{3,}/g, '\n\n').trim();
};

const buildTelegramMessageHtml = (sourceHtml: string, link: string) => {
  const doc = new DOMParser().parseFromString(sanitizeRichTextHtml(sourceHtml), 'text/html');
  const channelUrl = 'https://t.me/RoniyaAnalyzer';
  const channelLabel = '🔹 عضویت در کانال تلگرام رونیا:';
  const loginLabel = '🔗 ورود به نرم‌افزار رونیا:';
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let firstUrlRemoved = false;
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
  for (const node of textNodes) {
    if (firstUrlRemoved) break;
    const match = node.textContent?.match(/(?:https?:\/\/|www\.)[^\s<>"']+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"']*)?/i);
    if (match && typeof match.index === 'number') {
      const raw = match[0];
      const trailing = raw.match(/[),.!?،؛]+$/)?.[0] || '';
      node.textContent = (node.textContent || '').slice(0, match.index) + trailing + (node.textContent || '').slice(match.index + raw.length);
      firstUrlRemoved = true;
    }
  }
  doc.body.querySelectorAll('p,div').forEach(node => {
    const text = node.textContent || '';
    if (text.includes(loginLabel) || text.includes(channelLabel) || text.includes(channelUrl)) node.remove();
  });
  const remainingTextNodes = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const channelUrlNodes: Text[] = [];
  while (remainingTextNodes.nextNode()) {
    const node = remainingTextNodes.currentNode as Text;
    if ((node.textContent || '').includes(channelUrl)) channelUrlNodes.push(node);
  }
  channelUrlNodes.forEach(node => node.remove());
  const body = doc.body.innerHTML.trim();
  const channelBlock = '<p>' + channelLabel + '<br>' + channelUrl + '</p>';
  const loginBlock = '<p>' + loginLabel + '<br>' + link + '</p>';
  return sanitizeRichTextHtml(body + loginBlock + channelBlock);
};


/**
 * Telegram's composers handle explicit line breaks more consistently than
 * CSS margins on block elements when importing external clipboard HTML.
 * Keep inline emphasis, but encode paragraph boundaries as two <br> tags.
 */
const buildTelegramClipboardFragment = (html: string) => {
  const doc = new DOMParser().parseFromString(sanitizeRichTextHtml(html), 'text/html');
  const blockTags = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE']);
  const escapeHtml = (value: string) => value
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const renderInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent || '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const element = node as HTMLElement;
    const tag = element.tagName.toLowerCase();
    if (tag === 'br') return '<br>';
    if (blockTags.has(element.tagName)) return renderBlock(element);
    const children = Array.from(element.childNodes).map(renderInline).join('');
    return ['b', 'strong', 'i', 'em', 'u'].includes(tag) ? '<' + tag + '>' + children + '</' + tag + '>' : children;
  };

  const renderBlock = (parent: ParentNode): string => {
    const segments: string[] = [];
    let inline = '';
    const flush = () => {
      const value = inline.trim();
      if (value) segments.push(value);
      inline = '';
    };
    Array.from(parent.childNodes).forEach(child => {
      if (child.nodeType === Node.ELEMENT_NODE && blockTags.has((child as HTMLElement).tagName)) {
        flush();
        const nested = renderBlock(child as HTMLElement);
        if (nested) segments.push(nested);
      } else {
        inline += renderInline(child);
      }
    });
    flush();
    return segments.join('<br><br>');
  };

  return renderBlock(doc.body);
};

const MetricGrid: React.FC<{ data?: MarketingAttributionChannelReport | null }> = ({ data }) => <div className="mt-4 grid grid-cols-2 gap-3">
  {[
    ['بازدید صفحه معرفی', data?.landingPageViewCount],
    ['کلیک روی ورود / ثبت‌نام', data?.ctaClickCount],
    ['ورود به صفحه ورود', data?.loginPageViewCount],
    ['کلیک ثبت‌نام در صفحه ورود', data?.signupClickCount],
    ['ثبت‌نام موفق منتسب', data?.registrationCount],
    ['خرید اشتراک موفق', data?.paidPurchaseCount],
    ['درآمد منتسب (ریال)', data?.revenueAmount],
    ['کاربران واردشده', data?.visitCount],
    ['نرخ کلیک ورود از صفحه معرفی', data?.landingPageViewCount ? ((data.ctaClickCount || 0) / data.landingPageViewCount) * 100 : 0],
    ['نرخ تبدیل صفحه ورود به ثبت‌نام', data?.loginPageViewCount ? ((data.registrationCount || 0) / data.loginPageViewCount) * 100 : 0],
  ].map(([label, value], index) => <div key={String(label)} className={index === 9 ? 'col-span-2 rounded-xl bg-gray-50 dark:bg-gray-800/60 p-4' : 'rounded-xl bg-gray-50 dark:bg-gray-800/60 p-4'}>
    <div className="text-sm text-gray-500">{label}</div><div className="mt-1 text-xl font-extrabold">{fmt(Number(value || 0))}{index >= 8 ? '٪' : ''}</div>
  </div>)}
</div>;

const ActivityTables: React.FC<{ data?: MarketingAttributionChannelReport | null }> = ({ data }) => <div className="space-y-4">
  <div><h4 className="font-semibold">آخرین ثبت‌نام‌های منتسب</h4><div className="mt-2 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-right"><th className="p-2">شناسه کاربر</th><th className="p-2">زمان ثبت‌نام</th></tr></thead><tbody>{data?.recentRegistrations?.length ? data.recentRegistrations.slice().reverse().slice(0, 10).map((item, i) => <tr key={String(item.userId) + item.registeredAt + i} className="border-b"><td className="p-2">{String(item.userId)}</td><td className="p-2 whitespace-nowrap">{dateFmt(item.registeredAt)}</td></tr>) : <tr><td colSpan={2} className="p-3 text-center text-gray-500">هنوز ثبت‌نامی ثبت نشده است.</td></tr>}</tbody></table></div></div>
  <div><h4 className="font-semibold">آخرین خریدهای منتسب</h4><div className="mt-2 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-right"><th className="p-2">شناسه کاربر</th><th className="p-2">مبلغ (ریال)</th><th className="p-2">تاریخ پرداخت</th><th className="p-2">کد پیگیری</th></tr></thead><tbody>{data?.recentPurchases?.length ? data.recentPurchases.slice().reverse().slice(0, 10).map((item, i) => <tr key={item.paymentId + i} className="border-b"><td className="p-2">{String(item.userId)}</td><td className="p-2 whitespace-nowrap">{fmt(item.amount)}</td><td className="p-2 whitespace-nowrap">{dateFmt(item.paidAt)}</td><td className="p-2">{item.refId || '—'}</td></tr>) : <tr><td colSpan={4} className="p-3 text-center text-gray-500">هنوز خریدی ثبت نشده است.</td></tr>}</tbody></table></div></div>
  <div><h4 className="font-semibold">آخرین کلیک‌های ثبت‌نام در صفحه ورود</h4><div className="mt-2 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-right"><th className="p-2">زمان کلیک</th><th className="p-2">شناسه کانال</th></tr></thead><tbody>{data?.recentSignupClicks?.length ? data.recentSignupClicks.slice().reverse().slice(0, 10).map((item, i) => <tr key={item.id + i} className="border-b"><td className="p-2 whitespace-nowrap">{dateFmt(item.occurredAt)}</td><td className="p-2">{item.content}</td></tr>) : <tr><td colSpan={2} className="p-3 text-center text-gray-500">هنوز کلیکی ثبت نشده است.</td></tr>}</tbody></table></div></div>
</div>;

const AdminMarketingAttributionPanel: React.FC = () => {
  const [report, setReport] = useState<MarketingAttributionReport | null>(null);
  const [slots, setSlots] = useState<MarketingAdSlot[]>([]);
  const [archives, setArchives] = useState<MarketingAdArchive[]>([]);
  const [loading, setLoading] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [savingSlot, setSavingSlot] = useState<string | null>(null);
  const [deletingArchive, setDeletingArchive] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { name: string; link: string }>>({});
  const [campaignName, setCampaignName] = useState('');
  const [campaignSource, setCampaignSource] = useState('telegram');
  const [campaignMessage, setCampaignMessage] = useState('');
  const [generatedMessageHtml, setGeneratedMessageHtml] = useState('');
  const [generatedLink, setGeneratedLink] = useState('');
  const [generatedMessage, setGeneratedMessage] = useState('');
  const [campaignSaving, setCampaignSaving] = useState(false);
  const loadReport = useCallback(async () => {
    setLoading(true); setError(null);
    try { setReport(await getMarketingAttributionReport()); }
    catch (e) { setError(e instanceof Error ? e.message : 'دریافت گزارش تبلیغات ناموفق بود.'); }
    finally { setLoading(false); }
  }, []);
  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const result = await getMarketingAdSlots();
      setSlots(result.slots); setArchives(result.archives);
      setDrafts(Object.fromEntries(result.slots.map(slot => [slot.slotId, { name: slot.name, link: slot.link }])));
    } catch (e) { setError(e instanceof Error ? e.message : 'دریافت تنظیمات تبلیغات ناموفق بود.'); }
    finally { setSettingsLoading(false); }
  }, []);
  useEffect(() => { void loadReport(); void loadSettings(); }, [loadReport, loadSettings]);

  const createTrackingLink = async () => {
    if (!campaignName.trim() || !campaignSource.trim() || !campaignMessage.trim()) { setError('نام کمپین، منبع تبلیغ و متن پیام را وارد کنید.'); return; }
    setCampaignSaving(true); setError(null); setNotice(null); setGeneratedLink(''); setGeneratedMessage(''); setGeneratedMessageHtml('');
    try {
      const created = await saveMarketingAdCampaign({ name: campaignName.trim(), message: campaignMessage.trim() });
      const url = new URL('/login', window.location.origin);
      url.searchParams.set('utm_source', campaignSource.trim());
      url.searchParams.set('utm_medium', 'paid');
      url.searchParams.set('utm_campaign', 'roniya_ads');
      url.searchParams.set('utm_content', created.id);
      const link = url.toString();
      const finalMessageHtml = buildTelegramMessageHtml(campaignMessage, link);
      const finalMessage = richTextToPlainText(finalMessageHtml);
      await saveMarketingAdCampaign({ id: created.id, name: campaignName.trim(), message: finalMessageHtml });
      setGeneratedLink(link); setGeneratedMessage(finalMessage); setGeneratedMessageHtml(finalMessageHtml);
      setNotice('لینک رهگیری اختصاصی ساخته شد. آن را در جایگاه موردنظر ثبت کنید.');
    } catch (e) { setError(e instanceof Error ? e.message : 'ساخت لینک رهگیری ناموفق بود.'); }
    finally { setCampaignSaving(false); }
  };
  const copyRichText = async (html: string, plainText: string, target: 'word' | 'telegram' = 'word') => {
    const parsed = new DOMParser().parseFromString(sanitizeRichTextHtml(html), 'text/html');
    if (target === 'word') {
      parsed.body.querySelectorAll('p, div, li, blockquote').forEach(node => {
        const element = node as HTMLElement;
        element.style.display = 'block';
        element.style.margin = '0 0 12pt 0';
        element.style.padding = '0';
      });
    }
    const clipboardFragment = target === 'telegram'
      ? buildTelegramClipboardFragment(parsed.body.innerHTML)
      : parsed.body.innerHTML;
    const clipboardHtml = '<!doctype html><html><head><meta charset="utf-8"></head><body><!--StartFragment-->' +
      clipboardFragment + '<!--EndFragment--></body></html>';
    const blockTags = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE']);
    const render = (parent: ParentNode): string => {
      const segments: string[] = [];
      let inline = '';
      const flush = () => {
        const value = inline.replace(/[ \t]+\n/g, '\n').trim();
        if (value) segments.push(value);
        inline = '';
      };
      Array.from(parent.childNodes).forEach(child => {
        if (child.nodeType === Node.TEXT_NODE) inline += child.textContent || '';
        else if (child.nodeType === Node.ELEMENT_NODE) {
          const element = child as HTMLElement;
          if (element.tagName === 'BR') inline += '\n';
          else if (blockTags.has(element.tagName)) {
            flush();
            const block = render(element);
            if (block) segments.push(block);
          } else inline += render(element);
        }
      });
      flush();
      return segments.join('\n\n');
    };
    const normalizedPlainText = (target === 'telegram' ? plainText : (render(parsed.body) || plainText))
      .replace(/\n{3,}/g, '\n\n').trim().replace(/\n/g, '\r\n');

    // Explicitly write both formats; execCommand success alone is not proof of rich copy.
    const holder = document.createElement('div');
    holder.contentEditable = 'true';
    holder.tabIndex = -1;
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;min-height:1px;opacity:0.01;white-space:normal;';
    holder.innerHTML = clipboardFragment;
    document.body.appendChild(holder);
    const selection = window.getSelection();
    const previousRanges: Range[] = [];
    if (selection) for (let i = 0; i < selection.rangeCount; i += 1) previousRanges.push(selection.getRangeAt(i).cloneRange());
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let wroteClipboardFormats = false;
    const handleCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.clipboardData.setData('text/html', clipboardHtml);
      event.clipboardData.setData('text/plain', normalizedPlainText);
      event.preventDefault();
      wroteClipboardFormats = true;
    };
    try {
      document.addEventListener('copy', handleCopy, true);
      holder.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(holder);
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.execCommand('copy');
    } catch {
      wroteClipboardFormats = false;
    } finally {
      document.removeEventListener('copy', handleCopy, true);
      selection?.removeAllRanges();
      previousRanges.forEach(range => selection?.addRange(range));
      holder.remove();
      previouslyFocused?.focus({ preventScroll: true });
    }
    if (wroteClipboardFormats) {
      setError(null);
      setNotice(target === 'telegram'
        ? 'نسخه سازگار با تلگرام، همراه با بولد و شکست صریح پاراگراف‌ها کپی شد.'
        : 'متن همراه با قالب‌بندی بولد و فاصله پاراگراف‌ها کپی شد.');
      return;
    }
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined' && window.isSecureContext) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([clipboardHtml], { type: 'text/html' }),
          'text/plain': new Blob([normalizedPlainText], { type: 'text/plain' }),
        })]);
        setError(null);
        setNotice('متن همراه با قالب‌بندی و فاصله پاراگراف‌ها کپی شد.');
        return;
      }
    } catch {
      // Fall through to an honest plain-text fallback.
    }
    await copyText(normalizedPlainText, 'متن ساده با فاصله پاراگراف‌ها');
    setNotice('مرورگر کپی قالب‌بندی‌شده را نپذیرفت؛ فقط متن ساده کپی شد.');
  };
  const copyText = async (value: string, label: string) => {
    try {
      if (navigator.clipboard?.writeText && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        setError(null);
        setNotice(label + ' کپی شد.');
        return;
      }
    } catch {
      // Fall through to the legacy copy path for older browsers.
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '0';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (!copied) throw new Error('copy-command-failed');
      setError(null);
      setNotice(label + ' کپی شد.');
    } catch {
      setError('کپی خودکار در این مرورگر پشتیبانی نشد؛ متن را از کادر انتخاب و کپی کنید.');
    }
  };
  const updateDraft = (slotId: string, field: 'name' | 'link', value: string) =>
    setDrafts(previous => ({ ...previous, [slotId]: { ...(previous[slotId] || { name: '', link: '' }), [field]: value } }));
  const saveSlot = async (slot: MarketingAdSlot) => {
    const draft = drafts[slot.slotId];
    if (Boolean(draft?.name.trim()) !== Boolean(draft?.link.trim())) { setError('برای فعال‌بودن جایگاه، نام و لینک را هر دو وارد کنید؛ برای غیرفعال‌کردن، هر دو را پاک کنید.'); return; }
    setSavingSlot(slot.slotId); setError(null); setNotice(null);
    try {
      await saveMarketingAdSlot({ slotId: slot.slotId, name: draft.name, link: draft.link, message: slot.message || '' });
      await Promise.all([loadReport(), loadSettings()]);
      setNotice(draft.name.trim() && draft.link.trim() ? 'تنظیمات ذخیره شد. آمار قبلی با مشخصات قبلی در آرشیو نگهداری شده است.' : 'جایگاه غیرفعال شد؛ نام و لینک از تنظیمات و آمار فعال حذف و آمار قبلی بایگانی شد.');
    } catch (e) { setError(e instanceof Error ? e.message : 'ذخیره جایگاه تبلیغاتی ناموفق بود.'); }
    finally { setSavingSlot(null); }
  };
  const removeArchive = async (archive: MarketingAdArchive) => {
    if (!window.confirm('فقط آمار آرشیوشده این جایگاه حذف شود؟ اطلاعات کاربران و پرداخت‌های اصلی حذف نمی‌شوند.')) return;
    setDeletingArchive(archive.id); setError(null);
    try { await deleteMarketingAdArchive(archive.id); setArchives(previous => previous.filter(item => item.id !== archive.id)); setNotice('آمار آرشیوشده حذف شد.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'حذف آرشیو ناموفق بود.'); }
    finally { setDeletingArchive(null); }
  };

  return <div className="space-y-5">
    <section className="rounded-2xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">آمار تبلیغات</h2><p className="mt-1 text-sm text-gray-500">آمار پنج جایگاه تبلیغاتی به‌صورت مستقل ثبت می‌شود. لینک هر جایگاه باید لینک رهگیری رونیا و دارای پارامترهای UTM معتبر باشد.</p></div><button onClick={() => { void loadReport(); void loadSettings(); }} disabled={loading || settingsLoading} className="rounded-xl border px-4 py-2 text-sm disabled:opacity-50">بروزرسانی آمار</button></div>
      {report && <p className="mt-3 text-xs text-gray-500">آخرین دریافت: {dateFmt(report.generatedAt)}</p>}
    </section>
    {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
    {notice && <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">{notice}</div>}
    <section className="rounded-2xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-5 space-y-4">
      <div><h3 className="text-lg font-bold">تنظیم پیام تبلیغات و ساخت لینک رهگیری</h3><p className="mt-1 text-sm text-gray-500">منبع تبلیغ را مشخص کنید؛ رونیا یک شناسه یکتای مستقل می‌سازد و لینک آماده انتشار را در متن پیام قرار می‌دهد. پس از ساخت، لینک را کپی کنید و در یکی از پنج جایگاه پایین ثبت کنید.</p></div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="block text-sm font-medium">نام کمپین / کانال / سایت<input value={campaignName} onChange={e => setCampaignName(e.target.value)} maxLength={120} placeholder="مثلاً تبلیغ در سایت نمونه" className="mt-2 w-full rounded-xl border border-[var(--card-border-color)] bg-transparent p-3" /></label>
        <label className="block text-sm font-medium">منبع تبلیغ (utm_source)<input value={campaignSource} onChange={e => setCampaignSource(e.target.value)} maxLength={100} placeholder="مثلاً کانال بورس یا سایت خبری" dir="rtl" className="mt-2 w-full rounded-xl border border-[var(--card-border-color)] bg-transparent p-3 text-right" /></label>
      </div>
      <div className="block text-sm font-medium">متن پیام تبلیغات
        <div className="mt-2 flex items-center gap-2 rounded-t-xl border border-[var(--card-border-color)] border-b-0 p-2">
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => document.execCommand('bold')} className="rounded-lg border px-3 py-1 font-bold" aria-label="بولد">B</button>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => document.execCommand('italic')} className="rounded-lg border px-3 py-1 italic" aria-label="ایتالیک">I</button>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => document.execCommand('underline')} className="rounded-lg border px-3 py-1 underline" aria-label="زیرخط">U</button>
          <span className="text-xs text-gray-500">قالب‌بندی متن هنگام ورود یا چسباندن حفظ می‌شود.</span>
        </div>
        <div contentEditable suppressContentEditableWarning onInput={e => setCampaignMessage(sanitizeRichTextHtml(e.currentTarget.innerHTML))} onPaste={e => {
          e.preventDefault();
          const html = e.clipboardData.getData('text/html');
          const plain = e.clipboardData.getData('text/plain');
          document.execCommand('insertHTML', false, html ? sanitizeRichTextHtml(html) : plain.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'));
          setCampaignMessage(sanitizeRichTextHtml((e.currentTarget as HTMLDivElement).innerHTML));
        }} dir="auto" className="min-h-[150px] w-full rounded-b-xl border border-[var(--card-border-color)] bg-transparent p-3 leading-8 focus:outline-none focus:ring-2 focus:ring-cyan-500" />
      </div>
      <div className="flex justify-end"><button type="button" onClick={() => void createTrackingLink()} disabled={campaignSaving} className="rounded-xl bg-cyan-600 px-5 py-2.5 font-semibold text-white disabled:opacity-50">{campaignSaving ? 'در حال ساخت لینک…' : 'ساخت لینک اختصاصی و ذخیره پیام'}</button></div>
      {generatedLink && <div className="space-y-4 rounded-xl border border-cyan-200 bg-cyan-50/60 p-4 dark:bg-cyan-950/20">
        <div className="space-y-2"><label className="block text-sm font-semibold">لینک رهگیری اختصاصی<textarea readOnly value={generatedLink} rows={2} dir="ltr" className="mt-2 w-full rounded-lg border border-cyan-200 bg-white p-3 text-left text-sm text-gray-800" /></label><button type="button" onClick={() => void copyText(generatedLink, 'لینک رهگیری')} className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white">کپی لینک</button></div>
        <div className="rounded-xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-bold">۱. متن نهایی استاندارد تلگرام</h4><div className="flex flex-wrap gap-2"><button type="button" onClick={() => void copyRichText(generatedMessageHtml, generatedMessage)} className="rounded-lg border border-cyan-700 px-4 py-2 text-sm font-semibold text-cyan-700 dark:text-cyan-300">کپی غنی برای Word</button><button type="button" onClick={() => void copyRichText(generatedMessageHtml, generatedMessage, 'telegram')} className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white">کپی مخصوص تلگرام</button></div></div>
          <div dir="auto" className="w-full rounded-lg border border-[var(--card-border-color)] bg-transparent p-3 text-sm leading-8 whitespace-pre-wrap" dangerouslySetInnerHTML={{ __html: generatedMessageHtml }} />
          <p className="text-xs text-gray-500">برای Word از دکمه کپی غنی استفاده کنید. برای Telegram Web K و Telegram Desktop از کپی مخصوص تلگرام استفاده کنید؛ این خروجی بولد را با تگ‌های درون‌خطی و فاصله پاراگراف‌ها را با شکست صریح خط منتقل می‌کند، نه با CSS margin.</p>
        </div>
        <div className="rounded-xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-4 space-y-3">
          <h4 className="font-bold">۲. پیش‌نمایش پیام تلگرام</h4>
          <div dir="auto" className="rounded-2xl bg-[#e8f4e8] p-4 text-[15px] leading-8 text-gray-900 shadow-sm dark:bg-slate-800 dark:text-gray-100 whitespace-pre-wrap break-words"><span dangerouslySetInnerHTML={{ __html: generatedMessageHtml }} /></div>
          <p className="text-xs text-gray-500">این پیش‌نمایش تقریبی است؛ ظاهر نهایی ممکن است با توجه به نسخه و تنظیمات تلگرام کمی متفاوت باشد.</p>
        </div>
        <p className="text-xs text-gray-600 dark:text-gray-300">برای ثبت آمار مستقل، همین لینک را در فیلد لینک جایگاه موردنظر در بخش تنظیم پنج جایگاه تبلیغاتی وارد و ذخیره کنید.</p>
      </div>}
    </section>
    <section className="space-y-4">
      <h3 className="text-lg font-bold">آمار جایگاه‌های فعال</h3>
      {loading || settingsLoading ? <div className="py-8 text-center text-gray-500">در حال دریافت آمار و تنظیمات…</div> : <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {slots.filter(slot => slot.name.trim() && slot.link.trim()).map((slot, index) => {
          const data = report?.channels[slot.content];
          return <article key={slot.slotId} className="rounded-2xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-5">
            <div className="flex items-center justify-between gap-2"><h4 className="font-bold">{slot.name || EMPTY_SLOT_NAMES[index]}</h4><span className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-600 dark:bg-gray-800">جایگاه {fmt(Number(slot.slotId.replace('slot', '')))}</span></div>
            <MetricGrid data={data} /><div className="mt-5"><ActivityTables data={data} /></div>
          </article>;
        })}
      </div>}
    </section>
    <section className="rounded-2xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-5 space-y-4">
      <div><h3 className="text-lg font-bold">تنظیم پنج جایگاه تبلیغاتی</h3><p className="mt-1 text-sm text-gray-500">نام کانال یا سایت و همان لینک اختصاصی دارای UTM که در متن تبلیغ منتشر می‌شود را وارد کنید. با تغییر لینک، آمار دوره قبلی بایگانی و آمار لینک جدید از صفر محاسبه می‌شود.</p></div>
      {settingsLoading ? <div className="py-4 text-sm text-gray-500">در حال دریافت تنظیمات…</div> : <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {slots.map((slot, index) => {
          const draft = drafts[slot.slotId] || { name: slot.name, link: slot.link || '' };
          return <div key={slot.slotId} className="rounded-xl border border-[var(--card-border-color)] p-4 space-y-3">
            <h4 className="font-semibold">جایگاه تبلیغاتی {fmt(index + 1)}</h4>
            <label className="block text-sm font-medium">نام کانال یا سایت<input value={draft.name} onChange={e => updateDraft(slot.slotId, 'name', e.target.value)} maxLength={120} placeholder="نام کانال یا سایت" className="mt-2 w-full rounded-xl border border-[var(--card-border-color)] bg-transparent p-3" /></label>
            <label className="block text-sm font-medium">لینک اختصاصی موجود در پیام تبلیغ<textarea value={draft.link} onChange={e => updateDraft(slot.slotId, 'link', e.target.value)} rows={3} maxLength={2048} placeholder="https://www.roniya-analyzer.ir/login?utm_source=نام-سایت-یا-پلتفرم&utm_medium=paid&utm_campaign=roniya_ads&utm_content=..." dir="ltr" className="mt-2 w-full rounded-xl border border-[var(--card-border-color)] bg-transparent p-3 text-left text-sm" /></label>
            <button type="button" onClick={() => void saveSlot(slot)} disabled={savingSlot === slot.slotId} className="rounded-xl bg-cyan-600 px-5 py-2.5 font-semibold text-white disabled:opacity-50">{savingSlot === slot.slotId ? 'در حال ذخیره…' : 'ذخیره جایگاه'}</button>
          </div>;
        })}
      </div>}
    </section>
    <section className="rounded-2xl border border-[var(--card-border-color)] bg-[var(--card-bg)] p-5 space-y-4">
      <div><h3 className="text-lg font-bold">آمار تبلیغات قبلی</h3><p className="mt-1 text-sm text-gray-500">با تغییر لینک هر جایگاه، گزارش دوره قبلی با نام و لینک قبلی در این بخش نگهداری می‌شود.</p></div>
      {archives.length ? <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">{archives.map(archive => <article key={archive.id} className="rounded-xl border border-[var(--card-border-color)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="font-bold">{archive.slotName}</h4><p className="mt-1 text-xs text-gray-500">جایگاه {archive.slotId.replace('slot', '')} · بایگانی: {dateFmt(archive.archivedAt)}</p><p className="mt-2 break-all text-xs text-gray-500" dir="ltr">{archive.link || archive.content}</p></div><button type="button" onClick={() => void removeArchive(archive)} disabled={deletingArchive === archive.id} className="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-600 disabled:opacity-50">{deletingArchive === archive.id ? 'در حال حذف…' : 'حذف آمار'}</button></div>
        <MetricGrid data={archive.report} /><div className="mt-4"><ActivityTables data={archive.report} /></div>
      </article>)}</div> : <p className="rounded-xl bg-gray-50 p-5 text-center text-sm text-gray-500 dark:bg-gray-800/50">هنوز آمار تبلیغاتی بایگانی نشده است.</p>}
    </section>
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">حذف یک آرشیو فقط همان نسخه آماری بایگانی‌شده را حذف می‌کند و به اطلاعات اصلی کاربران، ثبت‌نام‌ها و پرداخت‌ها دست نمی‌زند. لینک‌های قدیمی منتشرشده همچنان از نظر رهگیری معتبر باقی می‌مانند.</div>
  </div>;
};
export default AdminMarketingAttributionPanel;
