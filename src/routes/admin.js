const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');

const config = require('../config');
const { db, getSettings, setSetting, DEFAULT_SETTINGS } = require('../db');
const { requireAdmin, verifyCsrf, flash } = require('../middleware');
const {
  parseMoney,
  centsToInput,
  slugify,
  toInt,
  formatMoney,
  ORDER_STATUSES,
  RESTOCKED_STATUSES,
} = require('../helpers');
const { sendMail, verifyTransport, isEnabled: mailEnabled } = require('../mailer');

const router = express.Router();

// Admin pages must never be cached or indexed
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.locals.layout = 'admin';
  next();
});

/* ------------------------------------------------------------------ uploads */

const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadsDir,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${IMAGE_TYPES[file.mimetype]}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (IMAGE_TYPES[file.mimetype]) return cb(null, true);
    cb(Object.assign(new Error('Only JPG, PNG, WEBP or GIF images are allowed.'), { status: 400, expose: true }));
  },
});

function removeUpload(filename) {
  if (!filename) return;
  const file = path.join(config.uploadsDir, path.basename(filename));
  fs.promises.unlink(file).catch(() => {});
}

/* -------------------------------------------------------------------- auth */

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).render('admin/login', { title: 'Admin login', error: 'Too many attempts. Try again in 15 minutes.', email: '' }),
});

router.get('/login', (req, res) => {
  if (req.session.adminId) return res.redirect('/admin');
  res.render('admin/login', { title: 'Admin login', error: null, email: '' });
});

router.post('/login', loginLimiter, async (req, res, next) => {
  const email = String(req.body.email || '').trim();
  const password = String(req.body.password || '');
  const admin = db.prepare('SELECT * FROM admins WHERE email = ?').get(email);
  // Always run bcrypt to keep timing similar for unknown emails
  const ok = await bcrypt.compare(password, admin ? admin.password_hash : DUMMY_HASH);
  if (!admin || !ok) {
    return res.status(401).render('admin/login', { title: 'Admin login', error: 'Wrong email or password.', email });
  }
  const returnTo = req.session.returnTo;
  const cart = req.session.cart;
  req.session.regenerate((err) => {
    if (err) return next(err);
    req.session.adminId = admin.id;
    req.session.adminEmail = admin.email;
    if (cart) req.session.cart = cart;
    res.redirect(returnTo && returnTo.startsWith('/admin') ? returnTo : '/admin');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin/login'));
});

router.use(requireAdmin);

/* --------------------------------------------------------------- dashboard */

router.get('/', (req, res) => {
  const stats = {
    newOrders: db.prepare("SELECT COUNT(*) n FROM orders WHERE status = 'new'").get().n,
    toShip: db.prepare("SELECT COUNT(*) n FROM orders WHERE status = 'confirmed'").get().n,
    awaitingCash: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_cents),0) s FROM orders WHERE status = 'shipped'").get(),
    today: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_cents),0) s FROM orders WHERE date(created_at) = date('now') AND status NOT IN ('cancelled','returned')").get(),
    collected30: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_cents),0) s FROM orders WHERE status = 'delivered' AND updated_at >= datetime('now','-30 days')").get(),
  };
  const recent = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 10').all();
  const lowStock = db.prepare('SELECT * FROM products WHERE is_active = 1 AND stock <= 10 ORDER BY stock ASC LIMIT 10').all();
  res.render('admin/dashboard', { title: 'Dashboard', stats, recent, lowStock, mailEnabled: mailEnabled() });
});

/* ---------------------------------------------------------------- products */

router.get('/products', (req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY sort_order ASC, id DESC').all();
  res.render('admin/products', { title: 'Products', products });
});

function emptyProduct() {
  return {
    id: null, name: '', slug: '', tagline: '', description: '', price: '', compare_at: '', volume_ml: '250',
    caffeine_mg: '', flavor: '', color: '#e11d48', image: null, stock: '0', is_active: 1, sort_order: '0',
  };
}

function productToForm(p) {
  return { ...p, price: centsToInput(p.price_cents), compare_at: centsToInput(p.compare_at_cents) };
}

