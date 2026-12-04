import { Router } from 'express';
import {
  db, parseProduct, parseOrder, addOrderEvent, variantsFor,
  DEFAULT_GIFT_DECANT_QTY, MAX_GIFT_DECANT_QTY,
} from '../db.js';
import {
  createSession, destroySession, currentUser, verifyLogin, requireAdmin,
  createLoginCode, verifyLoginCode, verifyUserPassword, hashPassword, passwordError, rateLimit,
} from '../auth.js';
import { sendStatusUpdate, sendTrackingUpdate, sendLoginCode } from '../mailer.js';
import { imageRef, decantImageRef } from './store.js';

export const admin = Router();

admin.post('/api/admin/login', async (req, res) => {
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  const user = verifyLogin(req.body.email, req.body.password);
  if (!user || user.role !== 'admin') return res.status(401).json({ error: 'invalid_credentials' });
  // Email 2FA works for admins exactly as for customers.
  if (user.twofa_enabled) {
    await sendLoginCode({ ...user, locale }, createLoginCode(user.id));
    return res.json({ twofa_required: true, email: user.email });
  }
  createSession(res, user.id);
  res.json({ email: user.email, name: user.name });
});

admin.post('/api/admin/login/2fa', (req, res) => {
  const user = verifyLogin(req.body.email, req.body.password);
  if (!user || user.role !== 'admin' || !user.twofa_enabled) return res.status(401).json({ error: 'invalid_credentials' });
  if (!verifyLoginCode(user.id, req.body.code)) return res.status(401).json({ error: 'invalid_code' });
  createSession(res, user.id);
  res.json({ email: user.email, name: user.name });
});

admin.post('/api/admin/login/resend-code', async (req, res) => {
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!rateLimit(`code:ip:${ip}`, 6, 15 * 60_000)) return res.status(429).json({ error: 'too_many_requests' });
  const user = verifyLogin(req.body.email, req.body.password);
  if (user && user.role === 'admin' && user.twofa_enabled && rateLimit(`code:user:${user.id}`, 4, 15 * 60_000)) {
    await sendLoginCode({ ...user, locale }, createLoginCode(user.id));
  }
  res.json({ ok: true });
});

admin.post('/api/admin/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

admin.get('/api/admin/me', (req, res) => {
  const user = currentUser(req);
  if (!user || user.role !== 'admin') return res.status(401).json({ error: 'admin_required' });
  res.json({ email: user.email, name: user.name });
});

// ---- Admin profile & security ----------------------------------------------

admin.get('/api/admin/profile', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT email, name, twofa_enabled FROM users WHERE id = ?').get(req.user.id);
  res.json({ email: row.email, name: row.name, twofa_enabled: !!row.twofa_enabled });
});

admin.put('/api/admin/profile', requireAdmin, (req, res) => {
  const name = String(req.body.name || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'name_required' });
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
  res.json({ email: req.user.email, name });
});

