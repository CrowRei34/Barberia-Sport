import { config } from './env.js';

// ---------------------------------------------------------------------------
// Security headers. Applied to every response. CSP and HSTS are production-only
// (in dev the SPA is served by Vite, and HSTS over http would be pointless).
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  // https: because admins may set product image_url to any external image link
  // (and Stripe's fraud tooling loads pixels from *.stripe.com); data: for the
  // admin form's local upload preview. Scripts/connections stay locked down.
  "img-src 'self' data: https:",
  "font-src 'self' https://fonts.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "script-src 'self' https://js.stripe.com",
  "connect-src 'self' https://api.stripe.com",
  "frame-src https://js.stripe.com https://hooks.stripe.com",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (config.isProd) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}

// ---------------------------------------------------------------------------
// Same-origin guard for state-changing API requests. SameSite=Lax already
// blocks cross-site cookie POSTs on modern browsers; this adds defence in depth
// (and covers same-site subdomains). Compares hostnames only so the dev proxy
// (:5173 -> :8787) still matches. Non-browser callers (no Origin) are allowed.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export function originGuard(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const originHost = new URL(origin).hostname;
    const reqHost = String(req.headers.host || '').split(':')[0];
    if (originHost !== reqHost) return res.status(403).json({ error: 'bad_origin' });
  } catch {
    return res.status(403).json({ error: 'bad_origin' });
  }
  next();
}

// ---------------------------------------------------------------------------
// In-memory sliding-window rate limiter middleware factory. Adequate for a
// single-process deploy (mirrors the forgot-password limiter in auth.js); swap
// for a shared store if scaling horizontally.
export function rateLimit({ windowMs, max, message = 'too_many_requests' }) {
  const hits = new Map(); // ip -> number[] (timestamps)
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    recent.push(now);
    hits.set(ip, recent);
    // Opportunistic cleanup so the map doesn't grow unbounded.
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
    if (recent.length > max) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
      return res.status(429).json({ error: message });
    }
    next();
  };
}
