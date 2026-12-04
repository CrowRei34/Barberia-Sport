import { Router, raw } from 'express';
import crypto from 'node:crypto';
import Stripe from 'stripe';
import { db, parseOrder, parseProduct, addOrderEvent } from '../db.js';

// Ceiling on free decants per order line, so a 20-bottle order cannot pull 40+
// vials out of the workshop in one go.
const MAX_GIFT_DECANTS = 40;
import { config, stripeEnabled } from '../env.js';
import { computePromoDiscount, boxEligibleProducts } from './store.js';
import { currentUser } from '../auth.js';
import { sendOrderConfirmation, sendSellerNewOrderNotice } from '../mailer.js';

export const checkout = Router();

const stripe = stripeEnabled ? new Stripe(config.stripeSecretKey) : null;

const FREE_SHIPPING_THRESHOLD = 15000;
const SHIPPING_CENTS = 900;

// Strip control characters (incl. CR/LF) from free-text fields that later reach
// transactional emails, and bound the length.
function clean(value, max = 200) {
  // eslint-disable-next-line no-control-regex
  return String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function newOrderNumber() {
  for (;;) {
    const n = 'LS-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(n)) return n;
  }
}

// Validate and price one build-your-own decant box line. Everything the client
// sends is ids; the price, slot count, size, eligibility, duplicate rule and
// stock all come from the database, so a tampered request can only fail.
function priceBoxLine(product, item, qty) {
  const cfg = product.box_config || {};
  const slots = Number(cfg.slots) || 0;
  const unitCents = Number(cfg.price_cents) || 0;
  if (slots < 1 || unitCents < 1) throw httpError(400, 'product_unavailable');
  if (product.stock < qty) throw httpError(409, 'insufficient_stock', { product: product.name, available: product.stock });

  const sel = Array.isArray(item.selections) ? item.selections.map(Number) : [];
  if (sel.length !== slots || sel.some((n) => !Number.isInteger(n) || n < 1)) {
    throw httpError(400, 'invalid_box_selection');
  }
  if (!cfg.allow_duplicates && new Set(sel).size !== sel.length) {
    throw httpError(400, 'invalid_box_selection');
  }

  const eligible = new Map(boxEligibleProducts(product).map((e) => [e.id, e]));
  const counts = new Map();
  for (const id of sel) counts.set(id, (counts.get(id) || 0) + 1);
  for (const [id, count] of counts) {
    const e = eligible.get(id);
    if (!e) throw httpError(400, 'invalid_box_selection');
    // A perfume with a decant variant of the box's size sells from that
    // variant's stock; one without simply needs the product to be visible.
    if (e.decant_variant) {
      if (!e.decant_variant.active) throw httpError(400, 'invalid_box_selection');
      if (e.decant_variant.stock < count * qty) {
        throw httpError(409, 'insufficient_stock', { product: e.name, available: e.decant_variant.stock });
      }
    }
  }

  return {
    product_id: product.id, slug: product.slug, name: product.name,
    size: `${slots} × ${Number(cfg.decant_ml) || 0} ml`, qty, unit_cents: unitCents, is_box: true,
    selections: sel.map((id) => {
      const e = eligible.get(id);
      return { product_id: id, variant_id: e.decant_variant?.id ?? null, name: e.name, slug: e.slug };
    }),
  };
}

// Two requests for the same sellable unit are one order line. The browser
// already merges by `key`, but the API is the authority and cannot assume it:
// sending the same variant across several lines with different keys used to pass
// as many independent stock checks as there were lines, each against the full
// stock, so 60 lines of 20 could be sold out of 20 units. Merging first means
// every unit is checked once, against its real total.
function mergeItems(items) {
  const merged = [];
  const byUnit = new Map();
  for (const item of items) {
    if (!item || item.is_gift) continue;
    const productId = Number(item.product_id);
    const unit = Array.isArray(item.selections)
      // A box is the same unit only when it holds the same fragrances.
      ? `box:${productId}:${[...item.selections].map(Number).sort((a, b) => a - b).join('-')}`
      : item.variant_id != null
        ? `v:${productId}:${Number(item.variant_id)}`
        : `s:${productId}:${String(item.size ?? '')}`;
    const qty = Math.max(1, Math.min(20, Number(item.qty) || 1));
    const seen = byUnit.get(unit);
    if (seen) {
      // The per-order ceiling is the same 20 the product page enforces; merging
      // must not become a way around it.
      seen.qty = Math.min(20, seen.qty + qty);
    } else {
      const copy = { ...item, qty };
      byUnit.set(unit, copy);
      merged.push(copy);
    }
  }
  return merged;
}

// Build and price the order strictly from the database — the client only ever
// sends product ids, variant ids, box selections and quantities, never prices.
export function priceCart(items, promoCode) {
  if (!Array.isArray(items) || items.length === 0) throw httpError(400, 'empty_cart');
  if (items.length > 60) throw httpError(400, 'too_many_items');
  const lines = [];
  const merged = mergeItems(items);
  // A cart of nothing but client-sent "gift" lines is an empty cart, not a free order.
  if (merged.length === 0) throw httpError(400, 'empty_cart');
  for (const item of merged) {
    const row = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1 AND archived = 0').get(Number(item.product_id));
    if (!row) throw httpError(400, 'product_unavailable');
    const product = parseProduct(row);
    const qty = Math.max(1, Math.min(20, Number(item.qty) || 1));

    if (product.is_box) {
      lines.push(priceBoxLine(product, item, qty));
      continue;
    }

    // Variant-id lines are the norm; a bare size label still resolves (carts
    // persisted in localStorage before variants shipped) via label match, then
    // via the legacy sizes JSON as a last resort.
    let variant = null;
    if (item.variant_id != null) {
      variant = db.prepare('SELECT * FROM product_variants WHERE id = ? AND product_id = ? AND active = 1')
        .get(Number(item.variant_id), product.id);
      if (!variant) throw httpError(400, 'size_unavailable');
    } else if (item.size) {
      variant = db.prepare('SELECT * FROM product_variants WHERE product_id = ? AND label = ? AND active = 1 ORDER BY id LIMIT 1')
        .get(product.id, String(item.size));
    }
    if (variant) {
      if (variant.stock < qty) throw httpError(409, 'insufficient_stock', { product: product.name, available: variant.stock });
      lines.push({
        key: item.key,
        product_id: product.id, variant_id: variant.id, slug: product.slug, name: product.name,
        size: variant.label, type: variant.type, qty, unit_cents: variant.price_cents,
      });
    } else {
      // Only products that never gained variants may price from the legacy
      // sizes JSON — otherwise a deactivated variant's label could still sell
      // through the stale mirror.
      const hasVariants = db.prepare('SELECT 1 FROM product_variants WHERE product_id = ? LIMIT 1').get(product.id);
      if (hasVariants) throw httpError(400, 'size_unavailable');
      const size = product.sizes.find((s) => s.label === item.size);
      if (!size) throw httpError(400, 'size_unavailable');
      if (product.stock < qty) throw httpError(409, 'insufficient_stock', { product: product.name, available: product.stock });
      lines.push({ key: item.key, product_id: product.id, slug: product.slug, name: product.name, size: size.label, qty, unit_cents: size.price_cents });
    }
  }

  // Free decants. The quantity is a per-product setting (0 removes the
  // promotion), and it is *per bottle*: three bottles ship three sets, the way
  // a customer reads "includes 2 free decants".
  //
  // Accumulated per product before the cap is applied, and emitted as ONE line
  // per fragrance. Capping inside a per-line loop made MAX_GIFT_DECANTS a
  // per-line ceiling: the same perfume in three sizes yielded three capped
  // lines, so a bulk order could walk away with 3 × the intended maximum. One
  // fragrance is one gift line, and the ceiling is the order's.
  //
  // Deliberately not stock-gated: a decant is drawn on demand from the bottle
  // being bought, so an empty decant shelf must never fail a sale. The stock
  // decrement is clamped at zero elsewhere.
  const giftStmt = db.prepare(
    "SELECT * FROM product_variants WHERE product_id = ? AND type = 'decant' AND active = 1 ORDER BY sort_order, id ASC LIMIT 1"
  );
  const giftQtyStmt = db.prepare('SELECT gift_decant_qty FROM products WHERE id = ?');
  const owed = new Map();
  for (const l of lines) {
    if (l.type !== 'full_bottle' && (l.type || l.is_box)) continue;
    const giftQty = giftQtyStmt.get(l.product_id)?.gift_decant_qty || 0;
    if (giftQty <= 0) continue;
    const seen = owed.get(l.product_id);
    if (seen) seen.qty += giftQty * l.qty;
    else owed.set(l.product_id, { qty: giftQty * l.qty, parent: l });
  }
  for (const [productId, { qty: rawQty, parent }] of owed) {
    const decant = giftStmt.get(productId);
    if (!decant) continue;
    const parentKey = parent.key || `${productId}-${parent.variant_id ?? parent.size}`;
    lines.push({
      key: `gift:${productId}:v${decant.id}`,
      product_id: productId,
      variant_id: decant.id,
      slug: parent.slug,
      name: parent.name,
      size: decant.label,
      type: 'decant',
      qty: Math.min(MAX_GIFT_DECANTS, rawQty),
      unit_cents: 0,
      is_gift: true,
      gift_parent_key: parentKey,
    });
  }

  const subtotal = lines.reduce((sum, l) => sum + l.unit_cents * l.qty, 0);

  let discount = 0;
  let appliedCode = null;
  if (promoCode) {
    const promo = db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(String(promoCode).trim().toUpperCase());
    const d = computePromoDiscount(promo, subtotal);
    if (d == null) throw httpError(400, 'invalid_promo');
    discount = d;
    appliedCode = promo.code;
  }
  const shipping = subtotal - discount >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_CENTS;
  return { lines, subtotal, discount, appliedCode, shipping, total: subtotal - discount + shipping };
}

function httpError(status, code, extra = {}) {
  const err = new Error(code);
  err.status = status;
  err.payload = { error: code, ...extra };
  return err;
}

checkout.post('/api/checkout', async (req, res) => {
  try {
    const { items, promo_code, email, name, phone, address, locale, marketing_opt_in } = req.body;
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'invalid_email');
    if (!name || !address?.line1 || !address?.city || !address?.postal_code || !address?.country) {
      throw httpError(400, 'incomplete_address');
    }

    const priced = priceCart(items, promo_code);
    const user = currentUser(req);
    const orderNumber = newOrderNumber();

    // These values are later interpolated into transactional emails. Strip
    // control characters (CR/LF included) so they can never influence email
    // structure, and keep length bounded.
    const cleanAddress = {
      line1: clean(address.line1), line2: clean(address.line2),
      city: clean(address.city), state: clean(address.state),
      postal_code: clean(address.postal_code), country: clean(address.country),
    };

    const result = db.prepare(`
      INSERT INTO orders (order_number, user_id, email, customer_name, phone, ship_address, locale,
        marketing_opt_in, items, subtotal_cents, discount_cents, promo_code, shipping_cents, total_cents,
        status, payment_mode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      orderNumber, user?.id ?? null, String(email).trim().toLowerCase(), clean(name),
      clean(phone), JSON.stringify(cleanAddress), locale === 'es' ? 'es' : 'en',
      marketing_opt_in ? 1 : 0, JSON.stringify(priced.lines), priced.subtotal, priced.discount,
      priced.appliedCode, priced.shipping, priced.total, stripeEnabled ? 'stripe' : 'demo'
    );
    const orderId = Number(result.lastInsertRowid);
    addOrderEvent(orderId, 'created', `Order created (${stripeEnabled ? 'Stripe' : 'demo'} mode)`);

    if (!stripeEnabled) {
      return res.json({ order_id: orderId, order_number: orderNumber, total_cents: priced.total, demo: true });
    }

    const intent = await stripe.paymentIntents.create({
      amount: priced.total,
      currency: 'usd',
      receipt_email: String(email).trim().toLowerCase(),
      automatic_payment_methods: { enabled: true },
      metadata: { order_id: String(orderId), order_number: orderNumber },
    });
    db.prepare('UPDATE orders SET payment_intent_id = ? WHERE id = ?').run(intent.id, orderId);
    res.json({ order_id: orderId, order_number: orderNumber, total_cents: priced.total, client_secret: intent.client_secret });
  } catch (err) {
    if (err.status) return res.status(err.status).json(err.payload);
    console.error('[checkout]', err);
    res.status(500).json({ error: 'checkout_failed' });
  }
});

// Idempotent: marks the order paid, decrements stock, burns the promo use and
// sends the two "new order" emails exactly once, whether triggered by the
// webhook, the client-side completion call, the reconciliation sweep, or all of
// them.
//
// `allowRecovery` widens the guard to include 'cancelled'. Only callers holding
// Stripe's own word that the money was taken may pass it — the webhook (a
// signed event) and the reconciler (a paymentIntents.retrieve). Without it a
// housekeeping cancellation was permanent: a webhook arriving afterwards, and
// Stripe retries for up to three days, found a non-pending row and did nothing.
export function finalizePaidOrder(orderId, { allowRecovery = false } = {}) {
  const finalize = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const recoverable = order && (order.status === 'pending' || (allowRecovery && order.status === 'cancelled'));
    if (!recoverable) return null;
    const wasCancelled = order.status === 'cancelled';
    db.prepare("UPDATE orders SET status = 'paid', updated_at = datetime('now') WHERE id = ?").run(orderId);
    if (wasCancelled) {
      addOrderEvent(orderId, 'status_changed', 'cancelled → paid (payment confirmed by Stripe after cancellation)');
    }
    // Stock comes off exactly once (the transaction only acts on 'pending'):
    // variant lines decrement their variant; box lines decrement the package
    // stock plus each selected decant variant; legacy lines fall back to the
    // product-level stock they were priced against.
    const decProduct = db.prepare('UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ?');
    const decVariant = db.prepare('UPDATE product_variants SET stock = MAX(0, stock - ?) WHERE id = ?');
    for (const line of JSON.parse(order.items)) {
      if (line.is_box) {
        decProduct.run(line.qty, line.product_id);
        for (const s of line.selections || []) {
          if (s.variant_id) decVariant.run(line.qty, s.variant_id);
        }
      } else if (line.variant_id) {
        decVariant.run(line.qty, line.variant_id);
      } else {
        decProduct.run(line.qty, line.product_id);
      }
    }
    if (order.promo_code) {
      db.prepare('UPDATE promo_codes SET uses = uses + 1 WHERE code = ?').run(order.promo_code);
    }
    addOrderEvent(orderId, 'paid', 'Payment confirmed');
    return parseOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
  });
  const order = finalize();
  if (order) {
    Promise.allSettled([
      Promise.resolve().then(() => sendOrderConfirmation(order)),
      Promise.resolve().then(() => sendSellerNewOrderNotice(order)),
    ]).catch(() => {});
  }
  return order;
}

checkout.post('/api/checkout/complete', async (req, res) => {
  try {
    const orderId = Number(req.body.order_id);
    const email = String(req.body.email || '').trim().toLowerCase();
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    // Require the matching email so sequential order ids can't be enumerated to
    // read other customers' details (name, address, items) or finalize their
    // orders. Same 404-on-mismatch contract as the public order lookup below.
    if (!order || !email || order.email !== email) return res.status(404).json({ error: 'not_found' });

    if (order.status === 'pending') {
      if (order.payment_mode === 'demo') {
        addOrderEvent(orderId, 'demo_payment', 'Demo payment accepted (Stripe not configured)');
        finalizePaidOrder(orderId);
      } else {
        // Never trust the client's word that payment succeeded — ask Stripe.
        const intent = await stripe.paymentIntents.retrieve(order.payment_intent_id);
        if (intent.status === 'succeeded') finalizePaidOrder(orderId);
        else return res.status(402).json({ error: 'payment_incomplete', payment_status: intent.status });
      }
    }
    const fresh = parseOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
    res.json(sanitizeOrder(fresh));
  } catch (err) {
    console.error('[checkout/complete]', err);
    res.status(500).json({ error: 'completion_failed' });
  }
});

// Ask Stripe what really happened to an order's payment.
//   null           — nothing to ask about: no intent was ever created
//   'unconfigured' — there IS an intent but no Stripe client to ask with
//   'unknown'      — the call failed
// The last two are not answers. A caller must never read either as "unpaid":
// that is precisely the assumption that let a captured payment be cancelled.
export async function paymentIntentStatus(order) {
  if (!order?.payment_intent_id) return null;
  if (!stripe) return 'unconfigured';
  try {
    const intent = await stripe.paymentIntents.retrieve(order.payment_intent_id);
    return intent?.status || 'unknown';
  } catch (err) {
    console.error('[reconcile] could not retrieve payment intent', order.payment_intent_id, err.message);
    return 'unknown';
  }
}

export function sanitizeOrder(order) {
  const { id, order_number, email, customer_name, ship_address, items, subtotal_cents, discount_cents,
    promo_code, shipping_cents, total_cents, status, tracking_number, created_at, locale } = order;
  return { id, order_number, email, customer_name, ship_address, items, subtotal_cents, discount_cents,
    promo_code, shipping_cents, total_cents, status, tracking_number, created_at, locale };
}

// Public order lookup for the confirmation page and guest order tracking.
// Requires the matching email so order numbers alone leak nothing.
checkout.get('/api/orders/:orderNumber', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(req.params.orderNumber);
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!order || order.email !== email) return res.status(404).json({ error: 'not_found' });
  res.json(sanitizeOrder(parseOrder(order)));
});

// Stripe webhook — mounted with a raw body parser in index.js because
// signature verification needs the exact bytes Stripe sent.
export const webhookHandler = [
  raw({ type: 'application/json' }),
  (req, res) => {
    // Never trust an unsigned webhook. Without a signing secret the endpoint is
    // effectively disabled — orders still finalize via the server-side
    // paymentIntents.retrieve check when the customer reaches the confirmation
    // page, so this does not break payments, it just closes the forgery hole.
    if (!stripe || !config.stripeWebhookSecret) {
      return res.status(400).json({ error: 'webhook_not_configured' });
    }
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], config.stripeWebhookSecret);
    } catch (err) {
      return res.status(400).json({ error: `webhook_verification_failed: ${err.message}` });
    }
    if (event.type === 'payment_intent.succeeded') {
      const orderId = Number(event.data.object.metadata?.order_id);
      // Signed event: Stripe is telling us the money was taken, so this may
      // recover an order housekeeping already cancelled.
      if (orderId) finalizePaidOrder(orderId, { allowRecovery: true });
    }
    res.json({ received: true });
  },
];