admin.post('/api/admin/change-password', requireAdmin, (req, res) => {
  if (!verifyUserPassword(req.user.id, req.body.current_password)) return res.status(403).json({ error: 'wrong_password' });
  const pwErr = passwordError(req.body.new_password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  // Mark the password as in-app managed so the startup env-upsert stops
  // overwriting it (see server/db.js). Keep this session, drop the rest.
  db.prepare("UPDATE users SET password_hash = ?, password_source = 'user' WHERE id = ?")
    .run(hashPassword(req.body.new_password), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
  createSession(res, req.user.id);
  res.json({ ok: true });
});

// Enabling 2FA is a two-step flow, identical to the customer side: the password
// only requests an emailed code; 2FA is turned on solely after that code is
// confirmed. Abandoning the flow leaves 2FA disabled.
admin.post('/api/admin/2fa/request', requireAdmin, async (req, res) => {
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  if (!verifyUserPassword(req.user.id, req.body.password)) return res.status(403).json({ error: 'wrong_password' });
  const user = db.prepare('SELECT id, email, name, twofa_enabled FROM users WHERE id = ?').get(req.user.id);
  if (user.twofa_enabled) return res.status(400).json({ error: 'already_enabled' });
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!rateLimit(`2fa:setup:${user.id}`, 5, 15 * 60_000) || !rateLimit(`2fa:setup:ip:${ip}`, 10, 15 * 60_000)) {
    return res.status(429).json({ error: 'too_many_requests' });
  }
  await sendLoginCode({ ...user, locale }, createLoginCode(user.id));
  res.json({ code_sent: true });
});

admin.post('/api/admin/2fa/confirm', requireAdmin, (req, res) => {
  if (!verifyUserPassword(req.user.id, req.body.password)) return res.status(403).json({ error: 'wrong_password' });
  if (!verifyLoginCode(req.user.id, req.body.code)) return res.status(400).json({ error: 'invalid_code' });
  db.prepare('UPDATE users SET twofa_enabled = 1 WHERE id = ?').run(req.user.id);
  res.json({ twofa_enabled: true });
});

admin.post('/api/admin/2fa/disable', requireAdmin, (req, res) => {
  if (!verifyUserPassword(req.user.id, req.body.password)) return res.status(403).json({ error: 'wrong_password' });
  db.prepare('UPDATE users SET twofa_enabled = 0 WHERE id = ?').run(req.user.id);
  res.json({ twofa_enabled: false });
});

// ---- Orders -----------------------------------------------------------

const PAGE_SIZES = [10, 25, 50, 100];

// Server-side pagination so the list scales to thousands of orders. Status
// filter and newest-first sort are preserved; response carries the totals the
// UI needs to render page controls.
admin.get('/api/admin/orders', requireAdmin, (req, res) => {
  const status = FILTERABLE_STATUSES.includes(req.query.status) ? req.query.status : null;
  const pageSize = PAGE_SIZES.includes(Number(req.query.pageSize)) ? Number(req.query.pageSize) : 25;
  // Pending stays out of the default list — an in-flight checkout is not yet the
  // merchant's business — but it must be *reachable*, because a payment Stripe
  // took and nothing finalised sits in exactly that state, and the merchant is
  // the one who has to notice.
  const where = status ? 'WHERE status = ?' : "WHERE status != 'pending'";
  const params = status ? [status] : [];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM orders ${where}`).get(...params).n;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Number(req.query.page) || 1), pages);
  const rows = db.prepare(`SELECT * FROM orders ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  res.json({ orders: rows.map(parseOrder), total, page, pageSize, pages });
});

admin.get('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const order = parseOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id));
  if (!order) return res.status(404).json({ error: 'not_found' });
  const events = db.prepare('SELECT type, note, created_at FROM order_events WHERE order_id = ? ORDER BY id').all(order.id);
  res.json({ ...order, events });
});

// Two different lists on purpose. The merchant may *look at* a pending order —
// that is where a payment taken but never finalised lives — but may not *set*
// one: pending is a state the payment flow owns, not a fulfilment step.
const STATUSES = ['paid', 'processing', 'shipped', 'delivered', 'cancelled'];
const FILTERABLE_STATUSES = ['pending', ...STATUSES];

// Responses carry `emailed` so the dashboard can tell the merchant exactly
// whether the customer was notified: 'sent' | 'logged' | 'failed' | 'skipped'.
admin.patch('/api/admin/orders/:id/status', requireAdmin, async (req, res) => {
  const { status } = req.body;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'invalid_status' });
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  // No-op when the status is unchanged — avoids a redundant customer email.
  if (status === order.status) {
    return res.json({ ...parseOrder(order), emailed: 'skipped' });
  }
  db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, order.id);
  addOrderEvent(order.id, 'status_changed', `${order.status} → ${status} by ${req.user.email}`);
  const fresh = parseOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id));
  const mail = await sendStatusUpdate(fresh);
  res.json({ ...fresh, emailed: mail.status, emailError: mail.error });
});