function readProductForm(body) {
  const form = {
    name: String(body.name || '').trim().slice(0, 120),
    slug: slugify(body.slug || body.name || ''),
    tagline: String(body.tagline || '').trim().slice(0, 160),
    description: String(body.description || '').trim().slice(0, 5000),
    price: String(body.price || '').trim(),
    compare_at: String(body.compare_at || '').trim(),
    volume_ml: String(body.volume_ml || '').trim(),
    caffeine_mg: String(body.caffeine_mg || '').trim(),
    flavor: String(body.flavor || '').trim().slice(0, 80),
    color: /^#[0-9a-fA-F]{6}$/.test(body.color || '') ? body.color : '#e11d48',
    stock: String(body.stock || '0').trim(),
    is_active: body.is_active ? 1 : 0,
    sort_order: String(body.sort_order || '0').trim(),
  };
  const errors = [];
  const price_cents = parseMoney(form.price);
  const compare_at_cents = form.compare_at ? parseMoney(form.compare_at) : null;
  if (!form.name) errors.push('Name is required.');
  if (price_cents === null) errors.push('Price must be a number like 2.49.');
  if (form.compare_at && compare_at_cents === null) errors.push('"Compare at" price must be a number or empty.');
  if (!/^-?\d+$/.test(form.stock)) errors.push('Stock must be a whole number.');
  const values = {
    name: form.name,
    slug: form.slug,
    tagline: form.tagline,
    description: form.description,
    price_cents,
    compare_at_cents,
    volume_ml: form.volume_ml ? toInt(form.volume_ml) : null,
    caffeine_mg: form.caffeine_mg ? toInt(form.caffeine_mg) : null,
    flavor: form.flavor,
    color: form.color,
    stock: Math.max(0, toInt(form.stock)),
    is_active: form.is_active,
    sort_order: toInt(form.sort_order),
  };
  return { form, values, errors };
}

function uniqueSlug(slug, exceptId) {
  let candidate = slug;
  let n = 2;
  while (db.prepare('SELECT id FROM products WHERE slug = ? AND id != ?').get(candidate, exceptId || 0)) {
    candidate = `${slug}-${n++}`;
  }
  return candidate;
}

router.get('/products/new', (req, res) => {
  res.render('admin/product-form', { title: 'New product', product: emptyProduct(), errors: [] });
});

router.post('/products/new', upload.single('image'), verifyCsrf, (req, res) => {
  const { form, values, errors } = readProductForm(req.body);
  if (errors.length) {
    if (req.file) removeUpload(req.file.filename);
    return res.status(422).render('admin/product-form', { title: 'New product', product: { ...emptyProduct(), ...form }, errors });
  }
  values.slug = uniqueSlug(values.slug);
  values.image = req.file ? req.file.filename : null;
  db.prepare(
    `INSERT INTO products (name, slug, tagline, description, price_cents, compare_at_cents, volume_ml, caffeine_mg,
       flavor, color, image, stock, is_active, sort_order)
     VALUES (@name, @slug, @tagline, @description, @price_cents, @compare_at_cents, @volume_ml, @caffeine_mg,
       @flavor, @color, @image, @stock, @is_active, @sort_order)`
  ).run(values);
  flash(req, 'success', `Product "${values.name}" created.`);
  res.redirect('/admin/products');
});

router.get('/products/:id/edit', (req, res, next) => {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(toInt(req.params.id));
  if (!p) return next();
  res.render('admin/product-form', { title: `Edit ${p.name}`, product: productToForm(p), errors: [] });
});

router.post('/products/:id/edit', upload.single('image'), verifyCsrf, (req, res, next) => {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(toInt(req.params.id));
  if (!existing) {
    if (req.file) removeUpload(req.file.filename);
    return next();
  }
  const { form, values, errors } = readProductForm(req.body);
  if (errors.length) {
    if (req.file) removeUpload(req.file.filename);
    return res.status(422).render('admin/product-form', {
      title: `Edit ${existing.name}`,
      product: { ...productToForm(existing), ...form },
      errors,
    });
  }
  values.slug = uniqueSlug(values.slug, existing.id);
  values.image = existing.image;
  if (req.file) {
    values.image = req.file.filename;
    removeUpload(existing.image);
  } else if (req.body.remove_image) {
    values.image = null;
    removeUpload(existing.image);
  }
  db.prepare(
    `UPDATE products SET name=@name, slug=@slug, tagline=@tagline, description=@description, price_cents=@price_cents,
       compare_at_cents=@compare_at_cents, volume_ml=@volume_ml, caffeine_mg=@caffeine_mg, flavor=@flavor, color=@color,
       image=@image, stock=@stock, is_active=@is_active, sort_order=@sort_order, updated_at=datetime('now')
     WHERE id=@id`
  ).run({ ...values, id: existing.id });
  flash(req, 'success', `Product "${values.name}" saved.`);
  res.redirect('/admin/products');
});

