const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { db } = require('../db');
const { buildCart, syncSessionCart } = require('../cart');
const { flash, backUrl } = require('../middleware');
const { generateOrderNumber, toInt, formatMoney } = require('../helpers');
const { sendMail } = require('../mailer');
const config = require('../config');

const router = express.Router();

const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).render('shop/error', {
      title: 'Too many orders',
      message: 'Too many orders from your connection. Please wait a few minutes and try again.',
    }),
});

router.get('/', (req, res) => {
  const products = db
    .prepare('SELECT * FROM products WHERE is_active = 1 ORDER BY sort_order ASC, id DESC')
    .all();
  res.render('shop/home', { title: null, products });
});

router.get('/p/:slug', (req, res, next) => {
  const product = db.prepare('SELECT * FROM products WHERE slug = ? AND is_active = 1').get(req.params.slug);
  if (!product) return next();
  const others = db
    .prepare('SELECT * FROM products WHERE is_active = 1 AND id != ? ORDER BY sort_order ASC, id DESC LIMIT 4')
    .all(product.id);
  res.render('shop/product', { title: product.name, product, others });
});

router.post('/cart/add', (req, res) => {
  const settings = res.locals.settings;
  const id = toInt(req.body.product_id);
  const qty = Math.max(1, toInt(req.body.quantity, 1));
  const maxQty = toInt(settings.max_qty_per_item, 48) || 48;
  const product = db.prepare('SELECT id, name, stock, is_active FROM products WHERE id = ?').get(id);

  if (!product || !product.is_active) {
    flash(req, 'error', 'That product is not available.');
    return res.redirect(backUrl(req));
  }
  const cart = req.session.cart || {};
  const current = toInt(cart[id]);
  const wanted = Math.min(current + qty, maxQty, product.stock);
  if (wanted <= 0) {
    flash(req, 'error', `${product.name} is sold out.`);
  } else {
    cart[id] = wanted;
    req.session.cart = cart;
    if (wanted < current + qty) flash(req, 'info', `Quantity for ${product.name} limited to ${wanted}.`);
    else flash(req, 'success', `${product.name} added to your cart.`);
  }
  res.redirect(req.body.buy_now ? '/cart' : backUrl(req));
});

router.get('/cart', (req, res) => {
  const cart = buildCart(req.session.cart, res.locals.settings);
  syncSessionCart(req, cart);
  cart.problems.forEach((p) => res.locals.flash.push({ type: 'info', message: p }));
  res.locals.cartCount = cart.count;
  res.render('shop/cart', { title: 'Your cart', cart });
});

router.post('/cart/update', (req, res) => {
  const maxQty = toInt(res.locals.settings.max_qty_per_item, 48) || 48;
  const cart = req.session.cart || {};
  for (const [key, value] of Object.entries(req.body)) {
    const m = /^qty_(\d+)$/.exec(key);
    if (!m) continue;
    const qty = Math.min(Math.max(0, toInt(value)), maxQty);
    if (qty === 0) delete cart[m[1]];
    else if (cart[m[1]] !== undefined) cart[m[1]] = qty;
  }
  if (req.body.remove) delete cart[toInt(req.body.remove)];
  req.session.cart = cart;
  res.redirect(req.body.next === 'checkout' ? '/checkout' : '/cart');
});

router.get('/checkout', (req, res) => {
  const cart = buildCart(req.session.cart, res.locals.settings);
  syncSessionCart(req, cart);
  if (!cart.items.length) {
    flash(req, 'info', 'Your cart is empty.');
    return res.redirect('/cart');
  }
  cart.problems.forEach((p) => res.locals.flash.push({ type: 'info', message: p }));
  res.render('shop/checkout', { title: 'Checkout', cart, form: req.session.lastCheckoutForm || {}, errors: {} });
});

