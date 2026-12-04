import 'dotenv/config';

const QUOTE_HINT =
  'If the value contains #, spaces, or $, wrap it in double quotes in your .env file.';

export function getRequiredEnv(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required env var ${name}. ${QUOTE_HINT}`);
  }
  return value;
}

function optional(name, fallback = '') {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(optional('PORT', '8787')),
  baseUrl: optional('PUBLIC_BASE_URL', 'http://localhost:5173'),
  sessionSecret: isProd ? getRequiredEnv('SESSION_SECRET') : optional('SESSION_SECRET', 'dev-only-session-secret'),
  adminEmail: optional('ADMIN_EMAIL', 'admin@chicagosport.local'),
  adminPassword: isProd ? getRequiredEnv('ADMIN_PASSWORD') : optional('ADMIN_PASSWORD', 'change-me'),
  sellerNotifyEmail: optional('SELLER_NOTIFY_EMAIL') || optional('ADMIN_EMAIL', 'admin@chicagosport.local'),
  stripeSecretKey: optional('STRIPE_SECRET_KEY'),
  stripePublishableKey: optional('STRIPE_PUBLISHABLE_KEY'),
  stripeWebhookSecret: optional('STRIPE_WEBHOOK_SECRET'),
  smtp: {
    host: optional('SMTP_HOST'),
    port: Number(optional('SMTP_PORT', '587')),
    user: optional('SMTP_USER'),
    pass: optional('SMTP_PASS'),
    from: optional('MAIL_FROM', 'Barbería Chicago Sport <citas@chicagosport.local>'),
  },
  // Branded-email assets. Logo must be an absolute URL email clients can fetch;
  // defaults to the public logo served from PUBLIC_BASE_URL.
  emailLogoUrl: optional('EMAIL_LOGO_URL') || `${optional('PUBLIC_BASE_URL', 'http://localhost:5173')}/assets/chicago-transparente.png`,
  supportEmail: optional('SUPPORT_EMAIL', 'contacto@chicagosport.local'),
};

export const stripeEnabled = Boolean(config.stripeSecretKey && config.stripePublishableKey);
if (isProd && (config.adminPassword === 'change-me' || config.adminPassword.length < 12 || config.sessionSecret.length < 32)) {
  throw new Error('Production requires a unique ADMIN_PASSWORD (12+ characters) and SESSION_SECRET (32+ characters).');
}

// Fail fast on half-configured integrations rather than at first checkout.
if (Boolean(config.stripeSecretKey) !== Boolean(config.stripePublishableKey)) {
  throw new Error(
    'STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY must be set together (or both left blank for demo mode).'
  );
}
if (!isProd) {
  if (!stripeEnabled) console.warn('[env] Stripe keys not set — running in DEMO payment mode.');
  if (!config.smtp.host) console.warn('[env] SMTP_HOST not set — emails will be logged to the console.');
}