admin.patch('/api/admin/orders/:id/tracking', requireAdmin, async (req, res) => {
  const tracking = String(req.body.tracking_number || '').trim();
  if (!tracking) return res.status(400).json({ error: 'tracking_required' });
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  const carrier = String(req.body.carrier || '').trim() || null;
  // Adding tracking implies the parcel is on its way: promote to shipped and
  // notify the customer automatically.
  const nextStatus = ['paid', 'processing'].includes(order.status) ? 'shipped' : order.status;
  // Saving the same tracking number again (e.g. a double-click) should not
  // re-email the customer.
  if (order.tracking_number === tracking && order.status === nextStatus) {
    return res.json({ ...parseOrder(order), emailed: 'skipped' });
  }
  db.prepare("UPDATE orders SET tracking_number = ?, carrier = ?, status = ?, updated_at = datetime('now') WHERE id = ?")
    .run(tracking, carrier, nextStatus, order.id);
  addOrderEvent(order.id, 'tracking_added', `${tracking}${carrier ? ' (' + carrier + ')' : ''} by ${req.user.email}`);
  const fresh = parseOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id));
  const mail = await sendTrackingUpdate(fresh);
  res.json({ ...fresh, emailed: mail.status, emailError: mail.error });
});

// ---- Products ---------------------------------------------------------

// Data-URI photos are replaced by an image-endpoint URL in responses (see
// imageRef in store.js) so the list stays light; adminProduct centralises that.
// Unlike the public catalog, the admin sees every variant, active or not.
function adminProduct(row) {
  return {
    ...parseProduct(row),
    image_url: imageRef(row),
    decant_image_url: decantImageRef(row),
    variants: variantsFor(row.id),
  };
}

admin.get('/api/admin/products', requireAdmin, (req, res) => {
  // Archived (soft-deleted) products are excluded from management.
  res.json(db.prepare('SELECT * FROM products WHERE archived = 0 ORDER BY is_bundle, id').all().map(adminProduct));
});

// Ensure the slug is unique, appending -2, -3, … when the base is taken. Never
// collides with another product; when editing, ignores the product's own row so
// an unrelated edit doesn't change its URL.
function uniqueSlug(base, excludeId = null) {
  const root = base || 'product';
  let slug = root;
  let n = 1;
  for (;;) {
    const clash = excludeId
      ? db.prepare('SELECT 1 FROM products WHERE slug = ? AND id != ?').get(slug, excludeId)
      : db.prepare('SELECT 1 FROM products WHERE slug = ?').get(slug);
    if (!clash) return slug;
    n += 1;
    slug = `${root}-${n}`;
  }
}

const MAX_PRICE_CENTS = 100_000_00; // $100,000 — a sane upper bound

// A collection's contents: which fragrances and how many of each. The quantity
// has always been rendered on the storefront ("× 2") but was stored unchecked;
// normalise it here so a hand-rolled request cannot write a zero, a fraction or
// the same fragrance twice.
const MAX_BUNDLE_QTY = 12;
function bundleItems(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.reduce((out, item) => {
    const id = Number(item?.product_id);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) return out;
    seen.add(id);
    const qty = Math.round(Number(item?.qty));
    out.push({ product_id: id, qty: Math.max(1, Math.min(MAX_BUNDLE_QTY, Number.isFinite(qty) ? qty : 1)) });
    return out;
  }, []);
}

// Variants are the sale units: explicit type (never parsed from the label),
// own price, stock and availability. Returns a normalised list ready to save.
function variantsPayload(body) {
  const variants = Array.isArray(body.variants) ? body.variants : [];
  if (variants.length === 0) throw new Error('at least one decant or full-bottle variant is required');
  return variants.map((v, i) => {
    const type = v.type === 'decant' ? 'decant' : v.type === 'full_bottle' ? 'full_bottle' : null;
    if (!type) throw new Error('each variant must be a decant or a full bottle');
    const volume = v.volume_ml === null || v.volume_ml === undefined || v.volume_ml === '' ? null : Number(v.volume_ml);
    if (type === 'decant' && (!Number.isFinite(volume) || volume <= 0)) {
      throw new Error('each decant needs its volume in ml');
    }
    const label = String(v.label || '').trim() || (volume ? `${volume} ml` : '');
    if (!label) throw new Error('each variant needs a label');
    // Only a decant carries a volume: it is what matches a perfume to a box's
    // slot size (see boxEligibleProducts). A bottle's size lives in its label,
    // so storing a second number for it only creates one that can disagree —
    // a bottle labelled "50 ml" with volume_ml = 1 was exactly that.
    const volumeOut = type === 'decant' ? volume : null;
    if (!Number.isInteger(v.price_cents) || v.price_cents <= 0) {
      throw new Error('each variant needs a valid price greater than $0');
    }
    if (v.price_cents > MAX_PRICE_CENTS) throw new Error('price is unreasonably high — please check the amount');
    const stock = Number(v.stock);
    if (!Number.isInteger(stock) || stock < 0) throw new Error('variant stock must be zero or a positive whole number');
    return {
      id: Number.isInteger(v.id) ? v.id : null,
      type, label, volume_ml: volumeOut, price_cents: v.price_cents, stock,
      active: v.active === false ? 0 : 1, sort_order: i,
    };
  });
}

