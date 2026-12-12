'use strict';

function normalizeCodalText(value) {
  return String(value || '')
    .replace(/[\u200c\u200f\u200e]/g, ' ')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();
}

function isFinancialStatementTitle(value) {
  const title = normalizeCodalText(value);
  if (!title) return false;

  // These are disclosures about statements or operational updates, not the
  // issuer's actual annual/interim financial statements.
  if (/گزارش فعالیت ماهانه|فعالیت ماهانه|توضیحات|شفاف\s*سازی|رفع\s*ابهام|اطلاعیه|آگهی|پیش\s*بینی|پیش‌بینی|گزارش تفسیری مدیریت|گزارش فعالیت هیئت مدیره/i.test(title)) {
    return false;
  }

  return /صورت مالی|صورت های مالی|صورتهای مالی|اطلاعات و صورت مالی|اطلاعات و صورت های مالی|صورت وضعیت مالی|ترازنامه|سود و زیان|صورت سود و زیان|financial statement/i.test(title);
}

module.exports = { normalizeCodalText, isFinancialStatementTitle };
