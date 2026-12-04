import { useState } from 'react';
import { ROUTES } from '../routes.js';

// Shares a product's public URL. Uses the native Web Share sheet when available
// (mobile / secure contexts); otherwise copies the link to the clipboard with a
// brief "copied" confirmation, and finally falls back to a prompt when neither
// API is available (e.g. plain-http contexts).
export default function ShareButton({ slug, url, name, t, variant = 'full', className = '', labelOverride }) {
  const [copied, setCopied] = useState(false);

  const share = async (e) => {
    // Product cards wrap the whole tile in a <Link>; don't navigate on share.
    e.preventDefault();
    e.stopPropagation();
    const shareUrl = url || `${window.location.origin}${ROUTES.productUrl(slug)}`;
    if (navigator.share) {
      try { await navigator.share({ title: name, url: shareUrl }); } catch { /* user cancelled */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt(t.product.shareCopy, shareUrl);
    }
  };

  const label = copied ? t.product.shareCopied : (labelOverride || t.product.share);
  // 'link' matches the plain text link-buttons (admin rows); 'icon' is a bare
  // glyph (storefront cards); 'full' is an icon + label pill (detail page).
  const cls = variant === 'link' ? 'link-button copy-link-text' : `copy-link-btn copy-link-btn-${variant}`;
  return (
    <button
      type="button"
      className={`${cls} ${copied ? 'is-copied' : ''} ${className}`}
      onClick={share}
      aria-label={t.product.share}
      title={t.product.share}
    >
      {variant !== 'link' && (
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
          <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
            d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4M18 8a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM6 14.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM18 21a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
        </svg>
      )}
      {variant !== 'icon' && <span>{label}</span>}
    </button>
  );
}
