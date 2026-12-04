import { db, addOrderEvent } from './db.js';
import { finalizePaidOrder, paymentIntentStatus } from './routes/checkout.js';

// Periodic housekeeping. Nothing here is user-facing; it keeps the SQLite file
// from growing without bound and surfaces abandoned checkouts as cancelled
// orders instead of invisible forever-pending rows.
//
// Timestamp formats differ by table (a historical artifact): sessions.expires_at
// is an ISO string written by auth.js (2026-07-15T…Z), while the token tables
// and orders use SQLite's datetime('now') (2026-07-15 09:00:00, UTC). Each
// comparison below matches the format its table actually stores.

const PENDING_ORDER_MAX_AGE = '-1 day';

// Intent states that mean the money is taken, or still could be. Neither may be
// cancelled: 'succeeded' is a completed sale, and the rest are payments still in
// flight (3DS pending, async method settling, authorised awaiting capture).
const PAID_INTENT = 'succeeded';
const IN_FLIGHT_INTENTS = new Set(['processing', 'requires_action', 'requires_confirmation', 'requires_capture']);

// Decide the fate of one stale pending order by asking Stripe, never by assuming.
// A pending row does NOT mean the customer did not pay: without
// STRIPE_WEBHOOK_SECRET the only finalizer is the customer's own browser
// reaching the confirmation page, so closing the tab after the 3DS redirect
// leaves a paid order pending. Cancelling that on a timer takes the money and
// ships nothing.
async function resolveStaleOrder(order) {
  // A demo order never had a payment to complete; it is genuinely abandoned.
  if (order.payment_mode === 'demo') return 'cancel';
  const status = await paymentIntentStatus(order);
  if (status === PAID_INTENT) return 'finalize';
  // Only ever cancel on an answer. No intent means no payment was ever started;
  // everything else here is the absence of an answer — Stripe unreachable, or no
  // client to ask with because the keys were removed — and an order carrying a
  // real payment intent must survive that rather than be assumed unpaid.
  if (status === null) return 'cancel';
  if (status === 'unconfigured' || status === 'unknown') return 'skip';
  if (IN_FLIGHT_INTENTS.has(status)) return 'skip';
  return 'cancel';                               // canceled / requires_payment_method
}

export async function runMaintenance() {
  const isoNow = new Date().toISOString();
  const sessions = db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(isoNow).changes;
  const codes = db.prepare("DELETE FROM login_codes WHERE used = 1 OR expires_at < ?").run(isoNow).changes;
  const resets = db.prepare("DELETE FROM password_resets WHERE used = 1 OR expires_at < ?").run(isoNow).changes;
  const verifs = db.prepare("DELETE FROM email_verifications WHERE used = 1 OR expires_at < ?").run(isoNow).changes;

  // Stale pending orders. Each one is reconciled against Stripe before anything
  // happens to it: a payment that actually succeeded is finalised (late, but
  // correctly — stock comes off, the promo burns, both emails go out), one still
  // in flight is left alone, and only a genuinely dead checkout is cancelled.
  const stale = db.prepare(
    "SELECT * FROM orders WHERE status = 'pending' AND created_at < datetime('now', ?)"
  ).all(PENDING_ORDER_MAX_AGE);

  let cancelled = 0, rescued = 0, skipped = 0;
  for (const order of stale) {
    let fate;
    try {
      fate = await resolveStaleOrder(order);
    } catch (err) {
      console.error('[maintenance] reconciliation failed for order', order.id, err.message);
      fate = 'skip';
    }
    if (fate === 'finalize') {
      addOrderEvent(order.id, 'reconciled', 'Stripe reports this payment succeeded — finalized by reconciliation');
      if (finalizePaidOrder(order.id, { allowRecovery: true })) rescued++;
    } else if (fate === 'cancel') {
      db.prepare("UPDATE orders SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").run(order.id);
      addOrderEvent(order.id, 'status_changed', 'pending → cancelled (abandoned checkout, auto-cleanup)');
      cancelled++;
    } else {
      skipped++;
    }
  }

  const total = sessions + codes + resets + verifs + stale.length;
  if (total > 0) {
    console.log(`[maintenance] purged ${sessions} sessions, ${codes} login codes, ${resets} reset tokens, `
      + `${verifs} verification tokens; of ${stale.length} stale pending orders: `
      + `${cancelled} cancelled, ${rescued} rescued as paid, ${skipped} left for the next pass`);
  }
}

export function scheduleMaintenance() {
  // Failures must never take the process down: this runs unattended on a timer.
  const safeRun = () => runMaintenance().catch((err) => console.error('[maintenance]', err));
  safeRun();
  // unref() so the timer never keeps a shutting-down process alive.
  setInterval(safeRun, 12 * 3600_000).unref();
}
