import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { api, money } from '../api.js';
import { useStore } from '../store.jsx';
import ProductImage from '../components/ProductImage.jsx';
import SelectionList from '../components/SelectionList.jsx';
import Toast from '../components/Toast.jsx';

export default function Cart({ t }) {
  const navigate = useNavigate();
  const { cart, setQty, removeLine, restoreLine, promo, setPromo, subtotalCents, discountCents, shippingCents, totalCents, config } = useStore();
  const [code, setCode] = useState('');
  const [promoError, setPromoError] = useState(null);
  const [undo, setUndo] = useState(null); // { line, index } for the last removal

  // The applied promo persists in localStorage and may have expired, been
  // disabled, or run out of uses since the last visit. Revalidate once per cart
  // visit so the customer learns here — with the code named — rather than from
  // an opaque checkout failure. Server-side checkout still re-validates
  // regardless. On network failure keep the promo: checkout stays the backstop.
  useEffect(() => {
    if (!promo || subtotalCents === 0) return;
    api.post('/api/promo/validate', { code: promo.code, subtotal_cents: subtotalCents })
      .then((res) => {
        if (res.valid) return;
        setPromo(null);
        setPromoError(res.reason === 'min_subtotal'
          ? t.cart.promoMinSubtotal((res.min_subtotal_cents / 100).toFixed(0))
          : t.cart.promoRemoved(promo.code));
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per visit

  const remove = (key, name) => {
    const removed = removeLine(key);
    if (removed.line) setUndo({ ...removed, name });
  };
  const doUndo = () => {
    if (undo) restoreLine(undo.line, undo.index);
    setUndo(null);
  };

  const applyPromo = async () => {
    setPromoError(null);
    try {
      const res = await api.post('/api/promo/validate', { code, subtotal_cents: subtotalCents });
      if (!res.valid) {
        setPromoError(res.reason === 'min_subtotal'
          ? t.cart.promoMinSubtotal((res.min_subtotal_cents / 100).toFixed(0))
          : t.cart.promoInvalid);
        return;
      }
      setPromo({ code: res.code, kind: res.kind, value: res.value });
      setCode('');
    } catch {
      setPromoError(t.cart.promoInvalid);
    }
  };

  const undoToast = undo && (
    <Toast
      message={t.cart.removedToast(undo.name)}
      actionLabel={t.cart.undo}
      onAction={doUndo}
      onDismiss={() => setUndo(null)}
    />
  );

  if (cart.length === 0) {
    return (
      <div className="page cart-page">
        <h1 className="page-title">{t.cart.title}</h1>
        <p className="muted">{t.cart.empty}</p>
        <Link to={ROUTES.shop} className="btn btn-gold">{t.cart.continueShopping}</Link>
        {undoToast}
      </div>
    );
  }

  return (
    <div className="page cart-page">
      <h1 className="page-title">{t.cart.title}</h1>
      <div className="cart-layout">
        <div className="cart-lines">
          {cart.map((line) => {
            const to = line.is_box ? ROUTES.boxUrl(line.slug) : ROUTES.productUrl(line.slug);
            return (
            <div className={`cart-line ${line.is_gift ? 'cart-line-gift' : ''}`} key={line.key}>
              <Link to={to} className="cart-line-art">
                <ProductImage product={{ image_url: line.image_url, name: line.name, art: line.art, is_bundle: line.is_bundle, is_box: line.is_box, slug: line.key }} />
              </Link>
              <div className="cart-line-info">
                <Link to={to} className="cart-line-name">
                  {line.is_gift ? `🎁 ${line.name}` : line.name}
                </Link>
                <p className="cart-line-size">{line.size}</p>
                <SelectionList selections={line.selections} />
                {line.is_gift ? (
                  <p className="cart-line-gift-note muted">{t.cart.giftIncluded}</p>
                ) : (
                  <button className="link-button" onClick={() => remove(line.key, line.name)}>{t.cart.remove}</button>
                )}
              </div>
              {line.is_gift ? (
                <div className="qty-control" style={{ visibility: 'hidden' }}>
                  <span aria-hidden="true">{line.qty}</span>
                </div>
              ) : (
                <div className="qty-control">
                  <button onClick={() => setQty(line.key, line.qty - 1)} aria-label="−">−</button>
                  <span>{line.qty}</span>
                  <button onClick={() => setQty(line.key, line.qty + 1)} aria-label="+">+</button>
                </div>
              )}
              <p className="cart-line-price">
                {line.is_gift ? t.product.giftTag : money(line.unit_cents * line.qty)}
              </p>
            </div>
            );
          })}
        </div>

        <aside className="order-summary">
          <h2>{t.cart.summary}</h2>
          <div className="discount-row">
            {promo ? (
              <div className="discount-applied">
                <span className="discount-chip">{promo.code}</span>
                <button className="link-button" onClick={() => setPromo(null)}>{t.cart.promoRemove}</button>
              </div>
            ) : (
              <>
                <input
                  className="input"
                  placeholder={t.cart.promoPlaceholder}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && applyPromo()}
                />
                <button className="btn btn-dark" onClick={applyPromo} disabled={!code.trim()}>
                  {t.cart.promoApply}
                </button>
              </>
            )}
          </div>
          {promoError && <p className="form-error">{promoError}</p>}
          <dl className="totals">
            <div><dt>{t.cart.subtotal}</dt><dd>{money(subtotalCents)}</dd></div>
            {discountCents > 0 && (
              <div className="totals-discount"><dt>{t.cart.discount} ({promo.code})</dt><dd>−{money(discountCents)}</dd></div>
            )}
            <div>
              <dt>{t.cart.shipping}</dt>
              <dd>{shippingCents === 0 ? t.cart.freeShipping : money(shippingCents)}</dd>
            </div>
            <div className="totals-total"><dt>{t.cart.total}</dt><dd>{money(totalCents)}</dd></div>
          </dl>
          <p className="shipping-note">{t.cart.shippingNote((config.freeShippingThresholdCents / 100).toFixed(0))}</p>
          <button className="btn btn-gold btn-wide" onClick={() => navigate(ROUTES.checkout)}>
            {t.cart.checkout}
          </button>
          <Link to={ROUTES.shop} className="continue-link">{t.cart.continueShopping}</Link>
        </aside>
      </div>
      {undoToast}
    </div>
  );
}
