import { Router } from 'express';
import crypto from 'node:crypto';
import { db, parseProduct, variantsFor } from '../db.js';
import { config, stripeEnabled } from '../env.js';

export const store = Router();

// Uploaded photos are stored as base64 data URIs in the products row. Sending
// that blob inline would bloat every catalog response (up to ~700 KB per
// product), so API responses replace it with a stable image URL served by the
// endpoint below. The ?v= content hash makes the URL change when the image
// does, so it can be cached immutably. External http(s) links pass through.
function hashedRef(row, column, path) {
  const url = row[column] || '';
  if (!url.startsWith('data:')) return url;
  const v = crypto.createHash('sha1').update(url).digest('hex').slice(0, 8);
  return `/api/products/${row.id}/${path}?v=${v}`;
}
export const imageRef = (row) => hashedRef(row, 'image_url', 'image');
export const decantImageRef = (row) => hashedRef(row, 'decant_image_url', 'decant-image');

// Public variant shape: only active variants are offered for sale; stock is
// included so the UI can flag low/out-of-stock per variant.
function publicVariants(productId) {
  return variantsFor(productId)
    .filter((v) => v.active)
    .map(({ id, type, label, volume_ml, price_cents, stock }) => ({ id, type, label, volume_ml, price_cents, stock }));
}

// Box summary safe for catalog responses (the eligible-id list stays private;
// the detail endpoint resolves it to real products instead).
function boxSummary(p) {
  if (!p.is_box) return null;
  const c = p.box_config || {};
  return {
    slots: Number(c.slots) || 0,
    decant_ml: Number(c.decant_ml) || 0,
    price_cents: Number(c.price_cents) || 0,
    allow_duplicates: Boolean(c.allow_duplicates),
  };
}

function publicProduct(row) {
  const p = parseProduct(row);
  // Bundles reference their component perfumes by id; resolve to names/slugs for display.
  const contents = p.bundle_items.map(({ product_id, qty }) => {
    const item = db.prepare('SELECT name, slug FROM products WHERE id = ?').get(product_id);
    return item ? { ...item, qty } : null;
  }).filter(Boolean);
  // gift_decant_qty_prev is admin bookkeeping (the quantity to restore when the
  // offer is switched back on) and has no business in the public catalog.
  const { box_config, gift_decant_qty_prev, ...rest } = p;
  const variants = publicVariants(p.id);
  return {
    ...rest,
    image_url: imageRef(row),
    decant_image_url: decantImageRef(row),
    bundle_contents: contents,
    variants,
    // The storefront promise stands only when the merchant set a quantity *and*
    // a decant variant is actually on sale to draw it from — the same pair of
    // conditions the checkout applies, so the page can never promise a gift the
    // order would not include.
    gift_decant: p.gift_decant_qty > 0 && variants.some((v) => v.type === 'decant')
      ? { qty: p.gift_decant_qty }
      : null,
    box: boxSummary(p),
  };
}

// Perfumes a box offers for its slots. An empty eligible_product_ids list means
// "every visible perfume". A perfume that has a decant variant of the box's
// size must have it active and in stock to be selectable; a perfume without
// one is always selectable (its decants are poured per-box by the seller).
export function boxEligibleProducts(boxProduct) {
  const cfg = boxProduct.box_config || {};
  const wanted = Array.isArray(cfg.eligible_product_ids) && cfg.eligible_product_ids.length > 0
    ? new Set(cfg.eligible_product_ids.map(Number)) : null;
  const rows = db.prepare(
    'SELECT * FROM products WHERE active = 1 AND archived = 0 AND is_bundle = 0 AND is_box = 0 ORDER BY featured DESC, best_seller DESC, id'
  ).all();
  const findDecant = db.prepare(
    "SELECT id, stock, active FROM product_variants WHERE product_id = ? AND type = 'decant' AND volume_ml = ? ORDER BY id LIMIT 1"
  );
  return rows
    .filter((r) => !wanted || wanted.has(r.id))
    .map((r) => {
      const p = parseProduct(r);
      const decant = findDecant.get(r.id, Number(cfg.decant_ml) || 0) || null;
      return {
        id: p.id, slug: p.slug, name: p.name, category: p.category,
        tagline_en: p.tagline_en, tagline_es: p.tagline_es,
        notes_en: p.notes_en, notes_es: p.notes_es,
        art: p.art, image_url: imageRef(r), decant_image_url: decantImageRef(r),
        // Checkout uses the variant for stock accounting; the builder UI uses
        // `selectable` to grey out perfumes whose decant just sold out.
        decant_variant: decant ? { id: decant.id, active: Boolean(decant.active), stock: decant.stock } : null,
        selectable: !decant || (Boolean(decant.active) && decant.stock > 0),
      };
    });
}

