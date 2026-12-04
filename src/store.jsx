import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { translations } from './i18n.js';
import { api } from './api.js';

// App-wide state: language (resolved to `t`), cart (persisted), applied promo,
// and the server's payment configuration.

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [lang, setLang] = useState(() => localStorage.getItem('ls_lang') || 'en');
  const [cart, setCart] = useState(() => {
    try {
      const lines = JSON.parse(localStorage.getItem('ls_cart')) || [];
      // Normalise lines persisted by earlier versions: box selections may be
      // stored as `box_selections`, and pre-variant lines have no variant_id
      // (checkout still resolves those by size label).
      return lines.map((l) => (Array.isArray(l.box_selections) && !l.selections
        ? { ...l, selections: l.box_selections, is_box: true }
        : l));
    } catch { return []; }
  });
  const [promo, setPromo] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ls_promo')); } catch { return null; }
  });
  const [config, setConfig] = useState({ stripeEnabled: false, publishableKey: null, freeShippingThresholdCents: 15000, shippingCents: 900 });

  useEffect(() => { localStorage.setItem('ls_lang', lang); document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { localStorage.setItem('ls_cart', JSON.stringify(cart)); }, [cart]);
  useEffect(() => {
    if (promo) localStorage.setItem('ls_promo', JSON.stringify(promo));
    else localStorage.removeItem('ls_promo');
  }, [promo]);
  useEffect(() => { api.get('/api/config').then(setConfig).catch(() => {}); }, []);

  const t = translations[lang];

  const value = useMemo(() => {
    // `variant` is a real product variant (decant or full bottle); legacy
    // pseudo-variants without an id still work — checkout resolves them by
    // size label server-side.
    const addToCart = (product, variant, qty) => {
      setCart((prev) => {
        const key = variant.id != null ? `${product.id}:v${variant.id}` : `${product.id}:${variant.label}`;
        const existing = prev.find((l) => l.key === key);
        if (existing) {
          return prev.map((l) => (l.key === key ? { ...l, qty: Math.min(20, l.qty + qty) } : l));
        }
        return [...prev, {
          key,
          product_id: product.id,
          variant_id: variant.id ?? null,
          slug: product.slug,
          name: product.name,
          is_bundle: product.is_bundle,
          art: product.art,
          image_url: product.image_url || '',
          size: variant.label,
          kind: variant.type || 'full_bottle',
          unit_cents: variant.price_cents,
          qty,
        }];
      });
    };
    // `giftQty` is how many decants each bottle ships with — the merchant's
    // setting, carried from the product page. These cart lines are a preview
    // only: the checkout drops every is_gift line the browser sends and
    // recomputes the gift from the database, so a stale cart self-corrects.
    const addPerfumeWithGifts = (product, bottleVariant, giftDecants, qty, giftQty = 2) => {
      setCart((prev) => {
        const parentKey = `${product.id}:v${bottleVariant.id}`;
        const next = [...prev];
        const existing = next.find((l) => l.key === parentKey);
        if (existing) {
          existing.qty = Math.min(20, existing.qty + qty);
        } else {
          next.push({
            key: parentKey,
            product_id: product.id,
            variant_id: bottleVariant.id,
            slug: product.slug,
            name: product.name,
            is_bundle: product.is_bundle,
            art: product.art,
            image_url: product.image_url || '',
            size: bottleVariant.label,
            kind: bottleVariant.type || 'full_bottle',
            unit_cents: bottleVariant.price_cents,
            qty,
          });
        }
        // One merged line per decant, scaled by how many bottles are going in —
        // the same shape the server produces, so the preview matches the order.
        // A stable key (no timestamp) lets a second click add to the existing
        // line instead of stacking duplicates.
        giftDecants.forEach((giftVariant) => {
          const giftKey = `gift:${product.id}:v${giftVariant.id}:${parentKey}`;
          const already = next.find((l) => l.key === giftKey);
          const units = Math.min(40, giftQty * (existing ? existing.qty : qty));
          if (already) { already.qty = units; return; }
          next.push({
            key: giftKey,
            is_gift: true,
            gift_parent_key: parentKey,
            product_id: product.id,
            variant_id: giftVariant.id,
            slug: product.slug,
            name: product.name,
            art: product.art,
            image_url: product.image_url || '',
            size: giftVariant.label,
            kind: 'decant',
            unit_cents: 0,
            qty: units,
            // How many ship per bottle, so changing the parent's quantity can
            // recompute this line without going back to the catalog.
            gift_per_unit: giftQty,
          });
        });
        return next;
      });
    };
    // A completed build-your-own box. Identical configurations merge into one
    // line; different fragrance picks stay separate (the key encodes the
    // sorted selection ids, duplicates included).
    const addBoxToCart = (product, selections) => {
      setCart((prev) => {
        const ids = selections.map((s) => s.product_id);
        const key = `box:${product.id}:${[...ids].sort((a, b) => a - b).join('-')}`;
        const existing = prev.find((l) => l.key === key);
        if (existing) {
          return prev.map((l) => (l.key === key ? { ...l, qty: Math.min(20, l.qty + 1) } : l));
        }
        return [...prev, {
          key,
          product_id: product.id,
          slug: product.slug,
          name: product.name,
          is_box: true,
          art: product.art,
          image_url: product.image_url || '',
          size: `${product.box.slots} × ${product.box.decant_ml} ml`,
          unit_cents: product.box.price_cents,
          selections: selections.map((s) => ({ product_id: s.product_id, name: s.name, slug: s.slug })),
          qty: 1,
        }];
      });
    };
    const setQty = (key, qty) => {
      setCart((prev) => {
        const line = prev.find((l) => l.key === key);
        if (line && line.is_gift) return prev;
        if (qty <= 0) return prev.filter((l) => l.key !== key && l.gift_parent_key !== key);
        const next = Math.min(20, qty);
        // The gift is per bottle, so it follows the parent's quantity. Without
        // this the cart showed 2 decants for 3 bottles while the order shipped 6.
        return prev.map((l) => {
          if (l.key === key) return { ...l, qty: next };
          if (l.gift_parent_key === key && l.gift_per_unit) {
            return { ...l, qty: Math.min(40, l.gift_per_unit * next) };
          }
          return l;
        });
      });
    };
    // Remove a line and hand it back so the UI can offer an Undo that restores
    // it exactly (same options and quantity) at its original position.
    const removeLine = (key) => {
      const index = cart.findIndex((l) => l.key === key);
      const line = index >= 0 ? cart[index] : null;
      if (line) {
        line._removedGifts = cart.filter((l) => l.gift_parent_key === key);
        setCart((prev) => prev.filter((l) => l.key !== key && l.gift_parent_key !== key));
      }
      return { line, index };
    };
    const restoreLine = (line, index) => {
      setCart((prev) => {
        if (!line || prev.some((l) => l.key === line.key)) return prev;
        const next = [...prev];
        next.splice(Math.min(Math.max(0, index), next.length), 0, line);
        if (line._removedGifts) {
          next.push(...line._removedGifts);
        }
        return next;
      });
    };
    const clearCart = () => { setCart([]); setPromo(null); };
    const subtotalCents = cart.reduce((sum, l) => sum + l.unit_cents * l.qty, 0);
    const discountCents = promo ? Math.min(
      promo.kind === 'percent' ? Math.round((subtotalCents * promo.value) / 100) : promo.value,
      subtotalCents
    ) : 0;
    const shippingCents = cart.length === 0 || subtotalCents - discountCents >= config.freeShippingThresholdCents
      ? 0 : config.shippingCents;
    return {
      lang, setLang, t,
      cart, addToCart, addPerfumeWithGifts, addBoxToCart, setQty, removeLine, restoreLine, clearCart,
      promo, setPromo,
      config,
      subtotalCents, discountCents, shippingCents,
      totalCents: subtotalCents - discountCents + shippingCents,
      cartCount: cart.reduce((sum, l) => sum + l.qty, 0),
    };
  }, [lang, t, cart, promo, config]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export const useStore = () => useContext(StoreContext);
