import { useEffect } from 'react';

// Floating toast with an optional action button (e.g. Undo). Auto-dismisses
// after `duration` ms. Rendered fixed at the bottom of the viewport.
export default function Toast({ message, actionLabel, onAction, onDismiss, duration = 5000 }) {
  useEffect(() => {
    const id = setTimeout(onDismiss, duration);
    return () => clearTimeout(id);
  }, [message, duration, onDismiss]);

  return (
    <div className="toast" role="status" aria-live="polite">
      <span className="toast-message">{message}</span>
      {actionLabel && (
        <button className="toast-action" onClick={onAction}>{actionLabel}</button>
      )}
      <button className="toast-close" aria-label="Dismiss" onClick={onDismiss}>×</button>
    </div>
  );
}
