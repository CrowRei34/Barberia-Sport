import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from './db.js';

const SESSION_DAYS = 30;
const COOKIE = 'ls_session';

// Only a SHA-256 digest of the session token is stored, so a read-only DB leak
// (backup, file theft) does not hand an attacker usable session cookies. The
// raw token lives only in the httpOnly cookie.
function digest(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(digest(token), userId, expires.toISOString());
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    expires,
  });
}

export function destroySession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token));
  res.clearCookie(COOKIE);
}

export function currentUser(req) {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.role, u.marketing_opt_in, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(digest(token));
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token));
    return null;
  }
  return row;
}

export function requireCustomer(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'auth_required' });
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user || user.role !== 'admin') return res.status(401).json({ error: 'admin_required' });
  req.user = user;
  next();
}

export function verifyLogin(email, password) {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user) return null;
  if (!bcrypt.compareSync(String(password), user.password_hash)) return null;
  return user;
}

export const BCRYPT_COST = 12;
export function hashPassword(password) {
  return bcrypt.hashSync(String(password), BCRYPT_COST);
}

// Confirm a password for an already-identified user (change-password, toggling
// security settings) without needing their email.
export function verifyUserPassword(userId, password) {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId);
  return !!row && bcrypt.compareSync(String(password), row.password_hash);
}

// Password strength — shared by registration and reset so the rules never drift.
export const PASSWORD_MIN = 8;
export function passwordError(password) {
  if (String(password || '').length < PASSWORD_MIN) return 'password_too_short';
  return null;
}

// --- Password reset tokens -------------------------------------------------
// Only a SHA-256 hash of the token is stored; the raw token lives only in the
// emailed link. Tokens expire and are single-use.
const RESET_TTL_MINUTES = 45;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createPasswordResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + RESET_TTL_MINUTES * 60_000);
  // Invalidate any outstanding tokens for this user before issuing a new one.
  db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0').run(userId);
  db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
    .run(userId, hashToken(token), expires.toISOString());
  return token;
}

// Non-destructive check so the reset page can show "link expired" up front.
export function resetTokenValid(token) {
  if (!token) return false;
  const row = db.prepare('SELECT expires_at, used FROM password_resets WHERE token_hash = ?').get(hashToken(String(token)));
  return !!row && !row.used && new Date(row.expires_at) >= new Date();
}

// Returns the associated user row for a valid, unexpired, unused token, else null.
export function consumePasswordResetToken(token, newPasswordHash) {
  const row = db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(hashToken(String(token || '')));
  if (!row || row.used) return null;
  if (new Date(row.expires_at) < new Date()) return null;
  const apply = db.transaction(() => {
    db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(row.id);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newPasswordHash, row.user_id);
    // Reset invalidates existing sessions so a leaked cookie can't outlive it.
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    return db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(row.user_id);
  });
  return apply();
}

// --- Email verification tokens ---------------------------------------------
// Same design as reset tokens: only a hash is stored, single-use, expiring.
const VERIFY_TTL_MINUTES = 60 * 24; // 24 hours

export function createVerificationToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + VERIFY_TTL_MINUTES * 60_000);
  db.prepare('UPDATE email_verifications SET used = 1 WHERE user_id = ? AND used = 0').run(userId);
  db.prepare('INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
    .run(userId, hashToken(token), expires.toISOString());
  return token;
}

// Marks the account verified and returns the user row, or null for an invalid,
// expired or already-used token.
export function consumeVerificationToken(token) {
  const row = db.prepare('SELECT * FROM email_verifications WHERE token_hash = ?').get(hashToken(String(token || '')));
  if (!row || row.used) return null;
  if (new Date(row.expires_at) < new Date()) return null;
  const apply = db.transaction(() => {
    db.prepare('UPDATE email_verifications SET used = 1 WHERE id = ?').run(row.id);
    db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(row.user_id);
    return db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(row.user_id);
  });
  return apply();
}

// --- Email 2FA login codes -------------------------------------------------
// 6-digit numeric codes, stored only as a SHA-256 hash, expiring and single-use,
// with a per-code attempt cap so they can't be brute-forced within the window.
const CODE_TTL_MINUTES = 10;
const CODE_MAX_ATTEMPTS = 5;

export function createLoginCode(userId) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expires = new Date(Date.now() + CODE_TTL_MINUTES * 60_000);
  const insert = db.transaction(() => {
    // Invalidate any outstanding codes for this user before issuing a new one.
    db.prepare('UPDATE login_codes SET used = 1 WHERE user_id = ? AND used = 0').run(userId);
    db.prepare('INSERT INTO login_codes (user_id, code_hash, expires_at) VALUES (?, ?, ?)')
      .run(userId, hashToken(code), expires.toISOString());
  });
  insert();
  return code;
}

// Returns true when the code is valid; consumes it on success and burns it once
// the attempt cap is reached.
export function verifyLoginCode(userId, code) {
  const verify = db.transaction(() => {
    const row = db.prepare(
      'SELECT * FROM login_codes WHERE user_id = ? AND used = 0 ORDER BY id DESC LIMIT 1'
    ).get(userId);
    if (!row) return false;
    if (new Date(row.expires_at) < new Date()) { db.prepare('UPDATE login_codes SET used = 1 WHERE id = ?').run(row.id); return false; }
    db.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    if (row.attempts + 1 > CODE_MAX_ATTEMPTS) { db.prepare('UPDATE login_codes SET used = 1 WHERE id = ?').run(row.id); return false; }
    if (hashToken(String(code || '')) !== row.code_hash) return false;
    db.prepare('UPDATE login_codes SET used = 1 WHERE id = ?').run(row.id);
    return true;
  });
  return verify();
}

// Simple in-memory sliding-window rate limiter (per key). Adequate for a
// single-process deploy; swap for a shared store if this ever scales out.
const rateBuckets = new Map();
export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const hits = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  rateBuckets.set(key, hits);
  // Opportunistic cleanup so the map doesn't grow unbounded (keys are per
  // email/IP and never expire on their own) — mirrors middleware.js.
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (v.every((t) => now - t >= windowMs)) rateBuckets.delete(k);
  }
  return hits.length <= max;
}
