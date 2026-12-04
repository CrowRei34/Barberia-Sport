import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { api, money } from '../api.js';
import { useStore } from '../store.jsx';
import { Field, isEmail, isNonEmpty, focusFirstError } from '../components/forms.jsx';
import SelectionList from '../components/SelectionList.jsx';
import { COUNTRIES, isCountryCode } from '../countries.js';

// Order the required fields appear in, so we focus the first invalid one.
const REQUIRED_ORDER = ['co-email', 'co-name', 'co-line1', 'co-city', 'co-postal', 'co-country'];
const DRAFT_KEY = 'ls_checkout_draft';
const emptyForm = {
  email: '', name: '', phone: '', line1: '', line2: '', city: '', state: '', postal_code: '',
  country: 'US', marketing_opt_in: false,
};

export default function Checkout({ t }) {
  const navigate = useNavigate();
  const { cart, promo, lang, subtotalCents, discountCents, shippingCents, totalCents, config } = useStore();
  // Restore any in-progress draft (never includes card data) so navigating away
  // and back does not lose typed details.
  const [form, setForm] = useState(() => {
    try { const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY)); return d ? { ...emptyForm, ...d } : emptyForm; }
    catch { return emptyForm; }
  });
  const [user, setUser] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [payment, setPayment] = useState(null); // { order_id, order_number, client_secret? , demo? }

  const stripePromise = useMemo(
    () => (config.publishableKey ? loadStripe(config.publishableKey) : null),
    [config.publishableKey]
  );

  // Persist the draft as the customer types.
  useEffect(() => { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form)); }, [form]);

  // Prefill from the signed-in customer's account without overwriting anything
  // already typed (or restored from the draft).
  useEffect(() => {
    api.get('/api/account/me').then((me) => {
      setUser(me);
      setForm((f) => {
        const next = { ...f };
        if (!next.email) next.email = me.email || '';
        if (!next.name) next.name = me.name || '';
        const a = me.lastShipping;
        if (a) {
          if (!next.name && a.name) next.name = a.name;
          if (!next.phone && a.phone) next.phone = a.phone;
          const ad = a.address || {};
          for (const k of ['line1', 'line2', 'city', 'state', 'postal_code']) {
            if (!next[k] && ad[k]) next[k] = ad[k];
          }
          if (next.country === 'US' && isCountryCode(ad.country)) next.country = ad.country;
        }
        return next;
      });
    }).catch(() => {});
  }, []);

  const signOut = async () => {
    await api.post('/api/account/logout').catch(() => {});
    setUser(null);
  };

  if (cart.length === 0 && !payment) {
    return (
      <div className="page">
        <h1 className="page-title">{t.checkout.title}</h1>
        <p className="muted">{t.cart.empty}</p>
        <Link to={ROUTES.shop} className="btn btn-gold">{t.cart.continueShopping}</Link>
      </div>
    );
  }

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm({ ...form, [key]: value });
    // Clear a field's error as soon as the user starts correcting it.
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: null }));
  };

  // Validate all required fields up front so obvious mistakes (especially a
  // malformed email) are caught before we ever create an order or reach Stripe.
  const validate = () => {
    const e = {};
    if (!isEmail(form.email)) e.email = t.checkout.errors.email;
    if (!isNonEmpty(form.name)) e.name = t.checkout.errors.name;
    if (!isNonEmpty(form.line1)) e.line1 = t.checkout.errors.line1;
    if (!isNonEmpty(form.city)) e.city = t.checkout.errors.city;
    if (!isNonEmpty(form.postal_code)) e.postal_code = t.checkout.errors.postal_code;
    if (!isCountryCode(form.country)) e.country = t.checkout.errors.country;
    return e;
  };

  const confirmationUrl = (p) =>
    `${ROUTES.confirmation}?order_id=${p.order_id}&order_number=${encodeURIComponent(p.order_number)}&email=${encodeURIComponent(form.email.trim().toLowerCase())}`;

  const submitDetails = async (e) => {
    e.preventDefault();
    const fieldErrors = validate();
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      setError(t.checkout.fixErrors);
      // Map form keys to input ids for focus.
      const idFor = { email: 'co-email', name: 'co-name', line1: 'co-line1', city: 'co-city', postal_code: 'co-postal', country: 'co-country' };
      focusFirstError(
        Object.fromEntries(Object.keys(fieldErrors).map((k) => [idFor[k], true])),
        REQUIRED_ORDER
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Only stable ids (+ box selections) and quantities are sent — never
      // names or prices; the server prices everything from the database.
      const res = await api.post('/api/checkout', {
        items: cart
          .filter((l) => !l.is_gift)
          .map((l) => (l.is_box
            ? { product_id: l.product_id, qty: l.qty, selections: (l.selections || []).map((s) => s.product_id) }
            : l.variant_id != null
              ? { product_id: l.product_id, variant_id: l.variant_id, qty: l.qty }
              : { product_id: l.product_id, size: l.size, qty: l.qty })),
        promo_code: promo?.code || null,
        email: form.email,
        name: form.name,
        phone: form.phone,
        address: {
          line1: form.line1, line2: form.line2, city: form.city,
          state: form.state, postal_code: form.postal_code, country: form.country,
        },
        locale: lang,
        marketing_opt_in: form.marketing_opt_in,
      });
      if (res.demo) {
        // The confirmation page finalizes the order (sending the email that
        // authorizes the lookup), same as the Stripe redirect path — so we just
        // navigate there rather than completing here.
        navigate(confirmationUrl(res));
      } else {
        setPayment(res);
      }
    } catch (err) {
      // Surface server-side field errors inline where we can.
      if (err.data?.error === 'invalid_email') { setErrors({ email: t.checkout.errors.email }); setError(t.checkout.fixErrors); document.getElementById('co-email')?.focus(); }
      else setError(err.data?.error === 'insufficient_stock' ? t.checkout.errorStock : t.checkout.errorGeneric);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page checkout-page">
      <h1 className="page-title">{t.checkout.title}</h1>
      <div className="checkout-layout">
        <div className="checkout-form">
          {!payment ? (
            <form onSubmit={submitDetails} noValidate>
              <div className="checkout-account">
                {user ? (
                  <p>
                    <span className="checkout-account-badge">✓</span>
                    {t.checkout.checkingOutAs(user.email)}
                    {' · '}
                    <button type="button" className="link-button" onClick={signOut}>{t.checkout.notYou}</button>
                  </p>
                ) : (
                  <p>
                    <strong>{t.checkout.haveAccount}</strong>{' '}
                    <Link to={`${ROUTES.account}?redirect=${ROUTES.checkout}`} className="link-button">{t.checkout.signInToCheckout}</Link>
                    <span className="checkout-account-hint">{t.checkout.signInPrompt}</span>
                  </p>
                )}
              </div>
              <h2 className="form-section-title">{t.checkout.contact}</h2>
              <Field id="co-email" label={t.checkout.email} required error={errors.email} hint={t.checkout.emailHint}>
                {({ id, describedBy, invalid }) => (
                  <input id={id} className="input" type="email" autoComplete="email" aria-invalid={invalid}
                    aria-describedby={describedBy} value={form.email} onChange={set('email')} />
                )}
              </Field>
              <label className="checkbox-row">
                <input type="checkbox" checked={form.marketing_opt_in} onChange={set('marketing_opt_in')} />
                <span>{t.checkout.marketingOptIn}</span>
              </label>

              <h2 className="form-section-title">{t.checkout.address}</h2>
              <Field id="co-name" label={t.checkout.name} required error={errors.name}>
                {({ id, describedBy, invalid }) => (
                  <input id={id} className="input" autoComplete="name" aria-invalid={invalid}
                    aria-describedby={describedBy} value={form.name} onChange={set('name')} />
                )}
              </Field>
              <Field id="co-phone" label={t.checkout.phone}>
                {({ id }) => <input id={id} className="input" type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />}
              </Field>
              <Field id="co-line1" label={t.checkout.line1} required error={errors.line1}>
                {({ id, describedBy, invalid }) => (
                  <input id={id} className="input" autoComplete="address-line1" aria-invalid={invalid}
                    aria-describedby={describedBy} value={form.line1} onChange={set('line1')} />
                )}
              </Field>
              <Field id="co-line2" label={t.checkout.line2}>
                {({ id }) => <input id={id} className="input" autoComplete="address-line2" value={form.line2} onChange={set('line2')} />}
              </Field>
              <div className="field-row">
                <Field id="co-city" label={t.checkout.city} required error={errors.city}>
                  {({ id, describedBy, invalid }) => (
                    <input id={id} className="input" autoComplete="address-level2" aria-invalid={invalid}
                      aria-describedby={describedBy} value={form.city} onChange={set('city')} />
                  )}
                </Field>
                <Field id="co-state" label={t.checkout.state}>
                  {({ id }) => <input id={id} className="input" autoComplete="address-level1" value={form.state} onChange={set('state')} />}
                </Field>
              </div>
              <div className="field-row">
                <Field id="co-postal" label={t.checkout.postal} required error={errors.postal_code}>
                  {({ id, describedBy, invalid }) => (
                    <input id={id} className="input" autoComplete="postal-code" aria-invalid={invalid}
                      aria-describedby={describedBy} value={form.postal_code} onChange={set('postal_code')} />
                  )}
                </Field>
                <Field id="co-country" label={t.checkout.country} required error={errors.country}>
                  {({ id, describedBy, invalid }) => (
                    <select id={id} className="input" autoComplete="country" aria-invalid={invalid}
                      aria-describedby={describedBy} value={form.country} onChange={set('country')}>
                      {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c[lang] || c.en}</option>)}
                    </select>
                  )}
                </Field>
              </div>

              {!config.stripeEnabled && <p className="demo-notice">{t.checkout.demoNotice}</p>}
              {error && <p className="form-error" role="alert">{error}</p>}
              <button className="btn btn-gold btn-wide" type="submit" disabled={busy}>
                {busy ? t.checkout.processing : config.stripeEnabled ? t.checkout.payment : t.checkout.payNow((totalCents / 100).toFixed(2))}
              </button>
              <p className="secure-note">{t.checkout.secureNote}</p>
              <Link to={ROUTES.cart} className="continue-link">← {t.checkout.backToCart}</Link>
            </form>
          ) : (
            <Elements stripe={stripePromise} options={{ clientSecret: payment.client_secret, appearance: stripeAppearance }}>
              <PaymentStep t={t} payment={payment} totalCents={totalCents} returnUrl={confirmationUrl(payment)} />
            </Elements>
          )}
        </div>

        <aside className="order-summary">
          <h2>{t.cart.summary}</h2>
          <ul className="summary-lines">
            {cart.map((l) => (
              <li key={l.key}>
                <div className="summary-line-main">
                  <span>{l.qty} × {l.name} <em>({l.size})</em></span>
                  <span>{money(l.unit_cents * l.qty)}</span>
                </div>
                <SelectionList selections={l.selections} />
              </li>
            ))}
          </ul>
          <dl className="totals">
            <div><dt>{t.cart.subtotal}</dt><dd>{money(subtotalCents)}</dd></div>
            {discountCents > 0 && (
              <div className="totals-discount"><dt>{t.cart.discount} ({promo.code})</dt><dd>−{money(discountCents)}</dd></div>
            )}
            <div><dt>{t.cart.shipping}</dt><dd>{shippingCents === 0 ? t.cart.freeShipping : money(shippingCents)}</dd></div>
            <div className="totals-total"><dt>{t.cart.total}</dt><dd>{money(totalCents)}</dd></div>
          </dl>
        </aside>
      </div>
    </div>
  );
}

const stripeAppearance = {
  theme: 'flat',
  variables: {
    colorPrimary: '#b98a2e',
    colorText: '#221c14',
    fontFamily: 'Jost, sans-serif',
    borderRadius: '4px',
  },
};

function PaymentStep({ t, payment, totalCents, returnUrl }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const pay = async (e) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: window.location.origin + returnUrl },
    });
    // Only reached when confirmation fails; success redirects to return_url.
    if (stripeError) setError(stripeError.message || t.checkout.errorGeneric);
    setBusy(false);
  };

  return (
    <form onSubmit={pay}>
      <h2 className="form-section-title">{t.checkout.payment}</h2>
      <PaymentElement />
      {error && <p className="form-error">{error}</p>}
      <button className="btn btn-gold btn-wide" type="submit" disabled={busy || !stripe}>
        {busy ? t.checkout.processing : t.checkout.payNow((totalCents / 100).toFixed(2))}
      </button>
      <p className="secure-note">{t.checkout.secureNote}</p>
    </form>
  );
}
