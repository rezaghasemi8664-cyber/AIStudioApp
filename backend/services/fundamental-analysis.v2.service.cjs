'use strict';

var documentService = require('./codal-document.service.cjs');
var fundamentalScoreService = require('./fundamental-score.service.cjs');
var { isFinancialStatementTitle } = require('./codal-financial-statement.utils.cjs');

const IMPORTANT_CATEGORIES = [
  { key: 'financial_statements', weight: 30, patterns: ['صورت مالی', 'صورت‌های مالی', 'صورت هاي مالي', 'صورتهای مالی', 'اطلاعات و صورت مالی', 'اطلاعات و صورت‌های مالی', 'اطلاعات و صورتهاي مالی', 'صورت وضعیت مالی', 'ترازنامه', 'گزارش مالی'] },
  { key: 'profit_loss', weight: 25, patterns: ['سود و زیان', 'سود و زيان', 'صورت سود و زیان', 'صورت سود و زيان', 'درآمد و هزینه', 'صورت جریان وجوه نقد', 'یادداشت‌های توضیحی', 'یادداشتهای توضیحی'] },
  { key: 'monthly_activity', weight: 15, patterns: ['گزارش فعالیت ماهانه', 'فعالیت ماهانه'] },
  { key: 'earnings_forecast', weight: 20, patterns: ['پیش بینی درآمد', 'پیش‌بینی درآمد', 'پیش بینی سود', 'پیش‌بینی سود', 'گزارش تفسیری مدیریت', 'گزارش فعالیت هیئت مدیره'] },
  { key: 'capital_dividend', weight: 10, patterns: ['افزایش سرمایه', 'تقسیم سود', 'مجمع عمومی'] },
];

function normalizeText(value) {
  return String(value || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\u200c\u200f\u200e]/g, ' ')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function getIssuerName(announcement) {
  const raw = announcement?.raw && typeof announcement.raw === 'object' ? announcement.raw : {};
  return normalizeText(
    announcement?.l30 || announcement?.companyName || announcement?.company ||
    raw.l30 || raw.L30 || raw.companyName || raw.CompanyName || raw.company || raw.name || ''
  );
}

function normalizeLegalEntity(value) {
  return normalizeText(value)
    .replace(/^(?:(?:\u0634\u0631\u06a9\u062a|\u0645\u0648\u0633\u0633\u0647|\u0645\u0624\u0633\u0633\u0647)\s*)+/, '')
    .replace(/\s*(?:\u0633\u0647\u0627\u0645\u06cc \u0639\u0627\u0645|\u0633\u0647\u0627\u0645\u06cc \u062e\u0627\u0635|\u0633\u0647\u0627\u0645\u06cc|\u062f\u0631 \u062d\u0627\u0644 \u062a\u0635\u0641\u06cc\u0647)\s*$/g, '')
    .replace(/[\s\u200c\u200f\u200e\-_.،,()]/g, '');
}

function isIssuerScopeValid(announcement) {
  const issuer = getIssuerName(announcement);
  if (!issuer) return true;
  const title = normalizeText(announcement?.title || announcement?.Title || '');

  // The issuer field (L30) can name the parent while the disclosure title
  // actually belongs to a subsidiary. Substring matching is unsafe here:
  // a parent name contained in a subsidiary name is not the same legal entity.
  // Require an exact normalized legal-entity match.
  const parentheticalEntities = [...title.matchAll(/\(([^)]{3,180})\)/g)]
    .map(match => normalizeText(match[1]))
    .filter(value => /\u0634\u0631\u06a9\u062a|\u0645\u0648\u0633\u0633\u0647|\u0645\u0624\u0633\u0633\u0647|\u067e\u062a\u0631\u0648\u0634\u06cc\u0645\u06cc|\u067e\u0627\u0644\u0627\u06cc\u0634\u06af\u0627\u0647|\u0628\u0627\u0646\u06a9|\u0628\u06cc\u0645\u0647|\u0645\u0639\u062f\u0646\u06cc|\u0635\u0646\u0639\u062a\u06cc|\u062a\u0648\u0633\u0639\u0647|\u0633\u0631\u0645\u0627\u06cc\u0647 \u06af\u0630\u0627\u0631\u06cc|\u06af\u0631\u0648\u0647/.test(value));
  const normalizedIssuer = normalizeLegalEntity(issuer);
  return !parentheticalEntities.some(entity => {
    const normalizedEntity = normalizeLegalEntity(entity);
    return normalizedEntity && normalizedEntity !== normalizedIssuer;
  });
}