// Box configuration: slot count, decant size, fixed package price, duplicate
// rule and the eligible perfume list (empty = every visible perfume).
function boxConfigPayload(body) {
  const c = body.box_config || {};
  const slots = Number(c.slots);
  const ml = Number(c.decant_ml);
  const price = Number(c.price_cents);
  if (!Number.isInteger(slots) || slots < 1 || slots > 24) throw new Error('a box needs between 1 and 24 slots');
  if (!Number.isFinite(ml) || ml <= 0) throw new Error('a box needs its decant size in ml');
  if (!Number.isInteger(price) || price <= 0) throw new Error('a box needs a package price greater than $0');
  if (price > MAX_PRICE_CENTS) throw new Error('price is unreasonably high — please check the amount');
  const eligible = Array.isArray(c.eligible_product_ids)
    ? c.eligible_product_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  return { slots, decant_ml: ml, price_cents: price, allow_duplicates: Boolean(c.allow_duplicates), eligible_product_ids: eligible };
}

function productPayload(body) {
  if (!body.name || !body.slug) throw new Error('name and slug are required');
  const isBox = Boolean(body.is_box);
  const boxConfig = isBox ? boxConfigPayload(body) : null;
  const variants = isBox ? [] : variantsPayload(body);
  const tier = body.price_tier === 'luxury' ? 'luxury' : 'affordable';
  // The legacy `sizes` column stays mirrored (label + price) so anything still
  // reading it — old carts, external consumers — keeps working.
  const sizes = isBox
    ? [{ label: `${boxConfig.slots} × ${boxConfig.decant_ml} ml`, price_cents: boxConfig.price_cents }]
    : variants.map((v) => ({ label: v.label, price_cents: v.price_cents }));
  return {
    payload: {
      slug: String(body.slug).trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
      name: String(body.name).trim(),
      tagline_en: String(body.tagline_en || ''), tagline_es: String(body.tagline_es || ''),
      desc_en: String(body.desc_en || ''), desc_es: String(body.desc_es || ''),
      category: isBox ? 'box' : String(body.category || 'floral'),
      notes_en: JSON.stringify(body.notes_en || {}), notes_es: JSON.stringify(body.notes_es || {}),
      sizes: JSON.stringify(sizes),
      stock: Math.max(0, Number(body.stock) || 0),
      is_bundle: !isBox && body.is_bundle ? 1 : 0,
      bundle_items: JSON.stringify(bundleItems(body.bundle_items)),
      featured: body.featured ? 1 : 0,
      best_seller: body.best_seller ? 1 : 0,
      art: JSON.stringify(body.art || {}),
      image_url: cleanImageUrl(body.image_url),
      decant_image_url: cleanImageUrl(body.decant_image_url),
      price_tier: tier,
      is_box: isBox ? 1 : 0,
      box_config: JSON.stringify(boxConfig || {}),
      gift_decant_qty: giftDecantQty(body, isBox),
    },
    variants,
  };
}

