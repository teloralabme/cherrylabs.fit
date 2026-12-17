const crypto = require('crypto');

function formatMoney(cents, settings) {
  const amount = (Number(cents || 0) / 100).toFixed(2);
  const sym = settings.currency_symbol || '€';
  return settings.currency_position === 'before' ? `${sym}${amount}` : `${amount} ${sym}`;
}

/** Parse "12.50" / "12,50" into integer cents. Returns null if invalid. */
function parseMoney(input) {
  if (input === undefined || input === null) return null;
  const s = String(input).trim().replace(',', '.');
  if (s === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

function centsToInput(cents) {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2);
}

/** 473 -> "16 fl oz (473 ml)". Sizes are stored in ml. */
function formatVolume(ml) {
  if (!ml) return '';
  const oz = ml / 29.5735;
  const ozText = Math.abs(oz - Math.round(oz)) < 0.1 ? String(Math.round(oz)) : oz.toFixed(1);
  return `${ozText} fl oz (${ml} ml)`;
}

function slugify(str) {
  return String(str)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'product';
}

function generateOrderNumber() {
  const d = new Date();
  const ymd = d.toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CL-${ymd}-${rand}`;
}

function toInt(value, fallback = 0) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

const ORDER_STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned'];
const STATUS_LABELS = {
  new: 'New',
  confirmed: 'Confirmed',
  shipped: 'Shipped',
  delivered: 'Delivered (paid)',
  cancelled: 'Cancelled',
  returned: 'Returned / refused',
};
// Statuses in which the goods are NOT out of stock (they were put back)
const RESTOCKED_STATUSES = new Set(['cancelled', 'returned']);

module.exports = {
  formatMoney,
  formatVolume,
  parseMoney,
  centsToInput,
  slugify,
  generateOrderNumber,
  toInt,
  ORDER_STATUSES,
  STATUS_LABELS,
  RESTOCKED_STATUSES,
};
