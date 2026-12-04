import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './env.js';

const dbPath = process.env.DB_PATH || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'store.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tagline_en TEXT NOT NULL DEFAULT '',
  tagline_es TEXT NOT NULL DEFAULT '',
  desc_en TEXT NOT NULL DEFAULT '',
  desc_es TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'floral',
  notes_en TEXT NOT NULL DEFAULT '{}',
  notes_es TEXT NOT NULL DEFAULT '{}',
  sizes TEXT NOT NULL DEFAULT '[]',
  stock INTEGER NOT NULL DEFAULT 0,
  is_bundle INTEGER NOT NULL DEFAULT 0,
  bundle_items TEXT NOT NULL DEFAULT '[]',
  featured INTEGER NOT NULL DEFAULT 0,
  best_seller INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  art TEXT NOT NULL DEFAULT '{}',
  image_url TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- First-class product variants: a perfume can sell 5/10 ml decants and one or
-- more full-bottle sizes side by side, each with its own price, stock and
-- availability. The type is stored explicitly — never inferred from the label.
CREATE TABLE IF NOT EXISTS product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('decant','full_bottle')),
  label TEXT NOT NULL,
  volume_ml REAL,
  price_cents INTEGER NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_product_variants_product_id ON product_variants(product_id);

CREATE TABLE IF NOT EXISTS promo_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('percent','fixed')),
  value INTEGER NOT NULL,
  min_subtotal_cents INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin')),
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  email_verified INTEGER NOT NULL DEFAULT 0,
  phone TEXT NOT NULL DEFAULT '',
  default_shipping TEXT NOT NULL DEFAULT '{}',
  default_billing TEXT NOT NULL DEFAULT '{}',
  twofa_enabled INTEGER NOT NULL DEFAULT 0,
  password_source TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  ship_address TEXT NOT NULL DEFAULT '{}',
  locale TEXT NOT NULL DEFAULT 'en',
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  items TEXT NOT NULL DEFAULT '[]',
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  promo_code TEXT,
  shipping_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','processing','shipped','delivered','cancelled')),
  payment_intent_id TEXT,
  payment_mode TEXT NOT NULL DEFAULT 'stripe',
  tracking_number TEXT,
  carrier TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS email_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Email 2FA one-time login codes (hashed, expiring, single-use, attempt-capped).