// How many of its own decants this perfume ships free. 0 is a meaningful value
// — it is what removes the promotion — so a missing field means 0, never the
// default; only the one-click switch applies that. Boxes and bundles never
// gift: they have no decant variant of their own to draw from.
function giftDecantQty(body, isBox) {
  if (isBox || body.is_bundle) return 0;
  const raw = body.gift_decant_qty;
  const qty = raw === '' || raw === null || raw === undefined ? 0 : Number(raw);
  if (!Number.isInteger(qty) || qty < 0) throw new Error('free decants must be 0 or a whole number');
  if (qty > MAX_GIFT_DECANT_QTY) throw new Error(`free decants cannot exceed ${MAX_GIFT_DECANT_QTY}`);
  return qty;
}

// What to stash in gift_decant_qty_prev when the quantity moves to `next`.
// Only a fall to zero is worth remembering: while the offer is on, the live
// column already holds the merchant's number.
function nextGiftQtyPrev(row, next) {
  if (next > 0) return row.gift_decant_qty_prev || 0;
  return row.gift_decant_qty > 0 ? row.gift_decant_qty : (row.gift_decant_qty_prev || 0);
}

// Sync the variants list to what the form submitted: update rows it kept (by
// id), insert new ones, delete the ones it removed. Order snapshots keep their
// own copy of name/size/price, so deleting a variant never breaks history.
function saveVariants(productId, variants) {
  const existing = new Set(db.prepare('SELECT id FROM product_variants WHERE product_id = ?').all(productId).map((r) => r.id));
  const kept = new Set();
  const update = db.prepare(`
    UPDATE product_variants SET type=@type, label=@label, volume_ml=@volume_ml, price_cents=@price_cents,
      stock=@stock, active=@active, sort_order=@sort_order WHERE id=@id AND product_id=@product_id
  `);
  const insert = db.prepare(`
    INSERT INTO product_variants (product_id, type, label, volume_ml, price_cents, stock, active, sort_order)
    VALUES (@product_id, @type, @label, @volume_ml, @price_cents, @stock, @active, @sort_order)
  `);
  for (const v of variants) {
    if (v.id && existing.has(v.id)) {
      update.run({ ...v, product_id: productId });
      kept.add(v.id);
    } else {
      const r = insert.run({ ...v, product_id: productId });
      kept.add(Number(r.lastInsertRowid));
    }
  }
  const del = db.prepare('DELETE FROM product_variants WHERE id = ? AND product_id = ?');
  for (const id of existing) if (!kept.has(id)) del.run(id, productId);
}

// Only allow http(s) links and base64 image data URIs (from the upload control),
// so the field can't inject javascript: or other unexpected schemes. Data URIs
// are capped at ~700 KB of characters (~512 KB image) to keep rows sane.
const MAX_DATA_URI = 700_000;
function cleanImageUrl(value) {
  const url = String(value || '').trim();
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url.slice(0, 2000);
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) {
    if (url.length > MAX_DATA_URI) throw new Error('image is too large — please use one under 512 KB');
    return url;
  }
  return '';
}

// The edit form echoes back the image-endpoint URL it was shown (it never sees
// the raw data URI). That echo means "keep the stored image" — resolve it back
// to the existing value; anything else goes through cleanImageUrl as before.
// Works for both the product photo and the decant photo.
function resolveImageUrl(value, productId, path = 'image', column = 'image_url') {
  const m = new RegExp(`^/api/products/(\\d+)/${path}(?:\\?|$)`).exec(String(value || ''));
  if (m && productId != null && Number(m[1]) === Number(productId)) {
    return db.prepare(`SELECT ${column} FROM products WHERE id = ?`).get(productId)?.[column] || '';
  }
  return null; // not an endpoint echo — caller keeps the cleanImageUrl result
}

