import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useStore } from '../store.jsx';
import { api, money } from '../api.js';
import { Field, isEmail, isNonEmpty, isPassword, focusFirstError } from '../components/forms.jsx';
import TwoFactorSetup from '../components/TwoFactorSetup.jsx';
import SelectionList from '../components/SelectionList.jsx';
import { COUNTRIES } from '../countries.js';

export default function Account({ t }) {
  const { lang } = useStore();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirect = params.get('redirect');
  const [user, setUser] = useState(null);
  const [checked, setChecked] = useState(false);
  const [orders, setOrders] = useState([]);
  const [tab, setTab] = useState('orders');
  const [mode, setMode] = useState('signin'); // signin | register | forgot | twofa
  const [form, setForm] = useState({ email: '', password: '', confirm_password: '', name: '', marketing_opt_in: false, code: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pendingEmail, setPendingEmail] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadOrders = () => api.get('/api/account/orders').then(setOrders).catch(() => {});

  const onSignedIn = (u) => {
    setUser(u);
    loadOrders();
    if (redirect && redirect.startsWith('/')) navigate(redirect);
  };

  useEffect(() => {
    api.get('/api/account/me')
      .then((u) => { setUser(u); loadOrders(); if (redirect && redirect.startsWith('/')) navigate(redirect); })
      .catch(() => {})
      .finally(() => setChecked(true));
  }, []);

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm({ ...form, [key]: value });
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: null }));
  };

  const switchMode = (next) => { setMode(next); setError(null); setNotice(null); setErrors({}); setPendingEmail(null); };

  const validate = () => {
    const e = {};
    if (!isEmail(form.email)) e.email = t.account.errors.email;
    if (mode !== 'forgot') {
      if (mode === 'register') {
        if (!isPassword(form.password)) e.password = t.account.errors.password;
        // New accounts must confirm the password matches.
        if (form.password !== form.confirm_password) e.confirm_password = t.account.passwordsMismatch;
      } else if (!isNonEmpty(form.password)) {
        e.password = t.account.errors.password;
      }
    }
    return e;
  };

  const submit = async (e) => {
    e.preventDefault();
    const fieldErrors = validate();
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      focusFirstError(Object.fromEntries(Object.keys(fieldErrors).map((k) => [`ac-${k}`, true])), ['ac-email', 'ac-password', 'ac-confirm_password']);
      return;
    }
    setBusy(true); setError(null); setNotice(null);
    try {
      if (mode === 'forgot') {
        await api.post('/api/account/forgot-password', { email: form.email, locale: lang });
        setNotice(t.account.forgotSent); setBusy(false); return;
      }
      if (mode === 'register') {
        await api.post('/api/account/register', { ...form, locale: lang, redirect });
        setPendingEmail(form.email); setBusy(false); return;
      }
      const u = await api.post('/api/account/login', { email: form.email, password: form.password, locale: lang });
      if (u.twofa_required) { setMode('twofa'); setNotice(null); setBusy(false); return; }
      onSignedIn(u);
    } catch (err) {
      if (err.data?.error === 'email_taken') setErrors({ email: t.account.emailTaken });
      else if (err.data?.error === 'password_too_short') setErrors({ password: t.account.errors.password });
      else if (err.data?.error === 'email_unverified') { setPendingEmail(err.data.email || form.email); setNotice(t.account.unverifiedNotice); }
      else setError(t.account.invalidCredentials);
    } finally { setBusy(false); }
  };

  const verifyTwofa = async (e) => {
    e.preventDefault();
    if (!isNonEmpty(form.code)) { setErrors({ code: t.account.invalidCode }); return; }
    setBusy(true); setError(null);
    try {
      const u = await api.post('/api/account/login/2fa', { email: form.email, password: form.password, code: form.code.trim() });
      onSignedIn(u);
    } catch { setErrors({ code: t.account.invalidCode }); }
    finally { setBusy(false); }
  };

  const resendCode = async () => {
    await api.post('/api/account/login/resend-code', { email: form.email, password: form.password, locale: lang }).catch(() => {});
    setNotice(t.account.codeResent);
  };

  const resendVerification = async () => {
    await api.post('/api/account/resend-verification', { email: pendingEmail, locale: lang, redirect }).catch(() => {});
    setNotice(t.account.resendSent);
  };

  const signOut = async () => { await api.post('/api/account/logout'); setUser(null); setOrders([]); setTab('orders'); };

  if (!checked) return <div className="page" />;

  // --- 2FA challenge ---
  if (!user && mode === 'twofa') {
    return (
      <div className="page account-page">
        <h1 className="page-title">{t.account.twofaTitle}</h1>
        <form className="auth-form" onSubmit={verifyTwofa} noValidate>
          <p className="muted auth-intro">{t.account.twofaSent(form.email)}</p>
          <Field id="ac-code" label={t.account.code} required error={errors.code}>
            {({ id, describedBy, invalid }) => (
              <input id={id} className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                aria-invalid={invalid} aria-describedby={describedBy} value={form.code} onChange={set('code')} />
            )}
          </Field>
          {notice && <p className="form-notice" role="status">{notice}</p>}
          <button className="btn btn-gold btn-wide" type="submit" disabled={busy}>{busy ? '…' : t.account.verifyCode}</button>
          <button type="button" className="link-button auth-switch" onClick={resendCode}>{t.account.resendCode}</button>
          <button type="button" className="link-button auth-switch" onClick={() => switchMode('signin')}>{t.account.backToSignIn}</button>
        </form>
      </div>
    );
  }

  // --- Verification pending ---
  if (!user && pendingEmail) {
    return (
      <div className="page account-page">
        <h1 className="page-title">{t.account.verifyCheckTitle}</h1>
        <div className="auth-form">
          <p className="muted auth-intro">{t.account.verifyCheckBody(pendingEmail)}</p>
          {notice && <p className="form-notice" role="status">{notice}</p>}
          <button className="btn btn-gold btn-wide" onClick={resendVerification}>{t.account.resend}</button>
          <button type="button" className="link-button auth-switch" onClick={() => switchMode('signin')}>{t.account.backToSignIn}</button>
        </div>
      </div>
    );
  }

  // --- Auth forms ---
  if (!user) {
    const title = mode === 'signin' ? t.account.signIn : mode === 'register' ? t.account.register : t.account.forgotTitle;
    return (
      <div className="page account-page">
        <h1 className="page-title">{title}</h1>
        <form className="auth-form" onSubmit={submit} noValidate>
          {mode === 'forgot' && <p className="muted auth-intro">{t.account.forgotIntro}</p>}
          {mode === 'register' && (
            <Field id="ac-name" label={t.account.name}>
              {({ id }) => <input id={id} className="input" autoComplete="name" value={form.name} onChange={set('name')} />}
            </Field>
          )}
          <Field id="ac-email" label={t.account.email} required error={errors.email}>
            {({ id, describedBy, invalid }) => (
              <input id={id} className="input" type="email" autoComplete="email" aria-invalid={invalid}
                aria-describedby={describedBy} value={form.email} onChange={set('email')} />
            )}
          </Field>
          {mode !== 'forgot' && (
            <Field id="ac-password" label={t.account.password} required error={errors.password}
              hint={mode === 'register' ? t.account.passwordHint : undefined}>
              {({ id, describedBy, invalid }) => (
                <input id={id} className="input" type="password"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  aria-invalid={invalid} aria-describedby={describedBy} value={form.password} onChange={set('password')} />
              )}
            </Field>
          )}
          {mode === 'register' && (
            <Field id="ac-confirm_password" label={t.account.confirmPassword} required error={errors.confirm_password}>
              {({ id, describedBy, invalid }) => (
                <input id={id} className="input" type="password" autoComplete="new-password"
                  aria-invalid={invalid} aria-describedby={describedBy} value={form.confirm_password} onChange={set('confirm_password')} />
              )}
            </Field>
          )}
          {mode === 'register' && (
            <label className="checkbox-row">
              <input type="checkbox" checked={form.marketing_opt_in} onChange={set('marketing_opt_in')} />
              <span>{t.account.marketingOptIn}</span>
            </label>
          )}
          {mode === 'signin' && (
            <button type="button" className="link-button forgot-link" onClick={() => switchMode('forgot')}>{t.account.forgotLink}</button>
          )}
          {notice && <p className="form-notice" role="status">{notice}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-gold btn-wide" type="submit" disabled={busy}>
            {busy ? '…' : mode === 'signin' ? t.account.signInCta : mode === 'register' ? t.account.registerCta : t.account.forgotCta}
          </button>
          {mode === 'forgot' ? (
            <button type="button" className="link-button auth-switch" onClick={() => switchMode('signin')}>{t.account.backToSignIn}</button>
          ) : (
            <button type="button" className="link-button auth-switch" onClick={() => switchMode(mode === 'signin' ? 'register' : 'signin')}>
              {mode === 'signin' ? t.account.switchToRegister : t.account.switchToSignIn}
            </button>
          )}
        </form>
      </div>
    );
  }

  // --- Logged-in dashboard ---
  return (
    <div className="page account-page">
      <div className="account-head">
        <h1 className="page-title">{t.account.welcome(user.name)}</h1>
        <button className="link-button" onClick={signOut}>{t.account.signOut}</button>
      </div>
      <div className="category-pills account-tabs">
        {['orders', 'profile', 'security'].map((k) => (
          <button key={k} className={`pill ${tab === k ? 'pill-active' : ''}`} onClick={() => setTab(k)}>
            {t.account[k === 'orders' ? 'tabOrders' : k === 'profile' ? 'tabProfile' : 'tabSecurity']}
          </button>
        ))}
      </div>

      {tab === 'orders' && (
        orders.length === 0 ? <p className="muted">{t.account.noOrders}</p> : (
          <div className="order-cards">
            {orders.map((o) => (
              <div className="order-card" key={o.id}>
                <div className="order-card-head">
                  <strong>{o.order_number}</strong>
                  <span className={`status-chip status-${o.status}`}>{t.status[o.status]}</span>
                </div>
                <p className="muted">{new Date(o.created_at + 'Z').toLocaleDateString()}</p>
                <ul className="summary-lines">
                  {o.items.map((l, i) => (
                    <li key={l.key || `${l.product_id}-${l.variant_id ?? l.size}-${i}`}>
                      <div className="summary-line-main">
                        <span>{l.qty} × {l.name} <em>({l.size})</em></span><span>{money(l.unit_cents * l.qty)}</span>
                      </div>
                      <SelectionList selections={l.selections} />
                    </li>
                  ))}
                </ul>
                <div className="order-card-foot">
                  <span>{t.cart.total}: <strong>{money(o.total_cents)}</strong></span>
                  <span>{t.account.tracking}:{' '}
                    {o.tracking_number ? <strong>{o.tracking_number}</strong> : <em className="muted">{t.account.noTracking}</em>}</span>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'profile' && <ProfilePanel t={t} lang={lang} onName={(name) => setUser((u) => ({ ...u, name }))} />}
      {tab === 'security' && <SecurityPanel t={t} lang={lang} />}
    </div>
  );
}

// ---------------------------------------------------------------- profile tab

function AddressFields({ t, lang, prefix, value, onChange }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  return (
    <>
      <Field id={`${prefix}-line1`} label={t.account.addrLine1}>
        {({ id }) => <input id={id} className="input" value={value.line1 || ''} onChange={set('line1')} />}
      </Field>
      <Field id={`${prefix}-line2`} label={t.account.addrLine2}>
        {({ id }) => <input id={id} className="input" value={value.line2 || ''} onChange={set('line2')} />}
      </Field>
      <div className="field-row">
        <Field id={`${prefix}-city`} label={t.account.addrCity}>
          {({ id }) => <input id={id} className="input" value={value.city || ''} onChange={set('city')} />}
        </Field>
        <Field id={`${prefix}-state`} label={t.account.addrState}>
          {({ id }) => <input id={id} className="input" value={value.state || ''} onChange={set('state')} />}
        </Field>
      </div>
      <div className="field-row">
        <Field id={`${prefix}-postal`} label={t.account.addrPostal}>
          {({ id }) => <input id={id} className="input" value={value.postal_code || ''} onChange={set('postal_code')} />}
        </Field>
        <Field id={`${prefix}-country`} label={t.account.addrCountry}>
          {({ id }) => (
            <select id={id} className="input" value={value.country || ''} onChange={set('country')}>
              <option value="">—</option>
              {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c[lang] || c.en}</option>)}
            </select>
          )}
        </Field>
      </div>
    </>
  );
}

function ProfilePanel({ t, lang, onName }) {
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/api/account/profile').then(setP).catch(() => {}); }, []);
  if (!p) return <div className="account-panel" />;

  const set = (k, v) => setP({ ...p, [k]: v });

  const save = async (e) => {
    e.preventDefault();
    setError(null); setNotice(null);
    if (!isNonEmpty(p.name)) { setError(t.account.errors.name); return; }
    setBusy(true);
    try {
      const saved = await api.put('/api/account/profile', {
        name: p.name, phone: p.phone, marketing_opt_in: p.marketing_opt_in,
        default_shipping: p.default_shipping, default_billing: p.default_billing,
      });
      setP(saved); onName(saved.name); setNotice(t.account.profileSaved);
    } catch { setError(t.account.errors.name); }
    finally { setBusy(false); }
  };

  return (
    <form className="account-panel" onSubmit={save} noValidate>
      <h2 className="form-section-title">{t.account.profileTitle}</h2>
      <Field id="pr-name" label={t.account.name} required>
        {({ id }) => <input id={id} className="input" value={p.name} onChange={(e) => set('name', e.target.value)} />}
      </Field>
      <Field id="pr-email" label={t.account.email}>
        {({ id }) => <input id={id} className="input" value={p.email} disabled />}
      </Field>
      <Field id="pr-phone" label={t.account.phone}>
        {({ id }) => <input id={id} className="input" type="tel" value={p.phone} onChange={(e) => set('phone', e.target.value)} />}
      </Field>
      <label className="checkbox-row">
        <input type="checkbox" checked={!!p.marketing_opt_in} onChange={(e) => set('marketing_opt_in', e.target.checked)} />
        <span>{t.account.marketingOptIn}</span>
      </label>

      <h3 className="form-subsection">{t.account.defaultShipping}</h3>
      <AddressFields t={t} lang={lang} prefix="ship" value={p.default_shipping} onChange={(v) => set('default_shipping', v)} />
      <h3 className="form-subsection">{t.account.defaultBilling}</h3>
      <AddressFields t={t} lang={lang} prefix="bill" value={p.default_billing} onChange={(v) => set('default_billing', v)} />

      {notice && <p className="form-notice" role="status">{notice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn btn-gold" type="submit" disabled={busy}>{t.account.saveProfile}</button>
    </form>
  );
}

// --------------------------------------------------------------- security tab

function SecurityPanel({ t, lang }) {
  const [twofa, setTwofa] = useState(false);
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' });
  const [pwErr, setPwErr] = useState({});
  const [pwMsg, setPwMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/api/account/profile').then((p) => setTwofa(!!p.twofa_enabled)).catch(() => {}); }, []);

  const changePassword = async (e) => {
    e.preventDefault();
    setPwErr({}); setPwMsg(null);
    const errs = {};
    if (!isNonEmpty(pw.current_password)) errs.current_password = t.admin.required;
    if (!isPassword(pw.new_password)) errs.new_password = t.account.errors.password;
    if (pw.confirm !== pw.new_password) errs.confirm = t.account.passwordsMismatch;
    if (Object.keys(errs).length) { setPwErr(errs); return; }
    setBusy(true);
    try {
      await api.post('/api/account/change-password', { current_password: pw.current_password, new_password: pw.new_password });
      setPw({ current_password: '', new_password: '', confirm: '' });
      setPwMsg(t.account.passwordChanged);
    } catch (err) {
      if (err.data?.error === 'wrong_password') setPwErr({ current_password: t.account.wrongPassword });
      else setPwErr({ new_password: t.account.errors.password });
    } finally { setBusy(false); }
  };

  return (
    <div className="account-panel">
      <form onSubmit={changePassword} noValidate>
        <h2 className="form-section-title">{t.account.securityTitle}</h2>
        <Field id="sec-current" label={t.account.currentPassword} required error={pwErr.current_password}>
          {({ id }) => <input id={id} className="input" type="password" autoComplete="current-password"
            value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />}
        </Field>
        <Field id="sec-new" label={t.account.newPassword} required error={pwErr.new_password} hint={t.account.passwordHint}>
          {({ id }) => <input id={id} className="input" type="password" autoComplete="new-password"
            value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />}
        </Field>
        <Field id="sec-confirm" label={t.account.confirmNewPassword} required error={pwErr.confirm}>
          {({ id }) => <input id={id} className="input" type="password" autoComplete="new-password"
            value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />}
        </Field>
        {pwMsg && <p className="form-notice" role="status">{pwMsg}</p>}
        <button className="btn btn-gold" type="submit" disabled={busy}>{t.account.changePassword}</button>
      </form>

      <TwoFactorSetup
        ns={t.account}
        base="/api/account"
        locale={lang}
        enabled={twofa}
        onChange={setTwofa}
      />
    </div>
  );
}
