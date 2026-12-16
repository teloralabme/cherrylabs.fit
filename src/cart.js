const { db } = require('./db');
const { toInt } = require('./helpers');

/**
 * Builds a priced cart from the session cart ({ productId: qty }).
 * Prices always come from the database, never from the browser.
 */
function buildCart(sessionCart, settings) {
  const entries = Object.entries(sessionCart || {});
  const items = [];
  const problems = [];

  if (entries.length) {
    const ids = entries.map(([id]) => toInt(id)).filter(Boolean);
    const rows = db
      .prepare(`SELECT * FROM products WHERE id IN (${ids.map(() => '?').join(',')})`)
      .all(...ids);
    const byId = new Map(rows.map((r) => [r.id, r]));

    for (const [idStr, qtyRaw] of entries) {
      const product = byId.get(toInt(idStr));
      const qty = toInt(qtyRaw);
      if (!product || !product.is_active) {
        problems.push('An item in your cart is no longer available and was removed.');
        continue;
      }
      if (qty <= 0) continue;
      let quantity = qty;
      if (product.stock <= 0) {
        problems.push(`${product.name} is sold out and was removed from your cart.`);
        continue;
      }
      if (quantity > product.stock) {
        quantity = product.stock;
        problems.push(`Only ${product.stock} × ${product.name} left – quantity adjusted.`);
      }
      items.push({
        product,
        quantity,
        unit_price_cents: product.price_cents,
        line_total_cents: product.price_cents * quantity,
      });
    }
  }

  const subtotal = items.reduce((a, i) => a + i.line_total_cents, 0);
  const fee = toInt(settings.shipping_fee_cents);
  const threshold = toInt(settings.free_shipping_threshold_cents);
  const shipping = items.length === 0 ? 0 : threshold > 0 && subtotal >= threshold ? 0 : fee;
  const minOrder = toInt(settings.min_order_cents);

  return {
    items,
    problems,
    subtotal_cents: subtotal,
    shipping_cents: shipping,
    total_cents: subtotal + shipping,
    count: items.reduce((a, i) => a + i.quantity, 0),
    freeShippingRemaining: threshold > 0 && subtotal < threshold ? threshold - subtotal : 0,
    belowMinimum: minOrder > 0 && subtotal < minOrder ? minOrder - subtotal : 0,
  };
}

/** Writes the normalised cart back into the session. */
function syncSessionCart(req, cart) {
  const next = {};
  for (const i of cart.items) next[i.product.id] = i.quantity;
  req.session.cart = next;
}

module.exports = { buildCart, syncSessionCart };
