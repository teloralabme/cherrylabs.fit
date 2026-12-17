const crypto = require('crypto');
const { db, getSettings } = require('./db');
const { formatMoney, formatVolume, STATUS_LABELS } = require('./helpers');
const config = require('./config');

function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Validates CSRF token for a request whose body has already been parsed. */
function verifyCsrf(req, res, next) {
  const token = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (!req.session.csrf || !safeEqual(token, req.session.csrf)) {
    // Don't keep files uploaded with a rejected request
    if (req.file && req.file.path) require('fs').promises.unlink(req.file.path).catch(() => {});
    return res.status(403).render('shop/error', {
      title: 'Session expired',
      message: 'Your session expired or the form was submitted twice. Please go back, reload the page and try again.',
    });
  }
  next();
}

/**
 * Global CSRF check for url-encoded POSTs. Multipart forms (file uploads) are parsed
 * per-route by multer, so those routes must add `verifyCsrf` after the upload middleware.
 */
function csrfProtection(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (req.is('multipart/form-data')) return next();
  return verifyCsrf(req, res, next);
}

function flash(req, type, message) {
  req.session.flash = req.session.flash || [];
  req.session.flash.push({ type, message });
}

function locals(req, res, next) {
  const settings = getSettings();
  res.locals.settings = settings;
  res.locals.storeName = config.storeName;
  res.locals.money = (c) => formatMoney(c, settings);
  res.locals.statusLabels = STATUS_LABELS;
  res.locals.volume = formatVolume;
  res.locals.csrf = csrfToken(req);
  res.locals.flash = req.session.flash || [];
  res.locals.currentPath = req.path;
  res.locals.admin = req.session.adminId ? { id: req.session.adminId, email: req.session.adminEmail } : null;
  const cart = req.session.cart || {};
  res.locals.cartCount = Object.values(cart).reduce((a, b) => a + b, 0);
  // Only consume flash messages when a page is actually rendered (GET), not on form posts
  if (req.method === 'GET') delete req.session.flash;
  else res.locals.flash = [];
  next();
}

function requireAdmin(req, res, next) {
  if (req.session.adminId) {
    // Make sure the admin still exists (e.g. was not removed by another admin)
    const exists = db.prepare('SELECT 1 FROM admins WHERE id = ?').get(req.session.adminId);
    if (exists) return next();
    delete req.session.adminId;
    delete req.session.adminEmail;
  }
  req.session.returnTo = req.originalUrl;
  return res.redirect('/admin/login');
}

/** Redirect target from the Referer header, but only if it points to this site. */
function backUrl(req, fallback = '/') {
  const ref = req.get('referer');
  if (!ref) return fallback;
  try {
    const u = new URL(ref);
    if (u.host !== req.get('host')) return fallback;
    return u.pathname + u.search;
  } catch {
    return fallback;
  }
}

module.exports = { backUrl, csrfProtection, verifyCsrf, flash, locals, requireAdmin };