function isScoringFinancialStatement(announcement) {
  const title = announcement?.title || announcement?.Title || '';
  return isIssuerScopeValid(announcement) && isFinancialStatementTitle(title);
}

function chronologyKey(announcement) {
  const value = normalizeText(
    announcement?.datePublish ||
    announcement?.date_publish ||
    announcement?.dateSend ||
    announcement?.date_send ||
    announcement?.dateTitle ||
    announcement?.date_title ||
    ''
  );
  const digits = value
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const compact = digits.replace(/[^0-9]/g, '');
  if (compact.length >= 8) {
    const n = Number(compact.slice(0, 14));
    if (Number.isFinite(n)) return n;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function classifyAnnouncement(announcement) {
  const title = normalizeText(announcement && announcement.title);
  const category = normalizeText(announcement && (announcement.category ?? announcement.categoryId ?? announcement.category_id));
  const categoryName = normalizeText(announcement && (announcement.categoryName ?? announcement.category_name));
  const searchable = [title, categoryName].filter(Boolean).join(' | ');
  const matched = IMPORTANT_CATEGORIES.filter((item) => item.patterns.some((pattern) => searchable.includes(normalizeText(pattern))));

  // CODAL v2 no longer exposes the legacy category=1 filter. Classify
  // financial disclosures from their normalized title/category name instead.

  return {
    title,
    category,
    categoryName,
    categories: matched.filter(Boolean).map((item) => item.key),
    importance: matched.filter(Boolean).reduce((sum, item) => sum + item.weight, 0),
    financial: matched.some((item) => ['financial_statements', 'profit_loss', 'monthly_activity', 'earnings_forecast'].includes(item.key)),
  };
}

function extractFilingPeriod(announcement) {
  const title = normalizeText(announcement?.title || announcement?.Title || '');
  const durationMatch = title.match(/(\d{1,2})\s*ماهه/);
  const wordDurations = [
    { pattern: /دوازده\s*ماهه|یک\s*ساله|سالانه/, months: 12 },
    { pattern: /نه\s*ماهه/, months: 9 },
    { pattern: /شش\s*ماهه/, months: 6 },
    { pattern: /سه\s*ماهه/, months: 3 },
  ];
  let periodMonths = durationMatch ? Number(durationMatch[1]) : null;
  if (!periodMonths) {
    const matched = wordDurations.find(item => item.pattern.test(title));
    periodMonths = matched ? matched.months : null;
  }
  const endMatch = title.match(/(?:منتهی\s*به|پایان\s*دوره)\s*(\d{4}[/-]\d{1,2}[/-]\d{1,2})/);
  return {
    periodMonths: periodMonths && periodMonths >= 1 && periodMonths <= 12 ? periodMonths : null,
    periodDays: periodMonths && periodMonths >= 1 && periodMonths <= 12
      ? Math.round(periodMonths * 365 / 12)
      : null,
    periodEnd: endMatch ? endMatch[1] : null,
  };
}

function inferFilingScope(announcement) {
  const title = normalizeText(announcement?.title || announcement?.Title || '');
  const consolidated = /تلفیقی|consolidated|\\bgroup\\b|مجموعه/.test(title);
  const standalone = /جداگانه|مستقل|standalone|parent\\s*only/.test(title);
  if (consolidated && standalone) return 'ambiguous';
  if (consolidated) return 'consolidated';
  if (standalone) return 'standalone';
  return 'unspecified';
}

function aggregateNumericMetrics(documents) {
  // Select one filing and preserve its reporting period and statement scope.
  const candidates = (Array.isArray(documents) ? documents : [])
    .map((document, documentIndex) => {
      const metrics = {};
      const filingDate = document?.announcement?.datePublish ||
        document?.announcement?.date_publish ||
        document?.announcement?.dateSend ||
        document?.announcement?.date_send ||
        document?.announcement?.dateTitle ||
        document?.announcement?.date_title || null;
      const filingTitle = document?.announcement?.title ||
        document?.announcement?.Title || null;
      const filingPeriod = extractFilingPeriod(document?.announcement);
      const titleScope = inferFilingScope(document?.announcement);
      for (const [key, value] of Object.entries(document?.metrics || {})) {
        if (!value || !Number.isFinite(Number(value.value))) continue;
        const extractedScope = value.scope || 'unspecified';
        // Use the announcement title only if the statement parser did not
        // identify scope. Never overwrite an explicit or ambiguous header.
        const resolvedScope = extractedScope === 'unspecified' && titleScope !== 'unspecified'
          ? titleScope
          : extractedScope;
        metrics[key] = {
          ...value,
          scope: resolvedScope,
          scopeSource: extractedScope === 'unspecified' && titleScope !== 'unspecified'
            ? 'filing-title'
            : (value.scopeSource || 'statement-header'),
          sourceUrl: document.url,
          sourceType: document.sourceType,
          sourceDocumentIndex: documentIndex,
          filingDate,
          filingTitle,
          periodEnd: filingPeriod.periodEnd,
          periodMonths: filingPeriod.periodMonths,
          ...(key === 'netProfit' && filingPeriod.periodDays
            ? { periodDays: filingPeriod.periodDays }
            : {}),
        };
      }
      const scopes = new Set(Object.values(metrics).map(metric => metric.scope));
      const explicitScope = scopes.size === 1 &&
        ['standalone', 'consolidated'].includes([...scopes][0]);
      return { metrics, explicitScope, quality: numericDataQuality(metrics) };
    })
    .filter(item => Object.keys(item.metrics).length > 0 && item.explicitScope);
  const selected = candidates.find(item => item.quality.sufficientForScoring) || candidates[0];
  return selected ? selected.metrics : {};
}
function numericDataQuality(metrics) {
  const core = ['revenue', 'operatingProfit', 'netProfit', 'assets', 'liabilities', 'equity', 'eps'];
  const coreMetricCount = core.filter((key) => {
    const value = metrics[key]?.value;
    return value !== null && value !== undefined && value !== '' &&
      typeof value !== 'boolean' && Number.isFinite(Number(value));
  }).length;
  const validation = fundamentalScoreService.assessFundamentalDataQuality(metrics);
  return {
    extractedMetricCount: Object.keys(metrics).length,
    coreMetricCount,
    sufficientForScoring: coreMetricCount >= 4 && validation.valid,
    valid: validation.valid && Object.keys(metrics || {}).length > 0,
    errors: Object.keys(metrics || {}).length > 0 ? validation.errors : [{ code: 'NO_FINANCIAL_METRICS', message: 'هیچ شاخص مالی قابل استفاده‌ای از صورت مالی تأیید نشد.' }],
    warnings: validation.warnings,
  };
}

async function extractFinancialDocuments(financialAnnouncements, { allowLiveFallback = true } = {}) {
  const maxDocuments = Math.max(1, Math.min(4, Number(process.env.CODAL_MAX_FINANCIAL_DOCUMENTS) || 2));
  const isScoringStatement = isScoringFinancialStatement;

  const selected = financialAnnouncements
    .filter((item) => {
      const announcement = item && item.announcement;
      // Do not require link_excel here. Some valid CODAL financial filings
      // expose the statement tables on the report page even when the Excel
      // download is unavailable; codal-document.service handles that fallback.
      return Boolean(announcement && (
        announcement.link_excel || announcement.linkExcel ||
        announcement.linkAttachment || announcement.link_attachment ||
        announcement.link || announcement.url ||
        announcement.link_report || announcement.linkReport ||
        announcement.linkPdf || announcement.link_pdf
      ));
    })
    .slice()
    // CODAL returns announcements in provider-dependent order. Selecting by
    // category importance alone can repeatedly choose old high-importance
    // filings and miss the latest financial statement. Prefer chronology,
    // then category importance as a tie-breaker.
    .sort((a, b) => {
      // Prefer actual financial-statement filings over generic category=1
      // disclosures such as dividend schedules. This is critical when the
      // general CODAL page is merged with the financial category.
      const statementDiff = Number(isScoringStatement(b.announcement)) - Number(isScoringStatement(a.announcement));
      if (statementDiff !== 0) return statementDiff;
      const dateDiff = chronologyKey(b.announcement) - chronologyKey(a.announcement);
      if (dateDiff !== 0) return dateDiff;
      return Number(b.classification?.importance || 0) - Number(a.classification?.importance || 0);
    })
    .slice(0, maxDocuments);
  // CODAL/relay hosts can be sensitive to several simultaneous document
  // downloads. Process the small selected set sequentially so one slow or
  // rate-limited document cannot cause the other valid financial statements
  // to fail. This also makes extraction deterministic across repeated calls.
  const documents = [];
  for (const item of selected) {
    try {
      const result = await documentService.extractFinancialDataFromAnnouncement(item.announcement, { allowLiveFallback });
      documents.push({
        announcement: item.announcement,
        classification: item.classification,
        scoringEligible: isScoringStatement(item.announcement),
        available: result.available,
        sourceType: result.sourceType,
        url: result.url || item.announcement.link_excel || item.announcement.linkExcel,
        bytes: result.bytes || 0,
        sheetCount: result.sheetCount || 0,
        metrics: result.metrics || {},
        reason: result.reason || null,
      });
    } catch (error) {
      documents.push({
        announcement: item.announcement,
        classification: item.classification,
        scoringEligible: isScoringStatement(item.announcement),
        available: false,
        sourceType: null,
        url: item.announcement.link_excel || item.announcement.linkExcel || null,
        bytes: 0,
        sheetCount: 0,
        metrics: {},
        reason: error?.message || 'استخراج سند مالی CODAL ناموفق بود.',
      });
    }
  }

  return documents;
}

async function analyzeAnnouncements(input) {
  const announcements = Array.isArray(input && input.announcements) ? input.announcements : [];
  const classified = announcements.map((item) => ({ announcement: item, classification: classifyAnnouncement(item) }));
  const important = classified.filter((item) => item.classification.importance > 0);
  // Monthly activity reports are useful operating disclosures, but they are not
  // issuer financial statements and must never consume the limited document
  // extraction slots used by the fundamental scoring engine.
  const monthlyActivity = classified.filter((item) => item.classification.categories.includes('monthly_activity'));
  const monthlyActivitySet = new Set(monthlyActivity);
  const financial = classified.filter((item) => item.classification.financial && !monthlyActivitySet.has(item));
  const documents = await extractFinancialDocuments(financial, { allowLiveFallback: input?.allowDocumentFallback !== false });
  const numericMetrics = aggregateNumericMetrics(documents.filter((item) => item.available && item.scoringEligible));
  const quality = numericDataQuality(numericMetrics);
  const calculatedScore = fundamentalScoreService.calculateFundamentalScore(numericMetrics);
  const scoreReady = calculatedScore.score !== null;

  return {
    available: announcements.length > 0,
    announcementCount: announcements.length,
    importantAnnouncementCount: important.length,
    financialAnnouncementCount: financial.length,
    monthlyActivityAnnouncementCount: monthlyActivity.length,
    announcements: classified,
    financialDocuments: documents,
    numericData: { metrics: numericMetrics, quality },
    score: calculatedScore.score,
    scoreStatus: scoreReady ? 'calculated' : calculatedScore.status,
    scoreCoverage: calculatedScore.coverage,
    scoreComponents: calculatedScore.components,
    dataQuality: { ...(calculatedScore.dataQuality || {}), valid: quality.valid, errors: quality.errors, warnings: quality.warnings },
    reason: scoreReady
      ? `تحلیل بنیادی بر اساس اطلاعات واقعی Codal: از ${announcements.length} اطلاعیه Codal، ${documents.filter((item) => item.available).length} فایل مالی قابل استخراج استفاده شد و ${quality.extractedMetricCount} شاخص عددی استخراج شد. ${calculatedScore.reason}`
      : quality.sufficientForScoring
        ? 'داده‌های عددی کافی شناسایی شدند، اما اجزای لازم برای محاسبه امتیاز بنیادی کامل نیستند.'
        : financial.length > 0
          ? 'اطلاعیه‌های مالی CODAL شناسایی شدند، اما از اسناد مالی قابل دریافت داده عددی کافی برای محاسبه امتیاز بنیادی استخراج نشد.'
          : 'برای محاسبه امتیاز بنیادی، داده عددی معتبر از صورت‌های مالی CODAL در دسترس نیست.',
  };
}

module.exports = { classifyAnnouncement, analyzeAnnouncements, isScoringFinancialStatement, isIssuerScopeValid, aggregateNumericMetrics, inferFilingScope };