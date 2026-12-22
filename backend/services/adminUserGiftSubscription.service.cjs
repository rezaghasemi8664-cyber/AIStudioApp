'use strict';

const DAY_MS = 86400000;

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function calculateGiftSubscriptionDates({ currentSubscription, legacyStart, legacyEnd, now = new Date(), days }) {
  const currentStart = currentSubscription ? validDate(currentSubscription.startsAt) : null;
  const currentEnd = currentSubscription ? validDate(currentSubscription.expiresAt) : null;
  const storedStart = validDate(legacyStart);
  const storedEnd = validDate(legacyEnd);
  const hasCurrent = !!(currentStart && currentEnd && currentStart <= now && currentEnd > now);
  const hasLegacy = !hasCurrent && !!(storedEnd && storedEnd > now);

  const startsAt = hasCurrent
    ? currentStart
    : (hasLegacy && storedStart && storedStart <= now ? storedStart : new Date(now));
  const previousEnd = hasCurrent ? currentEnd : storedEnd;
  const baseEnd = hasCurrent ? currentEnd : (hasLegacy ? storedEnd : now);
  const expiresAt = new Date(baseEnd.getTime() + days * DAY_MS);

  return { startsAt, previousEnd, expiresAt, hasCurrent };
}

module.exports = { calculateGiftSubscriptionDates };
