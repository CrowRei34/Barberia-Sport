// Shared form primitives: field-level validation display with accessible
// labels/aria wiring, plus small validators reused across every form.

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const isEmail = (v) => EMAIL_RE.test(String(v || '').trim());
export const isNonEmpty = (v) => String(v || '').trim().length > 0;
export const PASSWORD_MIN = 8;
export const isPassword = (v) => String(v || '').length >= PASSWORD_MIN;

// A labelled input that renders its own inline error and wires up
// aria-invalid / aria-describedby so screen readers announce the message.
export function Field({ id, label, error, hint, children, required }) {
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'field-invalid' : ''}`}>
      {label && (
        <label htmlFor={id}>
          {label}{required ? ' *' : ''}
        </label>
      )}
      {typeof children === 'function' ? children({ id, describedBy, invalid: !!error }) : children}
      {hint && !error && <p className="field-hint" id={hintId}>{hint}</p>}
      {error && <p className="field-error" id={errId} role="alert">{error}</p>}
    </div>
  );
}

// Focuses the first field in `order` that has an error, by element id.
export function focusFirstError(errors, order) {
  const first = order.find((k) => errors[k]);
  if (first) {
    const el = document.getElementById(first);
    if (el) el.focus();
  }
}
