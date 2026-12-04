import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, money } from '../api.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import SelectionList from '../components/SelectionList.jsx';
import { FeedbackBar } from './AdminProducts.jsx';

const STATUSES = ['paid', 'processing', 'shipped', 'delivered', 'cancelled'];
const FEEDBACK_MS = 8000;
// Statuses that are destructive or otherwise weighty enough to confirm before
// applying, since applying immediately emails the customer.
const CRITICAL_STATUSES = ['cancelled'];

// Translates the server's `emailed` result into an admin-facing banner so the
// merchant always knows whether (and how) the customer was notified.
function emailFeedback(t, res, savedLabel) {
  if (res.emailed === 'skipped') return { kind: 'info', msg: t.admin.statusUnchanged };
  if (res.emailed === 'sent') return { kind: 'success', msg: `${savedLabel} ${t.admin.emailSent}` };
  if (res.emailed === 'logged') return { kind: 'info', msg: `${savedLabel} ${t.admin.emailLogged}` };
  if (res.emailed === 'failed') return { kind: 'error', msg: t.admin.emailFailed };
  return { kind: 'success', msg: savedLabel };
}

export default function AdminOrderDetail({ t }) {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [status, setStatus] = useState('');
  const [tracking, setTracking] = useState('');
  const [carrier, setCarrier] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { kind, msg }
  const [confirmingStatus, setConfirmingStatus] = useState(false);

  const load = () => api.get(`/api/admin/orders/${id}`).then((o) => {
    setOrder(o);
    setStatus(o.status);
    setTracking(o.tracking_number || '');
    setCarrier(o.carrier || '');
  }).catch(() => {});

  useEffect(() => { load(); }, [id]);

  // Same contract as the rest of the dashboard: a confirmation clears itself.
  // Email results carry consequences, so they linger a little longer.
  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  if (!order) return null;

  const applyStatus = async () => {
    setConfirmingStatus(false);
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.patch(`/api/admin/orders/${id}/status`, { status });
      setFeedback(emailFeedback(t, res, t.admin.statusUpdated));
      await load();
    } catch {
      setFeedback({ kind: 'error', msg: t.admin.emailFailed });
    } finally { setBusy(false); }
  };

  // Critical status changes ask for confirmation first; everything else applies
  // directly. If the admin cancels, the original status is kept (we reload).
  const updateStatus = () => {
    if (CRITICAL_STATUSES.includes(status) && status !== order.status) setConfirmingStatus(true);
    else applyStatus();
  };

  const saveTracking = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.patch(`/api/admin/orders/${id}/tracking`, { tracking_number: tracking, carrier });
      setFeedback(emailFeedback(t, res, t.admin.trackingSaved));
      await load();
    } catch {
      setFeedback({ kind: 'error', msg: t.admin.emailFailed });
    } finally { setBusy(false); }
  };

  const a = order.ship_address;

  return (
    <div className="admin-order-detail">
      <Link to="/admin" className="breadcrumb">← {t.admin.orders}</Link>
      <div className="admin-page-head">
        <h1>{order.order_number}</h1>
        <span className={`status-chip status-${order.status}`}>{t.status[order.status]}</span>
      </div>
      <p className="muted">{new Date(order.created_at + 'Z').toLocaleString()}</p>

      <div className="admin-detail-grid">
        <section className="admin-card">
          <h2>{t.admin.customerInfo}</h2>
          <p><strong>{order.customer_name}</strong></p>
          <p>{order.email}</p>
          {order.phone && <p>{order.phone}</p>}
          <p className="muted">{order.marketing_opt_in ? t.admin.marketingYes : t.admin.marketingNo}</p>
          <h2>{t.admin.shippingTo}</h2>
          <p>{a.line1}{a.line2 ? `, ${a.line2}` : ''}</p>
          <p>{a.city}{a.state ? `, ${a.state}` : ''} {a.postal_code}</p>
          <p>{a.country}</p>
        </section>

        <section className="admin-card">
          <h2>{t.admin.itemsTitle}</h2>
          {order.items.some(l => l.is_gift) && (
            <p className="admin-gift-note muted" style={{ marginBottom: '12px' }}>{t.admin.giftNote}</p>
          )}
          <ul className="summary-lines">
            {order.items.map((l, i) => (
              <li key={l.key || `${l.product_id}-${l.variant_id ?? l.size}-${i}`}>
                <div className="summary-line-main">
                  <span>
                    {l.qty} × {l.name} <em>({l.size})</em>
                    {l.is_gift && <span className="gift-badge badge badge-inline">{t.admin.giftTag}</span>}
                  </span>
                  <span>{l.is_gift ? t.product.giftTag : money(l.unit_cents * l.qty)}</span>
                </div>
                <SelectionList selections={l.selections} />
              </li>
            ))}
          </ul>
          <h2>{t.admin.paymentTitle}</h2>
          <dl className="totals">
            <div><dt>{t.cart.subtotal}</dt><dd>{money(order.subtotal_cents)}</dd></div>
            {order.discount_cents > 0 && (
              <div className="totals-discount">
                <dt>{t.admin.promoUsed}: {order.promo_code}</dt><dd>−{money(order.discount_cents)}</dd>
              </div>
            )}
            <div><dt>{t.cart.shipping}</dt><dd>{order.shipping_cents === 0 ? t.cart.freeShipping : money(order.shipping_cents)}</dd></div>
            <div className="totals-total"><dt>{t.cart.total}</dt><dd>{money(order.total_cents)}</dd></div>
          </dl>
          {order.payment_intent_id && <p className="muted mono">{order.payment_intent_id}</p>}
          {order.payment_mode === 'demo' && <p className="muted">demo payment</p>}
        </section>

        <section className="admin-card">
          <FeedbackBar t={t} feedback={feedback} onDismiss={() => setFeedback(null)} />
          <h2>{t.admin.updateStatus}</h2>
          <div className="admin-inline-form">
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map((s) => <option key={s} value={s}>{t.status[s]}</option>)}
            </select>
            <button className="btn btn-dark" onClick={updateStatus} disabled={busy || status === order.status}>
              {t.admin.updateStatus}
            </button>
          </div>
          <h2>{t.admin.trackingLabel}</h2>
          <div className="field">
            <input className="input" value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="1Z999AA10123456784" aria-label={t.admin.trackingLabel} />
          </div>
          <div className="admin-inline-form">
            <input className="input" value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder={t.admin.carrierLabel} aria-label={t.admin.carrierLabel} />
            <button className="btn btn-gold" onClick={saveTracking} disabled={busy || !tracking.trim()}>
              {t.admin.trackingSave}
            </button>
          </div>

          <h2>{t.admin.timeline}</h2>
          <ul className="timeline">
            {order.events.map((e, i) => (
              <li key={i}>
                <span className="timeline-time">{new Date(e.created_at + 'Z').toLocaleString()}</span>
                <span className="timeline-type">{e.type}</span>
                {e.note && <span className="muted"> — {e.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <ConfirmDialog
        open={confirmingStatus}
        title={t.admin.confirmStatusTitle}
        body={t.admin.confirmStatusBody(t.status[order.status], t.status[status])}
        confirmLabel={t.admin.confirmStatusConfirm}
        cancelLabel={t.admin.cancel}
        danger
        onConfirm={applyStatus}
        onCancel={() => setConfirmingStatus(false)}
      />
    </div>
  );
}