CREATE TABLE IF NOT EXISTS login_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_login_codes_active ON login_codes(user_id) WHERE used = 0;
`);

// Lightweight migrations for columns added after the initial schema shipped.
// ALTER TABLE ADD COLUMN is a no-op-safe idempotent pattern via a guard.
// Returns true when the column was actually added, so callers can backfill.
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}
ensureColumn('orders', 'carrier', 'TEXT');
ensureColumn('products', 'image_url', "TEXT NOT NULL DEFAULT ''");
ensureColumn('products', 'archived', 'INTEGER NOT NULL DEFAULT 0');
// Grandfather any pre-existing customers as verified so this feature does not
// lock out accounts created before email verification existed.
if (ensureColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0')) {
  db.prepare('UPDATE users SET email_verified = 1').run();
}
// Profile + 2FA columns (added after initial schema).
ensureColumn('users', 'phone', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'default_shipping', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('users', 'default_billing', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('users', 'twofa_enabled', 'INTEGER NOT NULL DEFAULT 0');
// password_source distinguishes an admin password managed by env ('env') from
// one the account changed in-app ('user'); pre-existing rows are treated as
// user-managed so their passwords are never clobbered on startup.
ensureColumn('users', 'password_source', "TEXT NOT NULL DEFAULT 'user'");

// --- Decant repositioning (2026-07) -----------------------------------------
// price_tier is admin-controlled ('affordable' | 'luxury') and never inferred
// from the price. decant_image_url holds an optional photo of the perfume with
// a decant vial (same http(s)/data-URI rules as image_url). is_box/box_config
// turn a product row into a build-your-own decant box:
//   box_config = { slots, decant_ml, price_cents, allow_duplicates,
//                  eligible_product_ids: [] }   (empty list = every perfume)
ensureColumn('products', 'price_tier', "TEXT NOT NULL DEFAULT 'affordable'");
ensureColumn('products', 'decant_image_url', "TEXT NOT NULL DEFAULT ''");
const firstBoxMigration = ensureColumn('products', 'is_box', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('products', 'box_config', "TEXT NOT NULL DEFAULT '{}'");
// An earlier iteration created price_tier with a '' default; the tier is a
// two-value admin choice, so normalise anything unset to 'affordable'.
db.prepare("UPDATE products SET price_tier = 'affordable' WHERE price_tier NOT IN ('affordable','luxury')").run();

// How many of its own decants a perfume ships free with every bottle. The gift
// used to be hard-coded (the first two decant variants, one set per order), so
// the merchant could neither change it nor switch it off. Now it is a per
// product setting and 0 is what removes the promotion.
//
// gift_decant_qty_prev is bookkeeping for the admin's one-click switch: the
// quantity is its own on/off control, so turning the offer off would otherwise
// forget a merchant who ships 4 rather than the default 2. It holds the
// outgoing number and is never part of the public catalog.
//
// The migration that introduces the column switches the promotion on for every
// existing perfume, so a live catalog keeps the behaviour it had before.
export const DEFAULT_GIFT_DECANT_QTY = 2;
export const MAX_GIFT_DECANT_QTY = 12;
if (ensureColumn('products', 'gift_decant_qty', 'INTEGER NOT NULL DEFAULT 0')) {
  db.prepare('UPDATE products SET gift_decant_qty = ? WHERE is_box = 0 AND is_bundle = 0')
    .run(DEFAULT_GIFT_DECANT_QTY);
}
ensureColumn('products', 'gift_decant_qty_prev', 'INTEGER NOT NULL DEFAULT 0');

// One-time conversion, only on the startup that introduces is_box: the seeded
// "Discovery Collection" bundle (five fixed 10 ml minis) becomes the first
// configurable decant box. Same row — id, slug, price and order history are
// untouched; its former fixed contents become the eligible-perfume list.
if (firstBoxMigration) {
  const disco = db.prepare("SELECT * FROM products WHERE slug = 'discovery-collection' AND is_bundle = 1").get();
  if (disco) {
    let price = 12900;
    let eligible = [];
    try { price = JSON.parse(disco.sizes)[0]?.price_cents ?? price; } catch { /* keep default */ }
    try { eligible = JSON.parse(disco.bundle_items).map((b) => b.product_id).filter(Boolean); } catch { /* keep [] */ }
    db.prepare(`
      UPDATE products SET is_box = 1, is_bundle = 0, category = 'box', box_config = ? WHERE id = ?
    `).run(JSON.stringify({ slots: 5, decant_ml: 10, price_cents: price, allow_duplicates: true, eligible_product_ids: eligible }), disco.id);
    console.log('[db] Migrated "The Discovery Collection" into a configurable 5 × 10 ml decant box.');
  }
}

// Backfill: every pre-variant product's sizes become full_bottle variants (each
// seeded with the product's stock). Idempotent — only products that still have
// zero variants are touched, so admin-managed variants are never overwritten.
// Boxes are skipped (their price lives in box_config, stock on the product).
{
  const insertVariant = db.prepare(`
    INSERT INTO product_variants (product_id, type, label, volume_ml, price_cents, stock, active, sort_order)
    VALUES (?, 'full_bottle', ?, NULL, ?, ?, 1, ?)
  `);
  const rows = db.prepare(`
    SELECT p.* FROM products p
    WHERE p.is_box = 0 AND NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id)
  `).all();
  const backfill = db.transaction(() => {
    let n = 0;
    for (const p of rows) {
      let sizes = [];
      try { sizes = JSON.parse(p.sizes); } catch { sizes = []; }
      sizes.forEach((s, i) => {
        if (s && s.label && Number.isInteger(s.price_cents)) {
          insertVariant.run(p.id, s.label, s.price_cents, p.stock, i);
          n += 1;
        }
      });
    }
    return n;
  });
  const created = backfill();
  if (created > 0) console.log(`[db] Backfilled ${created} full-bottle variants from legacy product sizes.`);
}

export function addOrderEvent(orderId, type, note = '') {
  db.prepare('INSERT INTO order_events (order_id, type, note) VALUES (?, ?, ?)').run(orderId, type, note);
}

// Tolerant JSON parse: a single malformed cell (bad migration, hand-edited row)
// degrades to a safe default instead of throwing a 500 for the whole request.
function safeParse(value, fallback, context) {
  try {
    return JSON.parse(value);
  } catch {
    console.error(`[db] Malformed JSON in ${context}; using default. Value: ${String(value).slice(0, 80)}`);
    return fallback;
  }
}

// Canonical box_config shape, tolerant of the earlier iteration's field names
// (decant_size_ml, and the package price living only in sizes[0]).
function normalizeBoxConfig(raw, sizes) {
  const c = raw || {};
  return {
    slots: Number(c.slots) || 0,
    decant_ml: Number(c.decant_ml ?? c.decant_size_ml) || 0,
    price_cents: Number(c.price_cents) || Number(sizes?.[0]?.price_cents) || 0,
    allow_duplicates: Boolean(c.allow_duplicates),
    eligible_product_ids: Array.isArray(c.eligible_product_ids) ? c.eligible_product_ids.map(Number).filter(Boolean) : [],
  };
}

export function parseProduct(row) {
  if (!row) return null;
  const sizes = safeParse(row.sizes, [], `product ${row.id} sizes`);
  return {
    ...row,
    notes_en: safeParse(row.notes_en, {}, `product ${row.id} notes_en`),
    notes_es: safeParse(row.notes_es, {}, `product ${row.id} notes_es`),
    sizes,
    bundle_items: safeParse(row.bundle_items, [], `product ${row.id} bundle_items`),
    art: safeParse(row.art, {}, `product ${row.id} art`),
    box_config: row.is_box
      ? normalizeBoxConfig(safeParse(row.box_config ?? '{}', {}, `product ${row.id} box_config`), sizes)
      : {},
    is_bundle: Boolean(row.is_bundle),
    is_box: Boolean(row.is_box),
    featured: Boolean(row.featured),
    best_seller: Boolean(row.best_seller),
    active: Boolean(row.active),
    archived: Boolean(row.archived),
  };
}

export function parseVariant(row) {
  if (!row) return null;
  return { ...row, active: Boolean(row.active) };
}

export function variantsFor(productId) {
  return db.prepare('SELECT * FROM product_variants WHERE product_id = ? ORDER BY sort_order, id')
    .all(productId).map(parseVariant);
}

export function parseOrder(row) {
  if (!row) return null;
  // Item lines are snapshots and never mutated, but an earlier iteration
  // stored box picks under `box_selections` — surface both as `selections`
  // so every renderer (UI + emails) sees one shape.
  const items = safeParse(row.items, [], `order ${row.id} items`).map((i) => {
    const selections = Array.isArray(i.selections) ? i.selections
      : Array.isArray(i.box_selections) ? i.box_selections : null;
    return selections ? { ...i, selections, is_box: true } : i;
  });
  return {
    ...row,
    ship_address: safeParse(row.ship_address, {}, `order ${row.id} ship_address`),
    items,
    marketing_opt_in: Boolean(row.marketing_opt_in),
  };
}

// ---------------------------------------------------------------------------
// Admin account: created or updated from env on every startup. A rotation of
// ADMIN_PASSWORD in .env still takes effect on restart UNLESS the admin has
// changed their password in-app (password_source = 'user'), in which case their
// chosen password is preserved.
const adminHash = bcrypt.hashSync(config.adminPassword, 12);
db.prepare(`
  INSERT INTO users (email, password_hash, name, role, email_verified, password_source)
  VALUES (?, ?, 'Chicago Sport', 'admin', 1, 'env')
  ON CONFLICT(email) DO UPDATE SET
    role = 'admin',
    email_verified = 1,
    password_hash = CASE WHEN password_source = 'env' THEN excluded.password_hash ELSE password_hash END
`).run(config.adminEmail.toLowerCase(), adminHash);

// ---------------------------------------------------------------------------
