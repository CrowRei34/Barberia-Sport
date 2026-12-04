import { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { Field, isNonEmpty } from '../components/forms.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { FeedbackBar } from './AdminProducts.jsx';

const blankForm = { code: '', kind: 'percent', value: '', min_subtotal: '', max_uses: '', expires_at: '', active: true };
const FEEDBACK_MS = 6000;
const UNDO_MS = 12000;

export default function AdminPromos({ t }) {
  const [promos, setPromos] = useState([]);
  const [form, setForm] = useState(blankForm);
  const [open, setOpen] = useState(false); // the form is a step, not scenery
  const [editingId, setEditingId] = useState(null); // null = create mode
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [feedback, setFeedback] = useState(null); // { kind, msg, undo }

  const load = () => api.get('/api/admin/promos').then(setPromos).catch(() => {});
  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(null), feedback.undo ? UNDO_MS : FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    if (errors[key]) setErrors((p) => ({ ...p, [key]: null }));
  };

  const resetForm = () => { setForm(blankForm); setEditingId(null); setErrors({}); setError(null); setOpen(false); };
  const startCreate = () => { setForm(blankForm); setEditingId(null); setErrors({}); setError(null); setOpen(true); };

  // Populate the form from an existing promo for editing (cents -> dollars).
  const startEdit = (p) => {
    setEditingId(p.id);
    setError(null);
    setErrors({});
    setOpen(true);
    setForm({
      code: p.code,
      kind: p.kind,
      value: p.kind === 'fixed' ? (p.value / 100).toFixed(2) : String(p.value),
      min_subtotal: p.min_subtotal_cents ? (p.min_subtotal_cents / 100).toFixed(2) : '',
      max_uses: p.max_uses ? String(p.max_uses) : '',
      expires_at: p.expires_at || '',
      active: !!p.active,
    });
    window.scrollTo(0, 0);
  };

  const submit = async (e) => {
    e.preventDefault();
    const fe = {};
    if (!isNonEmpty(form.code)) fe.code = t.admin.required;
    // Value: percent = whole number 1–100; fixed = positive currency (≤2 dp).
    const v = String(form.value).trim();
    if (form.kind === 'percent') {
      if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 100) fe.value = t.admin.promoValuePercent;
    } else if (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) <= 0) {
      fe.value = t.admin.promoValueFixed;
    }
    // Min subtotal: optional; if present, 0 or positive currency (≤2 dp).
    const m = String(form.min_subtotal).trim();
    if (m && (!/^\d+(\.\d{1,2})?$/.test(m) || Number(m) < 0)) fe.min_subtotal = t.admin.promoMinError;
    if (Object.keys(fe).length) { setErrors(fe); return; }

    setError(null);
    const payload = {
      code: form.code,
      kind: form.kind,
      // Percent stays as points; fixed is dollars -> cents, mirroring the DB.
      value: form.kind === 'fixed' ? Math.round(Number(form.value) * 100) : Math.round(Number(form.value)),
      min_subtotal_cents: form.min_subtotal ? Math.round(Number(form.min_subtotal) * 100) : 0,
      max_uses: form.max_uses ? Number(form.max_uses) : null,
      expires_at: form.expires_at || null,
      active: form.active,
    };
    try {
      if (editingId) await api.put(`/api/admin/promos/${editingId}`, payload);
      else await api.post('/api/admin/promos', payload);
      const code = form.code.toUpperCase();
      resetForm();
      setFeedback({ kind: 'success', msg: t.admin.discountSaved(code) });
      load();
    } catch (err) {
      setError(err.data?.error || err.message);
    }
  };

  const toggle = async (p) => {
    const next = !p.active;
    setPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, active: next } : x)));
    try {
      await api.patch(`/api/admin/promos/${p.id}/active`, { active: next });
      setFeedback({
        kind: 'success',
        msg: next ? t.admin.discountActivated(p.code) : t.admin.discountDeactivated(p.code),
        undo: () => toggle({ ...p, active: next }),
      });
      load();
    } catch {
      setPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, active: p.active } : x)));
      setFeedback({ kind: 'error', msg: t.admin.actionFailed });
    }
  };

  const confirmDelete = async () => {
    const p = toDelete;
    setToDelete(null);
    try {
      await api.del(`/api/admin/promos/${p.id}`);
      if (editingId === p.id) resetForm();
      setFeedback({ kind: 'success', msg: t.admin.discountDeleted(p.code) });
      load();
    } catch {
      setFeedback({ kind: 'error', msg: t.admin.actionFailed });
    }
  };

  return (
    <div>
      <div className="admin-page-head">
        <h1>{t.admin.promos}</h1>
        {!open && <button className="btn btn-gold" onClick={startCreate}>{t.admin.newPromo}</button>}
      </div>

      <FeedbackBar t={t} feedback={feedback} onDismiss={() => setFeedback(null)} />

      {open && (
        <form className="admin-card admin-discount-form" onSubmit={submit} noValidate>
          <h2>{editingId ? t.admin.editPromo : t.admin.newPromo}</h2>
          <div className="field-row">
            <Field id="pm-code" label={t.admin.codeField} required error={errors.code}>
              {({ id }) => <input id={id} className="input" value={form.code} onChange={set('code')} placeholder="SPRING20" />}
            </Field>
            <Field id="pm-kind" label={t.admin.kindField}>
              {({ id }) => (
                <select id={id} className="input" value={form.kind} onChange={set('kind')}>
                  <option value="percent">{t.admin.percentOff}</option>
                  <option value="fixed">{t.admin.fixedOff}</option>
                </select>
              )}
            </Field>
            <Field id="pm-value" label={`${t.admin.valueField} (${form.kind === 'percent' ? '%' : '$'})`} required error={errors.value}>
              {({ id, invalid }) => (
                form.kind === 'percent'
                  ? <input id={id} className="input" type="number" min="1" max="100" step="1" aria-invalid={invalid} value={form.value} onChange={set('value')} />
                  : <div className="price-input"><span className="price-prefix">$</span>
                      <input id={id} className="input" inputMode="decimal" placeholder="25.00" aria-invalid={invalid} value={form.value} onChange={set('value')} /></div>
              )}
            </Field>
          </div>
          <div className="field-row">
            <Field id="pm-min" label={`${t.admin.minSubtotal} ($)`} error={errors.min_subtotal}>
              {({ id, invalid }) => (
                <div className="price-input"><span className="price-prefix">$</span>
                  <input id={id} className="input" inputMode="decimal" placeholder="0.00" aria-invalid={invalid} value={form.min_subtotal} onChange={set('min_subtotal')} /></div>
              )}
            </Field>
            <Field id="pm-max" label={t.admin.maxUses}>
              {({ id }) => <input id={id} className="input" type="number" min="1" value={form.max_uses} onChange={set('max_uses')} />}
            </Field>
            <Field id="pm-exp" label={t.admin.expiresAt}>
              {({ id }) => <input id={id} className="input" type="date" value={form.expires_at} onChange={set('expires_at')} />}
            </Field>
          </div>
          {editingId && (
            <label className="checkbox-row">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              <span>{t.admin.active}</span>
            </label>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="admin-form-actions">
            <button className="btn btn-gold" type="submit">{editingId ? t.admin.save : t.admin.create}</button>
            <button className="btn btn-ghost-dark" type="button" onClick={resetForm}>{t.admin.cancel}</button>
          </div>
        </form>
      )}

      {promos.length === 0 ? (
        <div className="admin-empty">
          <p className="muted">{t.admin.noPromos}</p>
          {!open && <button className="btn btn-gold btn-sm" onClick={startCreate}>{t.admin.newPromo}</button>}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t.admin.codeField}</th>
                <th>{t.admin.valueField}</th>
                <th>{t.admin.minSubtotalColumn}</th>
                <th>{t.admin.uses}</th>
                <th className="admin-col-mid">{t.admin.statusLabel}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {promos.map((p) => (
                <tr key={p.id} className={p.active ? '' : 'row-hidden'}>
                  <td><strong>{p.code}</strong></td>
                  <td>{p.kind === 'percent' ? `${p.value}%` : money(p.value)}</td>
                  <td>{p.min_subtotal_cents ? money(p.min_subtotal_cents) : '—'}</td>
                  <td>{p.uses}{p.max_uses ? ` / ${p.max_uses}` : ''}</td>
                  <td className="admin-col-mid">
                    <button
                      className={`visibility-switch visibility-switch-${p.active ? 'on' : 'off'}`}
                      aria-pressed={!!p.active}
                      title={p.active ? t.admin.deactivate : t.admin.activate}
                      onClick={() => toggle(p)}
                    >
                      {p.active ? t.admin.active : t.admin.inactive}
                    </button>
                    {p.expires_at && <span className="admin-expiry">{p.expires_at}</span>}
                  </td>
                  <td className="admin-row-actions">
                    <button className="btn btn-ghost-dark btn-xs" onClick={() => startEdit(p)}>{t.admin.edit}</button>
                    <button className="link-button link-danger" onClick={() => setToDelete(p)}>{t.admin.delete}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t.admin.confirmDeleteTitle}
        body={toDelete ? t.admin.confirmDeleteBody(toDelete.code) : ''}
        confirmLabel={t.admin.confirmDelete}
        cancelLabel={t.admin.cancel}
        danger
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
