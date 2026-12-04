import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, stripeEnabled } from './env.js';
import './db.js';
import { admin } from './routes/admin.js';
import { appointments } from './routes/appointments.js';
import { securityHeaders, originGuard, rateLimit } from './middleware.js';

const app = express();
app.disable('x-powered-by');
// Trust the first proxy hop so req.ip reflects the real client when deployed
// behind a load balancer / reverse proxy (needed for rate limiting).
app.set('trust proxy', 1);

app.use(securityHeaders);

// The webhook must see the raw request body for signature verification, so it
// is mounted before the JSON parser. It authenticates via Stripe signature,
// so it sits ahead of the JSON/cookie/origin middleware.

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(originGuard);

// Rate limits: tight on authentication and enumerable lookups, looser on
// general browsing. Each endpoint gets its own bucket so a burst against one
// (e.g. failed customer logins) can't lock out another (e.g. admin login).
// Limits are generous enough for real use but stop credential stuffing and
// order/promo enumeration.
const authLimit = () => rateLimit({ windowMs: 10 * 60_000, max: 20 });
const lookupLimit = () => rateLimit({ windowMs: 10 * 60_000, max: 60 });
app.use('/api/account/login', authLimit());
app.use('/api/account/register', authLimit());
app.use('/api/admin/login', authLimit());
app.use('/api/orders', lookupLimit());
app.use('/api/promo/validate', lookupLimit());
app.use('/api/appointments', rateLimit({ windowMs: 10 * 60_000, max: 8 }));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, stripe: stripeEnabled, smtp: Boolean(config.smtp.host) });
});

app.use(admin);
app.use(appointments);

if (config.isProd) {
  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  app.use(express.static(dist, {
    setHeaders: (res, filePath) => {
      // Long-cache fingerprinted build assets; keep index.html uncached.
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
  // SPA fallback for client-side routes only — unknown /api/* paths must fall
  // through to Express's JSON 404, not receive index.html with a 200.
  app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// Unknown API routes get a JSON 404 rather than hanging or leaking HTML.
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));


app.listen(config.port, () => {
  console.log(`[server] Chicago Sport API on http://localhost:${config.port}${config.isProd ? ' (serving dist/)' : ''}`);
});
