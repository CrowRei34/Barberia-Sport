import { Router } from 'express';
import { db, parseOrder } from '../db.js';
import { links } from '../links.js';
import {
  createSession, destroySession, currentUser, verifyLogin, hashPassword, requireCustomer,
  passwordError, createPasswordResetToken, consumePasswordResetToken, resetTokenValid, rateLimit,
  createVerificationToken, consumeVerificationToken,
  createLoginCode, verifyLoginCode, verifyUserPassword,
} from '../auth.js';
import { sanitizeOrder } from './checkout.js';
import { sendPasswordReset, sendEmailVerification, sendLoginCode } from '../mailer.js';

export const account = Router();

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Shared helpers so customer and admin routes issue/verify 2FA identically.
export function safeAddress(value) {
  const a = value && typeof value === 'object' ? value : {};
  const pick = (k) => String(a[k] || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200);
  return { line1: pick('line1'), line2: pick('line2'), city: pick('city'), state: pick('state'), postal_code: pick('postal_code'), country: pick('country') };
}

// Only allow a same-site relative path as a post-verification redirect, so the
// emailed link can't be turned into an open-redirect to another host.
function safeRedirect(value) {
  const r = String(value || '');
  return /^\/(?!\/)[^\s]*$/.test(r) ? r : null;
}

async function issueVerification(user, locale, redirect = null) {
  const token = createVerificationToken(user.id);
  await sendEmailVerification({ ...user, locale }, links.verify(token, redirect));
}

// Registration creates a customer but leaves it UNVERIFIED and does not sign the
// user in. A verification email is sent; the account can only be used after the
// emailed link is confirmed.
account.post('/api/account/register', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const name = String(req.body.name || '').trim();
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'invalid_email' });
  const pwErr = passwordError(password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'email_taken' });
  }
  const result = db.prepare(
    "INSERT INTO users (email, password_hash, name, role, marketing_opt_in, email_verified) VALUES (?, ?, ?, 'customer', ?, 0)"
  ).run(email, hashPassword(password), name, req.body.marketing_opt_in ? 1 : 0);
  // Carry the post-verification redirect (e.g. back to checkout) into the link.
  await issueVerification({ id: Number(result.lastInsertRowid), email, name }, locale, safeRedirect(req.body.redirect));
  res.json({ pending_verification: true, email });
});

// Confirms an emailed verification token: marks the account verified, signs the
// customer in, and adopts any guest orders placed with their email.
account.post('/api/account/verify', (req, res) => {
  const user = consumeVerificationToken(String(req.body.token || ''));
  if (!user) return res.status(400).json({ error: 'invalid_or_expired_token' });
  db.prepare('UPDATE orders SET user_id = ? WHERE email = ? AND user_id IS NULL').run(user.id, user.email);
  createSession(res, user.id);
  res.json({ email: user.email, name: user.name });
});

// Resend a verification email. Rate-limited and non-enumerating: always returns
// ok, and only actually sends when an unverified account exists.
account.post('/api/account/resend-verification', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!rateLimit(`verify:ip:${ip}`, 5, 15 * 60_000) || !rateLimit(`verify:email:${email}`, 3, 15 * 60_000)) {
    return res.status(429).json({ error: 'too_many_requests' });
  }
  if (EMAIL_RE.test(email)) {
    const user = db.prepare("SELECT id, email, name FROM users WHERE email = ? AND role = 'customer' AND email_verified = 0").get(email);
    if (user) await issueVerification(user, locale, safeRedirect(req.body.redirect));
  }
  res.json({ ok: true });
});

// Forgot password: always responds the same way regardless of whether the
// email exists, so it can't be used to enumerate accounts.
account.post('/api/account/forgot-password', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  // Rate limit by IP and by email to blunt abuse and email-bombing.
  if (!rateLimit(`forgot:ip:${ip}`, 5, 15 * 60_000) || !rateLimit(`forgot:email:${email}`, 3, 15 * 60_000)) {
    return res.status(429).json({ error: 'too_many_requests' });
  }
  if (EMAIL_RE.test(email)) {
    const user = db.prepare("SELECT id, email, name FROM users WHERE email = ? AND role = 'customer'").get(email);
    if (user) {
      const token = createPasswordResetToken(user.id);
      const resetUrl = links.reset(token);
      await sendPasswordReset({ ...user, locale }, resetUrl);
    }
  }
  res.json({ ok: true });
});

