import { useEffect, useState } from 'react';
import { Routes, Route, NavLink, Link, Navigate } from 'react-router-dom';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Field, isEmail, isNonEmpty, focusFirstError } from '../components/forms.jsx';
import AdminOrders from './AdminOrders.jsx';
import AdminOrderDetail from './AdminOrderDetail.jsx';
import AdminProducts from './AdminProducts.jsx';
import AdminPromos from './AdminPromos.jsx';
import AdminSettings from './AdminSettings.jsx';
import AdminAppointments from './AdminAppointments.jsx';

export default function AdminApp({ t }) {
  const { lang, setLang } = useStore();
  const [user, setUser] = useState(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    api.get('/api/admin/me').then(setUser).catch(() => {}).finally(() => setChecked(true));
  }, []);

  if (!checked) return <div className="admin-shell" />;
  if (!user) return <AdminLogin t={t} onLogin={setUser} />;

  const signOut = async () => {
    await api.post('/api/admin/logout');
    setUser(null);
  };

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <Link to="/admin" className="admin-brand">
          <span className="admin-shop-logo"><img src="/assets/chicago-transparente.png" alt="" /></span>
          <span>Chicago Sport</span>
        </Link>
        <nav className="admin-nav">
          <NavLink to="/admin/citas">Citas</NavLink>
          <NavLink to="/admin/settings">{t.admin.settings}</NavLink>
        </nav>
        <div className="admin-header-right">
          <button
            className="lang-toggle"
            onClick={() => setLang(lang === 'en' ? 'es' : 'en')}
            aria-label={lang === 'en' ? 'Cambiar a español' : 'Switch to English'}
          >
            {lang === 'en' ? 'ES' : 'EN'}
          </button>
          <span className="muted">{user.email}</span>
          <button className="link-button" onClick={signOut}>{t.admin.signOut}</button>
        </div>
      </header>
      <main className="admin-main">
        <Routes>
          <Route path="citas" element={<AdminAppointments />} />
          <Route index element={<Navigate to="/admin/citas" replace />} />
          <Route path="orders/:id" element={<AdminOrderDetail t={t} />} />
          <Route path="products" element={<AdminProducts t={t} />} />
          <Route path="promos" element={<AdminPromos t={t} />} />
          <Route path="settings" element={<AdminSettings t={t} onName={(name) => setUser((u) => ({ ...u, name }))} />} />
          <Route path="*" element={<Navigate to="/admin/citas" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function AdminLogin({ t, onLogin }) {
  const { lang } = useStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState('creds'); // creds | twofa
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const fe = {};
    if (!isEmail(email)) fe.email = t.account.errors.email;
    if (!isNonEmpty(password)) fe.password = t.admin.required;
    if (Object.keys(fe).length) {
      setErrors(fe);
      focusFirstError({ 'seller-email': fe.email, 'seller-password': fe.password }, ['seller-email', 'seller-password']);
      return;
    }
    setBusy(true); setError(null);
    try {
      const user = await api.post('/api/admin/login', { email, password, locale: lang });
      if (user.twofa_required) { setStage('twofa'); setBusy(false); return; }
      onLogin(user);
    } catch {
      setError(t.admin.invalidCredentials);
    } finally { setBusy(false); }
  };

  const verify = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const user = await api.post('/api/admin/login/2fa', { email, password, code: code.trim() });
      onLogin(user);
    } catch { setError(t.admin.invalidCode); }
    finally { setBusy(false); }
  };

  const resend = async () => {
    await api.post('/api/admin/login/resend-code', { email, password, locale: lang }).catch(() => {});
    setNotice(t.admin.codeResent);
  };

  if (stage === 'twofa') {
    return (
      <div className="admin-login">
        <form className="admin-login-card" onSubmit={verify} noValidate>
          <span className="admin-shop-logo admin-login-mark"><img src="/assets/chicago-transparente.png" alt="" /></span>
          <h1>{t.admin.twofaLoginTitle}</h1>
          <p className="muted" style={{ textAlign: 'center', marginBottom: 16 }}>{t.admin.twofaLoginSent(email)}</p>
          <Field id="seller-code" label={t.admin.code} required error={error}>
            {({ id }) => <input id={id} className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
              value={code} onChange={(e) => setCode(e.target.value)} />}
          </Field>
          {notice && <p className="form-notice" role="status">{notice}</p>}
          <button className="btn btn-gold btn-wide" type="submit" disabled={busy}>{t.admin.verifyCode}</button>
          <button type="button" className="link-button auth-switch" onClick={resend}>{t.admin.resendCode}</button>
        </form>
      </div>
    );
  }

  return (
    <div className="admin-login">
      <form className="admin-login-card" onSubmit={submit} noValidate>
        <span className="admin-shop-logo admin-login-mark"><img src="/assets/chicago-transparente.png" alt="" /></span>
        <h1>{t.admin.signIn}</h1>
        <Field id="seller-email" label={t.admin.email} required error={errors.email}>
          {({ id, describedBy, invalid }) => (
            <input id={id} className="input" type="email" autoComplete="username" aria-invalid={invalid}
              aria-describedby={describedBy} value={email}
              onChange={(e) => { setEmail(e.target.value); if (errors.email) setErrors((p) => ({ ...p, email: null })); }} />
          )}
        </Field>
        <Field id="seller-password" label={t.admin.password} required error={errors.password}>
          {({ id, describedBy, invalid }) => (
            <input id={id} className="input" type="password" autoComplete="current-password" aria-invalid={invalid}
              aria-describedby={describedBy} value={password}
              onChange={(e) => { setPassword(e.target.value); if (errors.password) setErrors((p) => ({ ...p, password: null })); }} />
          )}
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn btn-gold btn-wide" type="submit" disabled={busy}>{t.admin.signInCta}</button>
      </form>
    </div>
  );
}