admin.post('/api/admin/products', requireAdmin, (req, res) => {
  try {
    const { payload, variants } = productPayload(req.body);
    payload.slug = uniqueSlug(payload.slug);
    const create = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO products (slug, name, tagline_en, tagline_es, desc_en, desc_es, category,
          notes_en, notes_es, sizes, stock, is_bundle, bundle_items, featured, best_seller, active, art,
          image_url, decant_image_url, price_tier, is_box, box_config, gift_decant_qty)
        VALUES (@slug, @name, @tagline_en, @tagline_es, @desc_en, @desc_es, @category,
          @notes_en, @notes_es, @sizes, @stock, @is_bundle, @bundle_items, @featured, @best_seller, 1, @art,
          @image_url, @decant_image_url, @price_tier, @is_box, @box_config, @gift_decant_qty)
      `).run(payload);
      const id = Number(result.lastInsertRowid);
      saveVariants(id, variants);
      return id;
    });
    const id = create();
    res.json(adminProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

admin.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const { payload, variants } = productPayload(req.body);
    payload.slug = uniqueSlug(payload.slug, id);
    const keptImage = resolveImageUrl(req.body.image_url, id, 'image', 'image_url');
    if (keptImage !== null) payload.image_url = keptImage;
    const keptDecant = resolveImageUrl(req.body.decant_image_url, id, 'decant-image', 'decant_image_url');
    if (keptDecant !== null) payload.decant_image_url = keptDecant;
    const existing = db.prepare('SELECT gift_decant_qty, gift_decant_qty_prev FROM products WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'not_found' });
    // Typing 0 in the form is the same off-switch as the list's toggle, so it
    // remembers the outgoing quantity the same way. Always derived from the
    // stored row, never from the request body.
    payload.gift_decant_qty_prev = nextGiftQtyPrev(existing, payload.gift_decant_qty);
    const save = db.transaction(() => {
      const result = db.prepare(`
        UPDATE products SET slug=@slug, name=@name, tagline_en=@tagline_en, tagline_es=@tagline_es,
          desc_en=@desc_en, desc_es=@desc_es, category=@category, notes_en=@notes_en, notes_es=@notes_es,
          sizes=@sizes, stock=@stock, is_bundle=@is_bundle, bundle_items=@bundle_items,
          featured=@featured, best_seller=@best_seller, art=@art, image_url=@image_url,
          decant_image_url=@decant_image_url, price_tier=@price_tier, is_box=@is_box, box_config=@box_config,
          gift_decant_qty=@gift_decant_qty, gift_decant_qty_prev=@gift_decant_qty_prev
        WHERE id=@id
      `).run({ ...payload, id });
      if (result.changes === 0) return false;
      saveVariants(id, variants);
      return true;
    });
    if (!save()) return res.status(404).json({ error: 'not_found' });
    res.json(adminProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Remove or restore the free-decant offer in one click, without opening the
// edit form. Removing keeps every decant variant on sale — only the "ships free
// with the bottle" promise goes away.
admin.patch('/api/admin/products/:id/gift-decant', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!product || product.archived) return res.status(404).json({ error: 'not_found' });
  if (product.is_box) return res.status(400).json({ error: 'a box cannot include free decants' });
  if (product.is_bundle) return res.status(400).json({ error: 'a bundle cannot include free decants' });

  const enabled = !!req.body.enabled;
  // The promise needs a decant variant to draw from; the form is where a
  // perfume gets one, so there is nothing sensible to switch on without it.
  const decant = db.prepare(
    "SELECT id FROM product_variants WHERE product_id = ? AND type = 'decant' AND active = 1 LIMIT 1"
  ).get(id);
  if (enabled && !decant) return res.status(400).json({ error: 'no_decant' });

  // Restore whatever is already set, else the remembered number, else the
  // default — clamped, since a remembered value predates any later lowering.
  const qty = enabled
    ? Math.min(MAX_GIFT_DECANT_QTY, product.gift_decant_qty || product.gift_decant_qty_prev || DEFAULT_GIFT_DECANT_QTY)
    : 0;
  db.prepare('UPDATE products SET gift_decant_qty = ?, gift_decant_qty_prev = ? WHERE id = ?')
    .run(qty, nextGiftQtyPrev(product, qty), id);
  res.json(adminProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id)));
});

admin.patch('/api/admin/products/:id/active', requireAdmin, (req, res) => {
  const result = db.prepare('UPDATE products SET active = ? WHERE id = ?')
    .run(req.body.active ? 1 : 0, req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'not_found' });
  res.json(adminProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id)));
});

// Soft-delete (archive): the row is kept so historical orders — which store an
// items snapshot anyway — and any bundle references remain intact. Archiving
// also hides it from the storefront (active = 0).
admin.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const result = db.prepare('UPDATE products SET archived = 1, active = 0 WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});

// ---- Promo codes ------------------------------------------------------

admin.get('/api/admin/promos', requireAdmin, (req, res) => {
  res.json(db.prepare('SELECT * FROM promo_codes ORDER BY id').all());
});

// Shared validation for create + edit. `value` is percent points (1–100) or a
// fixed amount already in cents (converted client-side, mirroring the form).
function promoFields(body) {
  const code = String(body.code || '').trim().toUpperCase();
  const kind = body.kind === 'fixed' ? 'fixed' : 'percent';
  const value = Number(body.value);
  if (!code || !/^[A-Z0-9-]{2,32}$/.test(code)) throw new Error('code must be 2–32 letters, numbers or hyphens');
  // `value` is percent points (1–100) or a fixed amount in cents. Reject NaN,
  // non-integers, zero and negatives — no silent coercion of malformed input.
  if (!Number.isInteger(value) || value <= 0) throw new Error('discount must be a positive amount');
  if (kind === 'percent' && value > 100) throw new Error('percentage discount cannot exceed 100%');
  if (kind === 'fixed' && value > 100_000_00) throw new Error('discount is unreasonably high');
  // Minimum subtotal (cents): zero is allowed (no minimum), negatives/NaN are not.
  const min = Number(body.min_subtotal_cents);
  if (!Number.isInteger(min) || min < 0) throw new Error('minimum subtotal must be zero or a positive amount');
  let maxUses = null;
  if (body.max_uses !== null && body.max_uses !== undefined && body.max_uses !== '') {
    maxUses = Number(body.max_uses);
    if (!Number.isInteger(maxUses) || maxUses < 1) throw new Error('max uses must be a positive whole number');
  }
  return { code, kind, value, min_subtotal_cents: min, max_uses: maxUses, expires_at: body.expires_at || null };
}

admin.post('/api/admin/promos', requireAdmin, (req, res) => {
  let f;
  try { f = promoFields(req.body); } catch (err) { return res.status(400).json({ error: err.message }); }
  if (db.prepare('SELECT 1 FROM promo_codes WHERE code = ?').get(f.code)) {
    return res.status(409).json({ error: 'A promo code with this name already exists.' });
  }
  const result = db.prepare(`
    INSERT INTO promo_codes (code, kind, value, min_subtotal_cents, max_uses, active, expires_at)
    VALUES (@code, @kind, @value, @min_subtotal_cents, @max_uses, 1, @expires_at)
  `).run(f);
  res.json(db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(result.lastInsertRowid));
});

// Edit an existing promo. Past orders store the promo code as plain text, so
// editing a promo never mutates historical order records — their discount and
// code label stay exactly as they were at purchase time. `uses` is preserved.
admin.put('/api/admin/promos/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'not_found' });
  let f;
  try { f = promoFields(req.body); } catch (err) { return res.status(400).json({ error: err.message }); }
  const clash = db.prepare('SELECT 1 FROM promo_codes WHERE code = ? AND id != ?').get(f.code, existing.id);
  if (clash) return res.status(409).json({ error: 'A promo code with this name already exists.' });
  db.prepare(`
    UPDATE promo_codes SET code=@code, kind=@kind, value=@value, min_subtotal_cents=@min_subtotal_cents,
      max_uses=@max_uses, expires_at=@expires_at, active=@active WHERE id=@id
  `).run({ ...f, active: req.body.active ? 1 : 0, id: existing.id });
  res.json(db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(existing.id));
});

admin.patch('/api/admin/promos/:id/active', requireAdmin, (req, res) => {
  const result = db.prepare('UPDATE promo_codes SET active = ? WHERE id = ?')
    .run(req.body.active ? 1 : 0, req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'not_found' });
  res.json(db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(req.params.id));
});

admin.delete('/api/admin/promos/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM promo_codes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