function validateCheckout(body) {
  const f = {
    customer_name: String(body.customer_name || '').trim().slice(0, 120),
    email: String(body.email || '').trim().toLowerCase().slice(0, 160),
    phone: String(body.phone || '').trim().slice(0, 40),
    address: String(body.address || '').trim().slice(0, 300),
    city: String(body.city || '').trim().slice(0, 100),
    postal_code: String(body.postal_code || '').trim().slice(0, 20),
    notes: String(body.notes || '').trim().slice(0, 1000),
  };
  const errors = {};
  if (f.customer_name.length < 2) errors.customer_name = 'Please enter your full name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email)) errors.email = 'Please enter a valid email address.';
  if (f.phone.replace(/[^\d]/g, '').length < 6) errors.phone = 'Please enter a phone number the courier can call.';
  if (f.address.length < 5) errors.address = 'Please enter your street address.';
  if (f.city.length < 2) errors.city = 'Please enter your city.';
  if (!body.accept_terms) errors.accept_terms = 'Please confirm you will pay the courier on delivery.';
  return { f, errors };
}

router.post('/checkout', checkoutLimiter, async (req, res) => {
  const settings = res.locals.settings;
  const cart = buildCart(req.session.cart, settings);
  syncSessionCart(req, cart);
  if (!cart.items.length) {
    flash(req, 'info', 'Your cart is empty.');
    return res.redirect('/cart');
  }

  // Honeypot field: real customers never fill it in
  if (req.body.website) return res.redirect('/');

  const { f, errors } = validateCheckout(req.body);
  if (cart.belowMinimum) errors.cart = `Minimum order is ${formatMoney(toInt(settings.min_order_cents), settings)}.`;
  if (cart.problems.length) errors.cart = cart.problems.join(' ');

  if (Object.keys(errors).length) {
    return res.status(422).render('shop/checkout', { title: 'Checkout', cart, form: f, errors });
  }

  const placeOrder = db.transaction(() => {
    // Re-check stock inside the transaction to avoid overselling
    const decrement = db.prepare(
      "UPDATE products SET stock = stock - ?, updated_at = datetime('now') WHERE id = ? AND stock >= ? AND is_active = 1"
    );
    for (const i of cart.items) {
      const r = decrement.run(i.quantity, i.product.id, i.quantity);
      if (r.changes !== 1) throw Object.assign(new Error(`${i.product.name} just sold out.`), { stock: true });
    }
    const orderNumber = generateOrderNumber();
    const info = db
      .prepare(
        `INSERT INTO orders (order_number, customer_name, email, phone, address, city, postal_code, notes,
           subtotal_cents, shipping_cents, total_cents)
         VALUES (@order_number, @customer_name, @email, @phone, @address, @city, @postal_code, @notes,
           @subtotal_cents, @shipping_cents, @total_cents)`
      )
      .run({
        ...f,
        order_number: orderNumber,
        subtotal_cents: cart.subtotal_cents,
        shipping_cents: cart.shipping_cents,
        total_cents: cart.total_cents,
      });
    const insertItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const i of cart.items) {
      insertItem.run(info.lastInsertRowid, i.product.id, i.product.name, i.unit_price_cents, i.quantity, i.line_total_cents);
    }
    return info.lastInsertRowid;
  });

  let orderId;
  try {
    orderId = placeOrder();
  } catch (err) {
    if (!err.stock) throw err;
    flash(req, 'error', `${err.message} Please review your cart.`);
    return res.redirect('/cart');
  }

  req.session.cart = {};
  req.session.lastOrderId = orderId;
  req.session.lastCheckoutForm = { ...f, notes: '' }; // remember details for next time

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  const money = (c) => formatMoney(c, settings);

  // Fire-and-forget emails so the customer is not kept waiting
  sendMail({
    to: order.email,
    subject: `Order ${order.order_number} received – ${config.storeName}`,
    template: 'order-confirmation',
    data: { order, items, money, settings },
  });
  const notify = settings.admin_notify_email;
  if (notify) {
    sendMail({
      to: notify,
      subject: `New order ${order.order_number} – ${money(order.total_cents)}`,
      template: 'admin-new-order',
      data: { order, items, money, settings },
      replyTo: order.email,
    });
  }

  res.redirect('/order/thank-you');
});

router.get('/order/thank-you', (req, res) => {
  const id = req.session.lastOrderId;
  const order = id && db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order) return res.redirect('/');
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  res.render('shop/thank-you', { title: 'Thank you!', order, items });
});

module.exports = router;
