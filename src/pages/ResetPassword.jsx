import { useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { api } from '../api.js';
import { Field, isPassword, focusFirstError } from '../components/forms.jsx';

// Opened from the emailed reset link: /account/reset?token=…
export default function ResetPassword({ t }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  const [tokenValid, setTokenValid] = useState(null); // null = checking
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) { setTokenValid(false); return; }
    api.get(`/api/account/reset-valid?token=${encodeURIComponent(token)}`)
      .then((r) => setTokenValid(r.valid))
      .catch(() => setTokenValid(false));
  }, [token]);

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: null }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const fe = {};
    if (!isPassword(form.password)) fe.password = t.account.errors.password;
    if (form.confirm !== form.password) fe.confirm = t.account.passwordsMismatch;
    if (Object.keys(fe).length) {
      setErrors(fe);
      focusFirstError({ 'rp-password': fe.password, 'rp-confirm': fe.confirm }, ['rp-password', 'rp-confirm']);
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/account/reset-password', { token, password: form.password });
      setDone(true);
      setTimeout(() => navigate(ROUTES.account), 1800);
    } catch (err) {
      if (err.data?.error === 'password_too_short') setErrors({ password: t.account.errors.password });
      else setTokenValid(false);
    } finally {
      setBusy(false);
    }
  };

  if (tokenValid === null) return <div className="page" />;

  if (done) {
    return (
      <div className="page account-page">
        <h1 className="page-title">{t.account.resetTitle}</h1>
        <p className="form-notice" role="status">{t.account.resetSuccess}</p>
        <Link to={ROUTES.account} className="btn btn-gold">{t.account.title}</Link>
      </div>
    );
  }

  if (!tokenValid) {
    return (
      <div className="page account-page">
        <h1 className="page-title">{t.account.resetTitle}</h1>
        <p className="form-error" role="alert">{t.account.resetInvalid}</p>
        <Link to={ROUTES.account} className="btn btn-gold">{t.account.backToSignIn}</Link>
      </div>
    );
  }

  return (
    <div className="page account-page">
      <h1 className="page-title">{t.account.resetTitle}</h1>
      <form className="auth-form" onSubmit={submit} noValidate>
        <p className="muted auth-intro">{t.account.resetIntro}</p>
        <Field id="rp-password" label={t.account.newPassword} required error={errors.password} hint={t.account.passwordHint}>
          {({ id, describedBy, invalid }) => (
            <input id={id} className="input" type="password" autoComplete="new-password"
              aria-invalid={invalid} aria-describedby={describedBy} value={form.password} onChange={set('password')} />
          )}
        </Field>
        <Field id="rp-confirm" label={t.account.confirmPassword} required error={errors.confirm}>
          {({ id, describedBy, invalid }) => (
            <input id={id} className="input" type="password" autoComplete="new-password"
              aria-invalid={invalid} aria-describedby={describedBy} value={form.confirm} onChange={set('confirm')} />
          )}
        </Field>
        <button className="btn btn-gold btn-wide" type="submit" disabled={busy}>
          {busy ? '…' : t.account.resetCta}
        </button>
        <Link to={ROUTES.account} className="link-button auth-switch">{t.account.backToSignIn}</Link>
      </form>
    </div>
  );
}