// Verifies a token without consuming it, so the reset page can show a clear
// "this link expired" state before the user types a new password.
account.get('/api/account/reset-valid', (req, res) => {
  res.json({ valid: resetTokenValid(String(req.query.token || '')) });
});

account.post('/api/account/reset-password', (req, res) => {
  const token = String(req.body.token || '');
  const password = String(req.body.password || '');
  const pwErr = passwordError(password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  const user = consumePasswordResetToken(token, hashPassword(password));
  if (!user) return res.status(400).json({ error: 'invalid_or_expired_token' });
  // Log the customer straight in, and re-adopt any guest orders for safety.
  db.prepare('UPDATE orders SET user_id = ? WHERE email = ? AND user_id IS NULL').run(user.id, user.email);
  createSession(res, user.id);
  res.json({ email: user.email, name: user.name });
});

function finishCustomerLogin(res, user) {
  // Adopt any guest orders placed with this email — a returning customer who
  // checked out as a guest then signs in should still see those orders.
  db.prepare('UPDATE orders SET user_id = ? WHERE email = ? AND user_id IS NULL').run(user.id, user.email);
  createSession(res, user.id);
  return { email: user.email, name: user.name };
}

account.post('/api/account/login', async (req, res) => {
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  const user = verifyLogin(req.body.email, req.body.password);
  if (!user || user.role !== 'customer') return res.status(401).json({ error: 'invalid_credentials' });
  // Unverified accounts cannot be used until the emailed link is confirmed.
  if (!user.email_verified) return res.status(403).json({ error: 'email_unverified', email: user.email });
  // With 2FA on, don't sign in yet — email a one-time code and ask for it.
  if (user.twofa_enabled) {
    await sendLoginCode({ ...user, locale }, createLoginCode(user.id));
    return res.json({ twofa_required: true, email: user.email });
  }
  res.json(finishCustomerLogin(res, user));
});

// Second step when 2FA is enabled: re-verify the password (so the code alone is
// useless) and the emailed code, then create the session.
account.post('/api/account/login/2fa', (req, res) => {
  const user = verifyLogin(req.body.email, req.body.password);
  if (!user || user.role !== 'customer' || !user.email_verified || !user.twofa_enabled) {
    return res.status(401).json({ error: 'invalid_credentials' });
  }
  if (!verifyLoginCode(user.id, req.body.code)) return res.status(401).json({ error: 'invalid_code' });
  res.json(finishCustomerLogin(res, user));
});

// Resend a fresh 2FA code. Rate-limited; only sends when the credentials are
// correct and 2FA is on, but always returns ok so it reveals nothing.
account.post('/api/account/login/resend-code', async (req, res) => {
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!rateLimit(`code:ip:${ip}`, 6, 15 * 60_000)) return res.status(429).json({ error: 'too_many_requests' });
  const user = verifyLogin(req.body.email, req.body.password);
  if (user && user.role === 'customer' && user.email_verified && user.twofa_enabled
      && rateLimit(`code:user:${user.id}`, 4, 15 * 60_000)) {
    await sendLoginCode({ ...user, locale }, createLoginCode(user.id));
  }
  res.json({ ok: true });
});

account.post('/api/account/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

account.get('/api/account/me', (req, res) => {
  const user = currentUser(req);
  if (!user || user.role !== 'customer') return res.status(401).json({ error: 'auth_required' });
  // Include the most recent order's shipping details so checkout can prefill
  // them for a returning, logged-in customer.
  const last = db.prepare(
    "SELECT customer_name, phone, ship_address FROM orders WHERE (user_id = ? OR email = ?) AND status != 'pending' ORDER BY created_at DESC LIMIT 1"
  ).get(user.id, user.email);
  const row = db.prepare('SELECT phone, default_shipping, twofa_enabled FROM users WHERE id = ?').get(user.id);
  let lastShipping = null;
  // Prefer the customer's saved default shipping address; fall back to their
  // most recent order's shipping details.
  try {
    const def = JSON.parse(row?.default_shipping || '{}');
    if (def && def.line1) lastShipping = { name: user.name, phone: row.phone, address: def };
  } catch { /* ignore */ }
  if (!lastShipping && last) {
    try { lastShipping = { name: last.customer_name, phone: last.phone, address: JSON.parse(last.ship_address) }; }
    catch { lastShipping = null; }
  }
  res.json({ email: user.email, name: user.name, twofa_enabled: !!row?.twofa_enabled, lastShipping });
});

account.get('/api/account/orders', requireCustomer, (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM orders WHERE (user_id = ? OR email = ?) AND status != \'pending\' ORDER BY created_at DESC'
  ).all(req.user.id, req.user.email);
  res.json(rows.map((r) => sanitizeOrder(parseOrder(r))));
});

