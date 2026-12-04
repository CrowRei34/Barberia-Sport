import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { api, money } from '../api.js';
import { useStore } from '../store.jsx';
import ProductImage from '../components/ProductImage.jsx';
import ShareButton from '../components/ShareButton.jsx';

// Build-your-own decant box: the package price is shown up front, the
// customer fills every slot from the eligible perfumes (searchable), reviews
// and edits the selection, and can only add the box to the cart once complete.
// Everything is keyboard operable: slots and perfume cards are buttons.
export default function BoxBuilder({ t }) {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { lang, addBoxToCart, cartCount } = useStore();
  const [box, setBox] = useState(null);
  const [missing, setMissing] = useState(false);
  const [picks, setPicks] = useState([]); // array of eligible-product entries, in slot order
  const [query, setQuery] = useState('');
  const [added, setAdded] = useState(false);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    setBox(null); setMissing(false); setPicks([]); setQuery(''); setAdded(false);
    api.get(`/api/products/${slug}`).then((p) => {
      if (!p.is_box) { navigate(ROUTES.productUrl(slug), { replace: true }); return; }
      setBox(p);
      const initialSlugs = (searchParams.get('d') || '').split(',').filter(Boolean);
      if (initialSlugs.length > 0) {
        const eligibleMap = new Map((p.box_eligible || []).map(ep => [ep.slug, ep]));
        // A shared link is untrusted text: only eligible slugs survive, and on
        // a box that forbids repeats the duplicates go too. Letting them
        // through filled the builder with a selection the checkout would then
        // refuse (server/routes/checkout.js), which reads as a payment fault
        // rather than a bad link.
        const seen = new Set();
        const initialPicks = initialSlugs
          .map((s) => eligibleMap.get(s))
          .filter(Boolean)
          .filter((ep) => {
            if (p.box.allow_duplicates) return true;
            if (seen.has(ep.slug)) return false;
            seen.add(ep.slug);
            return true;
          });
        setPicks(initialPicks.slice(0, p.box.slots));
      }
    }).catch(() => setMissing(true));
  }, [slug, navigate, searchParams]);

  const eligible = useMemo(() => {
    if (!box) return [];
    const q = query.trim().toLowerCase();
    return (box.box_eligible || []).filter((p) => {
      if (!q) return true;
      const notes = Object.values(p[`notes_${lang}`] || {}).flat().join(' ');
      return `${p.name} ${p[`tagline_${lang}`]} ${notes}`.toLowerCase().includes(q);
    });
  }, [box, query, lang]);

  if (missing) return <div className="page"><p className="muted">{t.confirmation.notFound}</p></div>;
  if (!box) return <div className="page box-page" aria-busy="true"><div className="skeleton-line skeleton-title" /></div>;

  const { slots, decant_ml: ml, price_cents: price, allow_duplicates: allowDup } = box.box;
  const full = picks.length >= slots;
  const soldOut = box.stock === 0;
  const countOf = (id) => picks.filter((p) => p.id === id).length;

  // Clicking a perfume adds it to the next empty slot; when duplicates are not
  // allowed, clicking an already-chosen perfume removes it instead (toggle).
  const togglePick = (p) => {
    setNotice(null);
    if (!p.selectable) return;
    if (!allowDup && countOf(p.id) > 0) {
      setPicks((prev) => {
        const i = prev.findIndex((x) => x.id === p.id);
        return prev.filter((_, idx) => idx !== i);
      });
      return;
    }
    if (full) return;
    setPicks((prev) => [...prev, p]);
  };
  const removePick = (index) => {
    setNotice(null);
    setPicks((prev) => prev.filter((_, i) => i !== index));
  };

  const addToCart = () => {
    if (!full || soldOut) return;
    addBoxToCart(box, picks.map((p) => ({ product_id: p.id, name: p.name, slug: p.slug })));
    // Start fresh so a second box can be composed straight away.
    setPicks([]);
    setAdded(true);
    setTimeout(() => setAdded(false), 2500);
  };

  return (
    <div className="page box-page">
      <Link to={ROUTES.boxes} className="breadcrumb">← {t.product.backToShop}</Link>

      <div className="box-intro">
        <div className="box-intro-art">
          <ProductImage product={box} />
        </div>
        <div className="box-intro-copy">
          <p className="hero-kicker">{t.box.kicker}</p>
          <h1 className="product-name">{box.name}</h1>
          <p className="product-tagline">{box[`tagline_${lang}`]}</p>
          {/* The package price leads, before any configuration begins. */}
          <p className="box-price">
            <span className="box-price-amount">{money(price)}</span>
            <span className="box-price-caption">{t.box.price}</span>
          </p>
          <p className="product-desc">{box[`desc_${lang}`]}</p>
          <p className="box-rules">
            {t.box.chooseCount(slots, ml)} {allowDup ? t.box.duplicatesOk : t.box.noDuplicates}
          </p>
          {soldOut && <p className="stock-note stock-out">{t.product.outOfStock}</p>}
        </div>
      </div>

      <section className="box-selection" aria-label={t.box.yourSelection}>
        <div className="section-head">
          <h2>{t.box.yourSelection}</h2>
          <span className="box-progress" aria-live="polite">{t.box.progress(picks.length, slots)}</span>
        </div>
        
        {picks.length === 0 && (
          <div className="box-autofill" style={{ marginBottom: '1.5rem', textAlign: 'center' }}>
            <button
              type="button"
              className="btn btn-ghost-dark"
              onClick={() => {
                const recommended = (box.box_eligible || []).filter(p => p.selectable).slice(0, slots);
                setPicks(recommended);
              }}
            >
              ✨ {t.box.autoFill}
            </button>
            <p className="muted" style={{ marginTop: '0.5rem', fontSize: '0.9em' }}>{t.box.buildCustom}</p>
          </div>
        )}

        <div className="box-slots">
          {Array.from({ length: slots }).map((_, i) => {
            const pick = picks[i];
            return pick ? (
              <button
                key={`${pick.id}-${i}`}
                type="button"
                className="box-slot box-slot-filled"
                onClick={() => removePick(i)}
                title={t.box.remove}
              >
                <span className="box-slot-art"><ProductImage product={pick} preferDecant /></span>
                <span className="box-slot-name">{pick.name}</span>
                <span className="box-slot-meta">{ml} ml · {t.box.remove} ✕</span>
              </button>
            ) : (
              <div key={`empty-${i}`} className="box-slot box-slot-empty" aria-label={t.box.emptySlot}>
                <span className="box-slot-number">{i + 1}</span>
                <span className="box-slot-meta">{ml} ml</span>
              </div>
            );
          })}
        </div>
        <div className="box-actions">
          {picks.length > 0 && (
            <button type="button" className="link-button" onClick={() => { setPicks([]); setNotice(null); }}>
              {t.box.clear}
            </button>
          )}
          {notice && <p className="form-error" role="status">{notice}</p>}
          {!full && <p className="muted box-remaining">{t.box.remaining(slots - picks.length)}</p>}
          <button type="button" className="btn btn-gold btn-wide box-add-btn" disabled={!full || soldOut} onClick={addToCart}>
            {soldOut ? t.product.outOfStock : added ? `✓ ${t.box.added}` : `${t.box.addToCart} — ${money(price)}`}
          </button>
          {cartCount > 0 && (
            <button type="button" className="btn btn-ghost-dark btn-wide" onClick={() => navigate(ROUTES.cart)}>
              {t.nav.cart} →
            </button>
          )}
          <div className="box-share-actions" style={{ marginTop: '1rem', display: 'flex', justifyContent: 'center' }}>
            <ShareButton 
              url={`${window.location.origin}${ROUTES.boxUrl(slug)}${picks.length > 0 ? `?d=${picks.map(p => p.slug).join(',')}` : ''}`} 
              name={box.name} 
              t={t} 
              variant="full"
              labelOverride={picks.length > 0 ? t.box.share : t.box.shareEmpty}
            />
          </div>
        </div>
      </section>

      <section className="box-picker">
        <div className="section-head">
          <h2>{t.shop.formats.decants}</h2>
          <input
            type="search"
            className="input box-search"
            placeholder={t.box.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {eligible.length === 0 ? (
          <p className="muted">{t.box.noResults}</p>
        ) : (
          <div className="box-choices">
            {eligible.map((p) => {
              const picked = countOf(p.id);
              const removable = !allowDup && picked > 0;
              const disabled = !p.selectable || (full && !removable);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`box-choice ${picked > 0 ? 'box-choice-picked' : ''}`}
                  onClick={() => togglePick(p)}
                  disabled={disabled}
                  aria-pressed={picked > 0}
                >
                  <span className="box-choice-art"><ProductImage product={p} preferDecant /></span>
                  <span className="box-choice-body">
                    <span className="box-choice-name">{p.name}</span>
                    <span className="box-choice-tagline">{p[`tagline_${lang}`]}</span>
                    <span className="box-choice-meta">
                      {!p.selectable
                        ? t.box.unavailable
                        : removable
                          ? `✓ ${t.box.remove}`
                          : picked > 0
                            ? `✓ ×${picked} · ${t.box.add}`
                            : `+ ${t.box.add}`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