store.get('/api/config', (req, res) => {
  res.json({
    stripeEnabled,
    publishableKey: config.stripePublishableKey || null,
    freeShippingThresholdCents: 15000,
    shippingCents: 900,
  });
});

store.get('/api/products', (req, res) => {
  const rows = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY is_box DESC, featured DESC, best_seller DESC, id').all();
  res.json(rows.map(publicProduct));
});

store.get('/api/products/:slug', (req, res) => {
  const row = db.prepare('SELECT * FROM products WHERE slug = ? AND active = 1').get(req.params.slug);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const product = publicProduct(row);
  // The box builder needs the resolved eligible-perfume list; only the detail
  // endpoint carries it so catalog responses stay light.
  if (product.is_box) product.box_eligible = boxEligibleProducts(parseProduct(row));
  res.json(product);
});

// Serves an uploaded (data-URI) product photo as a real image response. Not
// gated on `active`: hidden products still show their photo in the admin list,
// and a cart line may reference a product hidden after it was added — a plain
// product photo is not sensitive. Cached immutably; imageRef()'s ?v= hash
// changes whenever the image does.
function serveDataUriImage(res, value) {
  const m = /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i.exec(value || '');
  if (!m) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Content-Type', m[1].toLowerCase());
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(Buffer.from(m[2], 'base64'));
}

store.get('/api/products/:id/image', (req, res) => {
  const row = db.prepare('SELECT image_url FROM products WHERE id = ?').get(Number(req.params.id));
  serveDataUriImage(res, row?.image_url);
});

// Same contract for the optional decant photo (perfume + decant vial).
store.get('/api/products/:id/decant-image', (req, res) => {
  const row = db.prepare('SELECT decant_image_url FROM products WHERE id = ?').get(Number(req.params.id));
  serveDataUriImage(res, row?.decant_image_url);
});

// A date-only expiry (YYYY-MM-DD from the admin date picker) means "valid
// through the end of that day", not midnight UTC — otherwise a promo set to
// expire today would stop working at 00:00 UTC, a day early for most sellers.
function promoExpired(expiresAt) {
  const boundary = /^\d{4}-\d{2}-\d{2}$/.test(expiresAt) ? `${expiresAt}T23:59:59.999Z` : expiresAt;
  return new Date(boundary) < new Date();
}

export function computePromoDiscount(promo, subtotalCents) {
  if (!promo || !promo.active) return null;
  if (promo.expires_at && promoExpired(promo.expires_at)) return null;
  if (promo.max_uses != null && promo.uses >= promo.max_uses) return null;
  if (subtotalCents < promo.min_subtotal_cents) return null;
  const discount = promo.kind === 'percent'
    ? Math.round((subtotalCents * promo.value) / 100)
    : Math.min(promo.value, subtotalCents);
  return discount;
}

store.post('/api/promo/validate', (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  const subtotal = Number(req.body.subtotal_cents) || 0;
  const promo = db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(code);
  const discount = computePromoDiscount(promo, subtotal);
  if (discount == null) {
    const reason = promo && subtotal < promo.min_subtotal_cents ? 'min_subtotal' : 'invalid';
    return res.json({ valid: false, reason, min_subtotal_cents: promo?.min_subtotal_cents });
  }
  res.json({ valid: true, code, kind: promo.kind, value: promo.value, discount_cents: discount });
});