// ---- Profile & security ----------------------------------------------------

function profilePayload(row) {
  const parse = (v) => { try { return JSON.parse(v || '{}'); } catch { return {}; } };
  return {
    email: row.email, name: row.name, phone: row.phone,
    marketing_opt_in: !!row.marketing_opt_in,
    twofa_enabled: !!row.twofa_enabled,
    default_shipping: parse(row.default_shipping),
    default_billing: parse(row.default_billing),
  };
}

account.get('/api/account/profile', requireCustomer, (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json(profilePayload(row));
});

account.put('/api/account/profile', requireCustomer, (req, res) => {
  const name = String(req.body.name || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120);
  const phone = String(req.body.phone || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'name_required' });
  db.prepare('UPDATE users SET name = ?, phone = ?, marketing_opt_in = ?, default_shipping = ?, default_billing = ? WHERE id = ?')
    .run(name, phone, req.body.marketing_opt_in ? 1 : 0,
      JSON.stringify(safeAddress(req.body.default_shipping)), JSON.stringify(safeAddress(req.body.default_billing)), req.user.id);
  res.json(profilePayload(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)));
});

account.post('/api/account/change-password', requireCustomer, (req, res) => {
  if (!verifyUserPassword(req.user.id, req.body.current_password)) {
    return res.status(403).json({ error: 'wrong_password' });
  }
  const pwErr = passwordError(req.body.new_password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(req.body.new_password), req.user.id);
  // Invalidate all existing sessions, then re-issue one so the user stays signed
  // in on this device while any other session is logged out.
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
  createSession(res, req.user.id);
  res.json({ ok: true });
});

// --- Enabling email 2FA is a two-step flow -----------------------------------
// Step 1: confirm the password; we email a one-time code but DO NOT enable 2FA.
// Step 2: the emailed code is confirmed; only then is 2FA turned on. A password
// alone can never enable 2FA, and abandoning the flow leaves it disabled.
account.post('/api/account/2fa/request', requireCustomer, async (req, res) => {
  const locale = req.body.locale === 'es' ? 'es' : 'en';
  if (!verifyUserPassword(req.user.id, req.body.password)) {
    return res.status(403).json({ error: 'wrong_password' });
  }
  const user = db.prepare('SELECT id, email, name, twofa_enabled FROM users WHERE id = ?').get(req.user.id);
  if (user.twofa_enabled) return res.status(400).json({ error: 'already_enabled' });
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!rateLimit(`2fa:setup:${user.id}`, 5, 15 * 60_000) || !rateLimit(`2fa:setup:ip:${ip}`, 10, 15 * 60_000)) {
    return res.status(429).json({ error: 'too_many_requests' });
  }
  await sendLoginCode({ ...user, locale }, createLoginCode(user.id));
  res.json({ code_sent: true });
});

account.post('/api/account/2fa/confirm', requireCustomer, (req, res) => {
  if (!verifyUserPassword(req.user.id, req.body.password)) {
    return res.status(403).json({ error: 'wrong_password' });
  }
  if (!verifyLoginCode(req.user.id, req.body.code)) {
    return res.status(400).json({ error: 'invalid_code' });
  }
  db.prepare('UPDATE users SET twofa_enabled = 1 WHERE id = ?').run(req.user.id);
  res.json({ twofa_enabled: true });
});

// Turning 2FA off only needs the current password.
account.post('/api/account/2fa/disable', requireCustomer, (req, res) => {
  if (!verifyUserPassword(req.user.id, req.body.password)) {
    return res.status(403).json({ error: 'wrong_password' });
  }
  db.prepare('UPDATE users SET twofa_enabled = 0 WHERE id = ?').run(req.user.id);
  res.json({ twofa_enabled: false });
});