router.post('/products/:id/stock', (req, res) => {
  const id = toInt(req.params.id);
  db.prepare("UPDATE products SET stock = MAX(0, ?), updated_at = datetime('now') WHERE id = ?").run(toInt(req.body.stock), id);
  flash(req, 'success', 'Stock updated.');
  res.redirect('/admin/products');
});

router.post('/products/:id/delete', (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(toInt(req.params.id));
  if (p) {
    db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
    removeUpload(p.image);
    flash(req, 'success', `Product "${p.name}" deleted. Past orders keep their item names.`);
  }
  res.redirect('/admin/products');
});

/* ------------------------------------------------------------------ orders */

function orderFilters(query) {
  const where = [];
  const params = [];
  const status = ORDER_STATUSES.includes(query.status) ? query.status : '';
  const q = String(query.q || '').trim();
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(order_number LIKE ? OR customer_name LIKE ? OR email LIKE ? OR phone LIKE ? OR city LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  return { status, q, sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

router.get('/orders', (req, res) => {
  const perPage = 50;
  const page = Math.max(1, toInt(req.query.page, 1));
  const f = orderFilters(req.query);
  const total = db.prepare(`SELECT COUNT(*) n FROM orders ${f.sql}`).get(...f.params).n;
  const orders = db
    .prepare(`SELECT * FROM orders ${f.sql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...f.params, perPage, (page - 1) * perPage);
  const counts = Object.fromEntries(
    db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all().map((r) => [r.status, r.n])
  );
  res.render('admin/orders', {
    title: 'Orders', orders, counts, statuses: ORDER_STATUSES, status: f.status, q: f.q, page,
    pages: Math.max(1, Math.ceil(total / perPage)), total,
  });
});

function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // prevent spreadsheet formula injection
  return `"${s.replace(/"/g, '""')}"`;
}

router.get('/orders.csv', (req, res) => {
  const f = orderFilters(req.query);
  const settings = getSettings();
  const orders = db.prepare(`SELECT * FROM orders ${f.sql} ORDER BY id DESC`).all(...f.params);
  const itemsStmt = db.prepare('SELECT product_name, quantity FROM order_items WHERE order_id = ?');
  const header = ['Order', 'Date (UTC)', 'Status', 'Name', 'Phone', 'Email', 'Address', 'City', 'Postal code', 'Items', 'Subtotal', 'Shipping', 'Total (to collect)', 'Customer note', 'Admin note'];
  const lines = [header.map(csvCell).join(',')];
  for (const o of orders) {
    const items = itemsStmt.all(o.id).map((i) => `${i.quantity}x ${i.product_name}`).join('; ');
    lines.push([
      o.order_number, o.created_at, o.status, o.customer_name, o.phone, o.email, o.address, o.city, o.postal_code, items,
      formatMoney(o.subtotal_cents, settings), formatMoney(o.shipping_cents, settings), formatMoney(o.total_cents, settings),
      o.notes, o.admin_note,
    ].map(csvCell).join(','));
  }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('\uFEFF' + lines.join('\r\n'));
});

router.get('/orders/:id', (req, res, next) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(toInt(req.params.id));
  if (!order) return next();
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  res.render('admin/order', { title: `Order ${order.order_number}`, order, items, statuses: ORDER_STATUSES });
});

router.post('/orders/:id/status', (req, res, next) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(toInt(req.params.id));
  if (!order) return next();
  const status = req.body.status;
  if (!ORDER_STATUSES.includes(status)) {
    flash(req, 'error', 'Unknown status.');
    return res.redirect(`/admin/orders/${order.id}`);
  }
  if (status === order.status) return res.redirect(`/admin/orders/${order.id}`);

  const wasRestocked = RESTOCKED_STATUSES.has(order.status);
  const willRestock = RESTOCKED_STATUSES.has(status);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  try {
    db.transaction(() => {
      if (!wasRestocked && willRestock) {
        const add = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
        for (const i of items) if (i.product_id) add.run(i.quantity, i.product_id);
      } else if (wasRestocked && !willRestock) {
        const take = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?');
        for (const i of items) {
          if (i.product_id && take.run(i.quantity, i.product_id, i.quantity).changes !== 1) {
            throw Object.assign(new Error(`Not enough stock of "${i.product_name}" to re-open this order.`), { expose: true });
          }
        }
      }
      db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, order.id);
    })();
  } catch (err) {
    if (!err.expose) throw err;
    flash(req, 'error', err.message);
    return res.redirect(`/admin/orders/${order.id}`);
  }

  if (req.body.notify && ['confirmed', 'shipped', 'cancelled'].includes(status)) {
    const settings = getSettings();
    const updated = { ...order, status };
    sendMail({
      to: order.email,
      subject: `Your order ${order.order_number} is ${status} – ${config.storeName}`,
      template: 'order-status',
      data: { order: updated, items, settings, money: (c) => formatMoney(c, settings) },
    });
  }
  flash(req, 'success', `Order marked as ${status}.`);
  res.redirect(`/admin/orders/${order.id}`);
});

