import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { api, money } from '../api.js';
import { useStore } from '../store.jsx';
import SelectionList from '../components/SelectionList.jsx';

export default function Confirmation({ t }) {
  const [params] = useSearchParams();
  const { clearCart } = useStore();
  const [order, setOrder] = useState(null);
  const [failed, setFailed] = useState(false);
  const completed = useRef(false);

  useEffect(() => {
    if (completed.current) return;
    completed.current = true;
    const orderId = params.get('order_id');
    const email = params.get('email');
    if (!orderId || !email) { setFailed(true); return; }
    // Confirms payment status with the server (which asks Stripe), finalizes
    // the order and returns it. The email (carried in the confirmation URL)
    // authorizes the lookup so order ids can't be enumerated. Idempotent, so a
    // page refresh is harmless.
    api.post('/api/checkout/complete', { order_id: Number(orderId), email })
      .then((o) => {
        setOrder(o);
        clearCart();
        // Order placed — discard the saved checkout draft.
        sessionStorage.removeItem('ls_checkout_draft');
      })
      .catch(() => setFailed(true));
  }, [params, clearCart]);

  if (failed) {
    return (
      <div className="page">
        <p className="muted">{t.confirmation.notFound}</p>
        <Link to={ROUTES.shop} className="btn btn-gold">{t.confirmation.continueShopping}</Link>
      </div>
    );
  }
  if (!order) return <div className="page" />;

  return (
    <div className="page confirmation-page">
      <div className="confirmation-card">
        <span className="mark-crop mark-crop-lg confirmation-mark"><img src="/assets/simplifiedLogo.webp" alt="" /></span>
        <h1>{t.confirmation.title}</h1>
        <p className="confirmation-subtitle">{t.confirmation.subtitle}</p>
        <p className="confirmation-number">
          {t.confirmation.orderNumber}: <strong>{order.order_number}</strong>
        </p>
        <p className="muted">{t.confirmation.emailSent(order.email)}</p>
        <p className="muted">{t.confirmation.next}</p>

        <ul className="summary-lines">
          {/* The free decants are named as the gift they are. Listed as plain
              $0.00 lines they read like a pricing fault on the very receipt
              meant to confirm what the product page promised — and the cart and
              the seller's order view both mark them, so this was the one place
              that went quiet. */}
          {order.items.map((l, i) => (
            <li key={l.key || `${l.product_id}-${l.variant_id ?? l.size}-${i}`}>
              <div className="summary-line-main">
                <span>
                  {l.qty} × {l.is_gift ? `🎁 ${l.name}` : l.name} <em>({l.size})</em>
                </span>
                <span className={l.is_gift ? 'summary-line-gift' : undefined}>
                  {l.is_gift ? t.product.giftTag : money(l.unit_cents * l.qty)}
                </span>
              </div>
              <SelectionList selections={l.selections} />
            </li>
          ))}
        </ul>
        <dl className="totals">
          <div><dt>{t.cart.subtotal}</dt><dd>{money(order.subtotal_cents)}</dd></div>
          {order.discount_cents > 0 && (
            <div className="totals-discount"><dt>{t.cart.discount} ({order.promo_code})</dt><dd>−{money(order.discount_cents)}</dd></div>
          )}
          <div><dt>{t.cart.shipping}</dt><dd>{order.shipping_cents === 0 ? t.cart.freeShipping : money(order.shipping_cents)}</dd></div>
          <div className="totals-total"><dt>{t.cart.total}</dt><dd>{money(order.total_cents)}</dd></div>
        </dl>

        <div className="confirmation-actions">
          <Link to={ROUTES.shop} className="btn btn-gold">{t.confirmation.continueShopping}</Link>
          <Link to={ROUTES.account} className="btn btn-ghost-dark">{t.confirmation.viewOrders}</Link>
        </div>
      </div>
    </div>
  );
}
