import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link, Navigate, useLocation } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { api, money } from '../api.js';
import { useStore } from '../store.jsx';
import ProductImage from '../components/ProductImage.jsx';
import ShareButton from '../components/ShareButton.jsx';
import { productVariants, hasDecants } from '../catalog.js';

export default function Product({ t }) {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { lang, addToCart, addPerfumeWithGifts, cartCount } = useStore();
  const [product, setProduct] = useState(null);
  const [missing, setMissing] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [atMax, setAtMax] = useState(false);

  useEffect(() => {
    setProduct(null); setMissing(false); setSelectedIdx(0); setQty(1); setAdded(false); setAtMax(false);
    api.get(`/api/products/${slug}`).then((p) => {
      if (p.is_box) { navigate(ROUTES.boxUrl(slug), { replace: true }); return; }
      setProduct(p);
      const vs = productVariants(p);
      const queryParams = new URLSearchParams(location.search);
      
      if (queryParams.get('format') === 'decant') {
        const firstDecant = vs.findIndex((v) => v.type === 'decant');
        setSelectedIdx(firstDecant >= 0 ? firstDecant : 0);
      } else {
        const firstBottle = vs.findIndex((v) => v.type === 'full_bottle');
        setSelectedIdx(firstBottle >= 0 ? firstBottle : 0);
      }
    }).catch(() => setMissing(true));
  }, [slug, location.search, navigate]);

  if (missing) return <div className="page"><p className="muted">{t.confirmation.notFound}</p></div>;
  if (!product) return <ProductSkeleton t={t} />;

  const MAX_QTY = 20;
  const variants = productVariants(product);
  const decants = variants.filter((v) => v.type === 'decant');
  const bottles = variants.filter((v) => v.type === 'full_bottle');
  const variant = variants[selectedIdx] || variants[0];
  const notes = product[`notes_${lang}`] || {};
  const out = !variant || variant.stock === 0;
  const low = !out && variant.stock <= 5;
  const showingDecant = variant?.type === 'decant';
  const showingBottle = variant?.type === 'full_bottle';
  // Whether this bottle ships with free decants, and how many, is the
  // merchant's setting — the server resolves it (quantity set *and* a decant
  // variant on sale) and hands back `gift_decant`. Reading it here instead of
  // assuming "the first two decants" keeps the page and the order in step: if
  // the offer is switched off in the admin, this promise disappears with it.
  const giftQty = product.gift_decant?.qty || 0;
  const offersGift = giftQty > 0 && decants.length > 0;
  const giftDecants = decants.slice(0, 1);

  const inc = () => {
    if (qty >= MAX_QTY) { setAtMax(true); return; }
    setQty(qty + 1);
    if (qty + 1 >= MAX_QTY) setAtMax(true);
  };
  const dec = () => { setQty(Math.max(1, qty - 1)); setAtMax(false); };

  // One path only. The server adds the gift to any bottle configured for it,
  // so the two buttons — "add to cart" and "buy with free decants" — produced
  // exactly the same order and differed only in whether the cart previewed the
  // decants or hid them. Verified against the API before removing the choice.
  const add = () => {
    if (showingBottle && offersGift) addPerfumeWithGifts(product, variant, giftDecants, qty, giftQty);
    else addToCart(product, variant, qty);
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  // One option group per format, full bottles first — labels come from i18n.
  const groups = [
    bottles.length > 0 && { title: t.product.bottlesGroup, list: bottles },
    decants.length > 0 && { title: t.product.decantsGroup, list: decants },
  ].filter(Boolean);

  return (
    <div className="page product-page">
      <Link to={ROUTES.shop} className="breadcrumb">← {t.product.backToShop}</Link>
      <div className="product-layout">
        <div className="product-art-panel">
          <ProductImage product={product} preferDecant={showingDecant} />
        </div>
        <div className="product-info">
          <div className="product-badges">
            {product.is_bundle && <span className="badge badge-bundle">{t.product.bundleBadge}</span>}
            {hasDecants(product) && <span className="badge badge-decant">{t.product.decantBadge}</span>}
            {product.best_seller && <span className="badge badge-bestseller">{t.product.bestSellerBadge}</span>}
          </div>
          <div className="product-name-row">
            <h1 className="product-name">{product.name}</h1>
            <ShareButton slug={product.slug} name={product.name} t={t} variant="full" className="product-copy-link" />
          </div>
          <p className="product-tagline">{product[`tagline_${lang}`]}</p>
          <p className="product-price">{variant ? money(variant.price_cents) : ''}</p>
          <p className="product-desc">{product[`desc_${lang}`]}</p>

          {product.is_bundle && product.bundle_contents.length > 0 && (
            <div className="bundle-contents">
              <h3>{t.product.includes}</h3>
              <ul>
                {product.bundle_contents.map((item) => (
                  <li key={item.slug}>
                    <Link to={ROUTES.productUrl(item.slug)}>{item.name}</Link>
                    {item.qty > 1 ? ` × ${item.qty}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!product.is_bundle && (notes.top || notes.heart || notes.base) && (
            <div className="notes">
              {notes.top && <div className="note-col"><h4>{t.product.notesTop}</h4><p>{notes.top.join(' · ')}</p></div>}
              {notes.heart && <div className="note-col"><h4>{t.product.notesHeart}</h4><p>{notes.heart.join(' · ')}</p></div>}
              {notes.base && <div className="note-col"><h4>{t.product.notesBase}</h4><p>{notes.base.join(' · ')}</p></div>}
            </div>
          )}

          <div className="purchase-panel">
            {(groups.length > 1 || variants.length > 1) && groups.map((g) => (
              <div className="field" key={g.title}>
                <label>{g.title}</label>
                <div className="size-options">
                  {g.list.map((v) => {
                    const idx = variants.indexOf(v);
                    return (
                      <button
                        key={`${v.id ?? v.label}`}
                        className={`size-option ${idx === selectedIdx ? 'size-option-active' : ''}`}
                        onClick={() => setSelectedIdx(idx)}
                        disabled={v.stock === 0}
                      >
                        <span>{v.label}</span>
                        <span className="size-price">{money(v.price_cents)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {showingBottle && offersGift && (
              <div className="gift-decant-notice">
                {t.product.giftBanner(giftQty)}
              </div>
            )}
            <div className="purchase-row">
              <div className="qty-control">
                <button onClick={dec} aria-label="−" disabled={qty <= 1}>−</button>
                <span aria-live="polite">{qty}</span>
                <button onClick={inc} aria-label="+" disabled={qty >= MAX_QTY} aria-describedby={atMax ? 'qty-max' : undefined}>+</button>
              </div>
              <button className="btn btn-gold btn-wide" disabled={out} onClick={add}>
                {out ? t.product.outOfStock : added ? `✓ ${t.product.added}` : t.product.addToCart}
              </button>
            </div>
            {/* Quick path to checkout once the cart has something in it. */}
            {cartCount > 0 && (
              <button className="btn btn-ghost-dark btn-wide product-checkout-btn" onClick={() => navigate(ROUTES.checkout)}>
                {t.product.goToCheckout} →
              </button>
            )}
            {atMax && <p className="qty-max-note" id="qty-max" role="status">{t.product.maxQty}</p>}
            <p className={`stock-note ${out ? 'stock-out' : low ? 'stock-low' : ''}`}>
              {out ? t.product.outOfStock : low ? t.product.lowStock(variant.stock) : t.product.inStock}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// Layout-stable loading placeholder — mirrors the two-column product layout so
// the page never flashes blank on a slow connection.
function ProductSkeleton({ t }) {
  return (
    <div className="page product-page" aria-busy="true">
      <span className="breadcrumb muted">{t.product.loading}</span>
      <div className="product-layout">
        <div className="product-art-panel skeleton-block" />
        <div className="product-info">
          <div className="skeleton-line skeleton-title" />
          <div className="skeleton-line skeleton-w60" />
          <div className="skeleton-line skeleton-w30" />
          <div className="skeleton-line" />
          <div className="skeleton-line" />
          <div className="skeleton-line skeleton-w80" />
          <div className="skeleton-line skeleton-btn" />
        </div>
      </div>
    </div>
  );
}