router.post('/orders/:id/note', (req, res) => {
  const id = toInt(req.params.id);
  db.prepare("UPDATE orders SET admin_note = ?, updated_at = datetime('now') WHERE id = ?").run(String(req.body.admin_note || '').slice(0, 2000), id);
  flash(req, 'success', 'Note saved.');
  res.redirect(`/admin/orders/${id}`);
});

/* ---------------------------------------------------------------- settings */

const MONEY_SETTINGS = ['shipping_fee_cents', 'free_shipping_threshold_cents', 'min_order_cents'];

router.get('/settings', (req, res) => {
  const s = getSettings();
  const form = { ...s };
  for (const k of MONEY_SETTINGS) form[k] = centsToInput(toInt(s[k]));
  res.render('admin/settings', { title: 'Settings', form, mailEnabled: mailEnabled(), mailFrom: config.mailFrom });
});

router.post('/settings', (req, res) => {
  const errors = [];
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (req.body[key] === undefined) continue;
    let value = String(req.body[key]).trim().slice(0, 1000);
    if (MONEY_SETTINGS.includes(key)) {
      const cents = parseMoney(value || '0');
      if (cents === null) {
        errors.push(`Invalid amount for ${key.replace(/_cents$/, '').replace(/_/g, ' ')}.`);
        continue;
      }
      value = String(cents);
    }
    if (key === 'max_qty_per_item') value = String(Math.max(1, toInt(value, 48)));
    if (key === 'currency_position' && !['before', 'after'].includes(value)) value = 'after';
    setSetting(key, value);
  }
  errors.forEach((e) => flash(req, 'error', e));
  if (!errors.length) flash(req, 'success', 'Settings saved.');
  res.redirect('/admin/settings');
});

router.post('/settings/test-email', async (req, res) => {
  const check = await verifyTransport();
  if (!check.ok) {
    flash(req, 'error', `Email not working: ${check.message}`);
    return res.redirect('/admin/settings');
  }
  const to = String(req.body.to || '').trim() || req.session.adminEmail;
  await sendMail({ to, subject: `Test email from ${config.storeName}`, template: 'test', data: {} });
  flash(req, 'success', `${check.message} Test email sent to ${to}. Check the inbox (and spam folder).`);
  res.redirect('/admin/settings');
});

/* ----------------------------------------------------------------- account */

router.get('/account', (req, res) => {
  const admins = db.prepare('SELECT id, email, created_at FROM admins ORDER BY id').all();
  res.render('admin/account', { title: 'Account', admins });
});

router.post('/account/password', async (req, res) => {
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.session.adminId);
  const { current, password, confirm } = req.body;
  if (!admin || !(await bcrypt.compare(String(current || ''), admin.password_hash))) {
    flash(req, 'error', 'Current password is wrong.');
  } else if (String(password || '').length < 10) {
    flash(req, 'error', 'New password must be at least 10 characters.');
  } else if (password !== confirm) {
    flash(req, 'error', 'New passwords do not match.');
  } else {
    db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(await bcrypt.hash(password, 12), admin.id);
    flash(req, 'success', 'Password changed.');
  }
  res.redirect('/admin/account');
});

router.post('/account/admins', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) flash(req, 'error', 'Enter a valid email.');
  else if (password.length < 10) flash(req, 'error', 'Password must be at least 10 characters.');
  else if (db.prepare('SELECT id FROM admins WHERE email = ?').get(email)) flash(req, 'error', 'That admin already exists.');
  else {
    db.prepare('INSERT INTO admins (email, password_hash) VALUES (?, ?)').run(email, await bcrypt.hash(password, 12));
    flash(req, 'success', `Admin ${email} added.`);
  }
  res.redirect('/admin/account');
});

router.post('/account/admins/:id/delete', (req, res) => {
  const id = toInt(req.params.id);
  if (id === req.session.adminId) flash(req, 'error', 'You cannot delete yourself.');
  else {
    db.prepare('DELETE FROM admins WHERE id = ?').run(id);
    flash(req, 'success', 'Admin removed.');
  }
  res.redirect('/admin/account');
});

module.exports = router;
