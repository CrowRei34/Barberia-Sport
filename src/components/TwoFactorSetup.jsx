import { useState } from 'react';
import { api } from '../api.js';
import { Field } from './forms.jsx';

// Turning 2FA ON is a two-step flow: confirm the password (which only asks the
// server to email a one-time code), then confirm that code. The server enables
// 2FA solely on the code step, so a password alone never activates it and
// abandoning the flow leaves 2FA off. Turning it OFF needs only the password.
//
// `ns` is the i18n namespace (t.account or t.admin — both expose the same 2FA
// keys) and `base` is the API prefix (/api/account or /api/admin), so customers
// and admins share one implementation.
export default function TwoFactorSetup({ ns, base, locale, enabled, onChange }) {
  const [step, setStep] = useState('idle'); // idle | password | code
  const [mode, setMode] = useState('enable'); // enable | disable
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const reset = () => { setStep('idle'); setPassword(''); setCode(''); setErr(null); setBusy(false); };
  const start = (m) => { setMode(m); setStep('password'); setErr(null); setMsg(null); setPassword(''); setCode(''); };

  const failure = (e) => {
    const code = e.data?.error;
    if (code === 'wrong_password') return ns.wrongPassword;
    if (code === 'too_many_requests') return ns.twofaTooMany;
    if (code === 'invalid_code') return ns.invalidCode;
    return ns.invalidCode;
  };

  const submitPassword = async (e) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      if (mode === 'disable') {
        const r = await api.post(`${base}/2fa/disable`, { password });
        onChange(r.twofa_enabled);
        reset();
        setMsg(ns.twofaDisabled);
      } else {
        // Only requests the emailed code — 2FA is NOT enabled yet.
        await api.post(`${base}/2fa/request`, { password, locale });
        setStep('code');
      }
    } catch (e2) {
      setErr(failure(e2));
    } finally { setBusy(false); }
  };

  const submitCode = async (e) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const r = await api.post(`${base}/2fa/confirm`, { password, code: code.trim() });
      onChange(r.twofa_enabled);
      reset();
      setMsg(ns.twofaEnabled);
    } catch (e2) {
      setErr(failure(e2));
    } finally { setBusy(false); }
  };

  const resend = async () => {
    setErr(null); setMsg(null);
    try {
      await api.post(`${base}/2fa/request`, { password, locale });
      setMsg(ns.codeResent);
    } catch (e2) { setErr(failure(e2)); }
  };

  return (
    <div className="twofa-section">
      <h2 className="form-section-title">{ns.twofaTitleSection}</h2>
      <p className="muted">{ns.twofaHint}</p>
      <p className="twofa-status">
        <span className={`status-chip ${enabled ? 'status-paid' : ''}`}>{enabled ? ns.twofaOn : ns.twofaOff}</span>
      </p>

      {step === 'idle' && (
        <>
          <button type="button" className="btn btn-ghost-dark" onClick={() => start(enabled ? 'disable' : 'enable')}>
            {enabled ? ns.twofaDisable : ns.twofaEnable}
          </button>
          {msg && <p className="form-notice" role="status">{msg}</p>}
        </>
      )}

      {step === 'password' && (
        <form className="twofa-confirm" onSubmit={submitPassword} noValidate>
          <Field id="twofa-password" label={ns.twofaConfirmPassword} error={err}>
            {({ id, describedBy, invalid }) => (
              <input id={id} className="input" type="password" autoComplete="current-password"
                aria-invalid={invalid} aria-describedby={describedBy}
                value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            )}
          </Field>
          <div className="admin-form-actions">
            <button className="btn btn-gold" type="submit" disabled={busy || !password}>
              {mode === 'disable' ? ns.confirm : ns.twofaSendCode}
            </button>
            <button className="btn btn-ghost-dark" type="button" onClick={reset}>{ns.cancel}</button>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form className="twofa-confirm" onSubmit={submitCode} noValidate>
          <p className="form-notice" role="status">{ns.twofaCodeSentHint}</p>
          <Field id="twofa-code" label={ns.code} error={err}>
            {({ id, describedBy, invalid }) => (
              <input id={id} className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                aria-invalid={invalid} aria-describedby={describedBy}
                value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
            )}
          </Field>
          <div className="admin-form-actions">
            <button className="btn btn-gold" type="submit" disabled={busy || !code}>{ns.confirm}</button>
            <button className="btn btn-ghost-dark" type="button" onClick={reset}>{ns.cancel}</button>
          </div>
          {msg && <p className="form-notice" role="status">{msg}</p>}
          <button type="button" className="link-button auth-switch" onClick={resend}>{ns.resendCode}</button>
        </form>
      )}
    </div>
  );
}
