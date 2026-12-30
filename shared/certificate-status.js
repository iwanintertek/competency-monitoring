// Single source of truth for "today" and certificate status. Used by the React app and the Node server.
// All day counts compare calendar dates in Asia/Jakarta, never hours.

export const APP_TIME_ZONE = 'Asia/Jakarta';
export const EXPIRING_DAYS = 45;

const jakartaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** @param {Date} date */
function formatInJakarta(date) {
  const parts = Object.fromEntries(jakartaDate.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Today's calendar date in Asia/Jakarta as YYYY-MM-DD.
 * @param {Date} [now]
 * @returns {string}
 */
export function getToday(now = new Date()) {
  return formatInJakarta(now);
}

/**
 * Calendar date (YYYY-MM-DD) of a stored value, or null when empty or invalid.
 * Dates are stored as midnight UTC, which is the same calendar day in Jakarta.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
export function toCalendarDate(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : formatInJakarta(date);
}

/**
 * Whole calendar days from today until the given date: 0 today, -1 yesterday, null without a date.
 * @param {string | null | undefined} value
 * @param {string} [today]
 * @returns {number | null}
 */
export function getDaysRemaining(value, today = getToday()) {
  const date = toCalendarDate(value);
  if (!date) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** @typedef {'valid' | 'expiring' | 'expired' | 'no_expiration'} ValidityStatus */
/** @typedef {'attached' | 'missing'} DocumentStatus */

/** @type {Record<ValidityStatus, string>} */
export const VALIDITY_LABELS = {
  valid: 'Valid',
  expiring: 'Expiring',
  expired: 'Expired',
  no_expiration: 'No Expiration',
};

/** @type {Record<DocumentStatus, string>} */
export const DOCUMENT_LABELS = { attached: 'Attached', missing: 'Missing' };

/**
 * @param {string | null | undefined} expiryDate
 * @param {string} [today]
 * @returns {ValidityStatus}
 */
export function getValidityStatus(expiryDate, today = getToday()) {
  const days = getDaysRemaining(expiryDate, today);
  if (days === null) return 'no_expiration';
  if (days < 0) return 'expired';
  return days <= EXPIRING_DAYS ? 'expiring' : 'valid';
}

/**
 * @param {{ document: unknown }} record
 * @returns {DocumentStatus}
 */
export function getDocumentStatus(record) {
  return record.document ? 'attached' : 'missing';
}
