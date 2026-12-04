// Shared helpers for the variant-aware catalog. Variants carry an explicit
// type ('decant' | 'full_bottle'); nothing here ever parses a size label.

// Every product's sale units, tolerant of pre-variant API payloads: a product
// that never gained variants still sells through its legacy sizes (product-
// level stock), synthesised here as pseudo-variants without ids.
export function productVariants(p) {
  if (Array.isArray(p.variants) && p.variants.length > 0) return p.variants;
  return (p.sizes || []).map((s) => ({
    id: null, type: 'full_bottle', label: s.label, volume_ml: null,
    price_cents: s.price_cents, stock: p.stock,
  }));
}

export const decantVariants = (p) => productVariants(p).filter((v) => v.type === 'decant');
export const bottleVariants = (p) => productVariants(p).filter((v) => v.type === 'full_bottle');
export const hasDecants = (p) => !p.is_box && decantVariants(p).length > 0;

const minCents = (list) => (list.length ? Math.min(...list.map((v) => v.price_cents)) : null);
export const decantFromCents = (p) => minCents(decantVariants(p));
export const bottleFromCents = (p) => minCents(bottleVariants(p));

// Headline price for cards/hero: a box shows its fixed package price; a
// decant-enabled perfume leads with its cheapest decant; bottles otherwise.
export function displayFromCents(p) {
  if (p.is_box) return p.box?.price_cents ?? minCents(productVariants(p)) ?? 0;
  return decantFromCents(p) ?? bottleFromCents(p) ?? 0;
}

// True when every sale unit is gone (boxes use package stock).
export function isOutOfStock(p) {
  if (p.is_box) return p.stock === 0;
  const vs = productVariants(p);
  return vs.length === 0 || vs.every((v) => v.stock === 0);
}

// Storefront sections/filters. A "perfume" here is a single fragrance (not a
// box, not a legacy multi-bottle collection).
const isPerfume = (p) => !p.is_box && !p.is_bundle;
// There is no "affordable" listing: a house does not sell a cheap shelf. What
// is left is a single mark — a perfume is either distinguished as luxury or it
// is simply one of the fragrances. An old /shop?format=affordable link falls
// back to the full catalog, because FORMATS no longer recognises it.
export const FORMATS = ['boxes', 'decants', 'luxury'];
export function matchesFormat(p, format) {
  switch (format) {
    case 'boxes': return Boolean(p.is_box);
    case 'decants': return hasDecants(p) && isPerfume(p);
    case 'luxury': return isPerfume(p) && p.price_tier === 'luxury' && bottleVariants(p).length > 0;
    default: return true;
  }
}
