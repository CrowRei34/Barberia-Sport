import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Field, isNonEmpty, isPassword } from '../components/forms.jsx';
import TwoFactorSetup from '../components/TwoFactorSetup.jsx';

// Admin's own profile + security: display name, password change (requires the
// current password), and email 2FA (password → emailed code → enabled).
export default function AdminSettings({ t, onName }) {
  const { lang } = useStore();
  const [profile, setProfile] = useState(null);
  const [name, setName] = useState('');
  const [nameMsg, setNameMsg] = useState(null);
  const [nameErr, setNameErr] = useState(null);

  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' });
  const [pwErr, setPwErr] = useState({});
  const [pwMsg, setPwMsg] = useState(null);

  useEffect(() => {
    api.get('/api/admin/profile').then((p) => { setProfile(p); setName(p.name); }).catch(() => {});
  }, []);
  if (!profile) return <div className="admin-card" />;

  const saveName = async (e) => {
    e.preventDefault();
    setNameMsg(null); setNameErr(null);
    if (!isNonEmpty(name)) { setNameErr(t.admin.required); return; }
    try {
      const r = await api.put('/api/admin/profile', { name });
      setName(r.name); onName(r.name); setNameMsg(t.admin.profileSaved);
    } catch { setNameErr(t.admin.required); }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setPwErr({}); setPwMsg(null);
    const errs = {};
    if (!isNonEmpty(pw.current_password)) errs.current_password = t.admin.required;
    if (!isPassword(pw.new_password)) errs.new_password = t.account.errors.password;
    if (pw.confirm !== pw.new_password) errs.confirm = t.account.passwordsMismatch;
    if (Object.keys(errs).length) { setPwErr(errs); return; }
    try {
      await api.post('/api/admin/change-password', { current_password: pw.current_password, new_password: pw.new_password });
      setPw({ current_password: '', new_password: '', confirm: '' });
      setPwMsg(t.admin.passwordChanged);
    } catch (err) {
      if (err.data?.error === 'wrong_password') setPwErr({ current_password: t.admin.wrongPassword });
      else setPwErr({ new_password: t.account.errors.password });
    }
  };

  return (
    <div className="admin-settings">
      <div className="admin-page-head"><h1>{t.admin.settings}</h1></div>

      <form className="admin-card admin-settings-card" onSubmit={saveName} noValidate>
        <h2>{t.admin.profileTitle}</h2>
        <Field id="as-email" label={t.admin.email}>
          {({ id }) => <input id={id} className="input" value={profile.email} disabled />}
        </Field>
        <Field id="as-name" label={t.admin.displayName} required error={nameErr}>
          {({ id }) => <input id={id} className="input" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        {nameMsg && <p className="form-notice" role="status">{nameMsg}</p>}
        <button className="btn btn-gold" type="submit">{t.admin.saveProfile}</button>
      </form>

      <form className="admin-card admin-settings-card" onSubmit={changePassword} noValidate>
        <h2>{t.admin.securityTitle}</h2>
        <Field id="as-cur" label={t.admin.currentPassword} required error={pwErr.current_password}>
          {({ id }) => <input id={id} className="input" type="password" autoComplete="current-password"
            value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />}
        </Field>
        <Field id="as-new" label={t.admin.newPassword} required error={pwErr.new_password} hint={t.account.passwordHint}>
          {({ id }) => <input id={id} className="input" type="password" autoComplete="new-password"
            value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />}
        </Field>
        <Field id="as-conf" label={t.account.confirmNewPassword} required error={pwErr.confirm}>
          {({ id }) => <input id={id} className="input" type="password" autoComplete="new-password"
            value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />}
        </Field>
        {pwMsg && <p className="form-notice" role="status">{pwMsg}</p>}
        <button className="btn btn-gold" type="submit">{t.admin.changePassword}</button>
      </form>

      <div className="admin-card admin-settings-card">
        <TwoFactorSetup
          ns={t.admin}
          base="/api/admin"
          locale={lang}
          enabled={!!profile.twofa_enabled}
          onChange={(v) => setProfile({ ...profile, twofa_enabled: v })}
        />
      </div>
    </div>
  );
}
