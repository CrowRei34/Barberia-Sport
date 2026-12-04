import nodemailer from 'nodemailer';
import { config } from './env.js';
import { addOrderEvent } from './db.js';
import { links } from './links.js';

const transporter = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      // Admin status/tracking actions await the send before responding; bounded
      // timeouts keep a slow or unreachable SMTP host from hanging those
      // requests. A timeout surfaces as {status:'failed'} like any send error.
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 15_000,
    })
  : null;

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

// Escape user-controlled values before interpolating into HTML emails.
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Branded palette (from the Barbería Chicago Sport identity).
const C = {
  black: '#0d0a07',
  cocoa: '#251911',
  ivory: '#fdfaf3',
  champagne: '#EDE1D0',
  softGold: '#DCCAB0',
  classicGold: '#CBB396',
  bronze: '#AC8E6F',
  gold: '#b98a2e',
  line: '#e6dcc9',
  muted: '#6b5d4c',
};

const statusLabel = {
  en: { pending: 'Pending', paid: 'Paid', processing: 'Being prepared', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' },
  es: { pending: 'Pendiente', paid: 'Pagado', processing: 'En preparación', shipped: 'Enviado', delivered: 'Entregado', cancelled: 'Cancelado' },
};

// Transactional email copy, mirrored EN/ES like src/i18n.js. The customer's
// locale is captured on the order at checkout and reused for every later email.
const emailT = {
  en: {
    greeting: (name) => `Dear ${name || 'valued client'},`,
    orderSubject: (o) => `Order ${o.order_number} confirmed — Barbería Chicago Sport`,
    orderTitle: 'Thank you for your order',
    orderIntro: (o) => `We have received your order ${o.order_number} and it is now being lovingly prepared.`,
    statusSubject: (o) => `Order ${o.order_number} update — Barbería Chicago Sport`,
    statusTitle: 'Your order status has changed',
    statusLine: (s) => `Your order is now: ${statusLabel.en[s] || s}.`,
    statusFriendly: 'We will keep you informed at every step. Thank you for your patience.',
    trackingSubject: (o) => `Your order ${o.order_number} has shipped — Barbería Chicago Sport`,
    trackingTitle: 'Your order is on its way',
    trackingLine: (t) => `Tracking number: ${t}`,
    trackingHint: 'Use the number above on your carrier’s website to follow your delivery.',
    orderNumberLabel: 'Order number',
    orderDateLabel: 'Order date',
    paymentStatusLabel: 'Payment status',
    itemsTitle: 'Order summary',
    itemCol: 'Item', qtyCol: 'Qty', priceCol: 'Price',
    subtotal: 'Subtotal', discount: 'Discount', shipping: 'Shipping', freeShipping: 'Complimentary', total: 'Total',
    giftTag: 'Complimentary', giftNote: 'The decants below travel free with your perfume.',
    shipTo: 'Shipping address',
    viewOrder: 'View my order',
    accountHint: 'You can review this order at any time from your account dashboard.',
    supportLine: (email) => `Questions? We are here to help at ${email}.`,
    signature: 'With our warmest regards, Barbería Chicago Sport',
    footerTagline: 'Fine fragrances, thoughtfully composed.',
    resetSubject: 'Reset your Barbería Chicago Sport password',
    resetTitle: 'Reset your password',
    resetIntro: 'We received a request to reset the password for your Barbería Chicago Sport account. Choose a new password using the button below.',
    resetButton: 'Reset my password',
    resetExpiry: 'This link will expire in 45 minutes for your security.',
    resetIgnore: 'If you did not request this, you can safely ignore this email — your password will remain unchanged.',
    resetFallback: 'If the button does not work, copy and paste this link into your browser:',
    trackLabel: 'Carrier',
    verifySubject: 'Confirm your email — Barbería Chicago Sport',
    verifyTitle: 'Confirm your email address',
    verifyIntro: 'Welcome to Barbería Chicago Sport. Please confirm this is your email address to activate your account.',
    verifyButton: 'Confirm my email',
    verifyExpiry: 'This link will expire in 24 hours.',
    verifyIgnore: 'If you did not create an account with us, you can safely ignore this email.',
    orderStatusLabel: 'Order status',
    trackingNumberLabel: 'Tracking number',
    codeSubject: 'Your Barbería Chicago Sport verification code',
    codeTitle: 'Your verification code',
    codeIntro: 'Use the code below to finish signing in. It expires in 10 minutes.',
    codeIgnore: 'If you did not try to sign in, you can ignore this email and your account stays secure.',
  },
  es: {
    greeting: (name) => `Estimado/a ${name || 'cliente'},`,
    orderSubject: (o) => `Pedido ${o.order_number} confirmado — Barbería Chicago Sport`,
    orderTitle: 'Gracias por su pedido',
    orderIntro: (o) => `Hemos recibido su pedido ${o.order_number} y ya se está preparando con esmero.`,
    statusSubject: (o) => `Actualización del pedido ${o.order_number} — Barbería Chicago Sport`,
    statusTitle: 'El estado de su pedido ha cambiado',
    statusLine: (s) => `Su pedido ahora está: ${statusLabel.es[s] || s}.`,
    statusFriendly: 'Le mantendremos informado en cada paso. Gracias por su paciencia.',
    trackingSubject: (o) => `Su pedido ${o.order_number} ha sido enviado — Barbería Chicago Sport`,
    trackingTitle: 'Su pedido está en camino',
    trackingLine: (t) => `Número de seguimiento: ${t}`,
    trackingHint: 'Use el número anterior en el sitio web del transportista para seguir su entrega.',
    orderNumberLabel: 'Número de pedido',
    orderDateLabel: 'Fecha del pedido',
    paymentStatusLabel: 'Estado del pago',
    itemsTitle: 'Resumen del pedido',
    itemCol: 'Artículo', qtyCol: 'Cant.', priceCol: 'Precio',
    subtotal: 'Subtotal', discount: 'Descuento', shipping: 'Envío', freeShipping: 'Cortesía', total: 'Total',
    giftTag: 'Cortesía', giftNote: 'Los decants de abajo viajan gratis con su perfume.',
    shipTo: 'Dirección de envío',
    viewOrder: 'Ver mi pedido',
    accountHint: 'Puede revisar este pedido en cualquier momento desde su cuenta.',
    supportLine: (email) => `¿Preguntas? Estamos para ayudarle en ${email}.`,
    signature: 'Con nuestros más cálidos saludos, Barbería Chicago Sport',
    footerTagline: 'Fragancias finas, compuestas con esmero.',
    resetSubject: 'Restablezca su contraseña de Barbería Chicago Sport',
    resetTitle: 'Restablezca su contraseña',
    resetIntro: 'Recibimos una solicitud para restablecer la contraseña de su cuenta de Barbería Chicago Sport. Elija una nueva contraseña con el botón siguiente.',
    resetButton: 'Restablecer mi contraseña',
    resetExpiry: 'Por su seguridad, este enlace caducará en 45 minutos.',
    resetIgnore: 'Si no solicitó esto, puede ignorar este correo con tranquilidad: su contraseña permanecerá sin cambios.',
    resetFallback: 'Si el botón no funciona, copie y pegue este enlace en su navegador:',
    trackLabel: 'Transportista',
    verifySubject: 'Confirme su correo — Barbería Chicago Sport',
    verifyTitle: 'Confirme su dirección de correo',
    verifyIntro: 'Bienvenido a Barbería Chicago Sport. Confirme que este es su correo electrónico para activar su cuenta.',
    verifyButton: 'Confirmar mi correo',
    verifyExpiry: 'Este enlace caducará en 24 horas.',
    verifyIgnore: 'Si no creó una cuenta con nosotros, puede ignorar este correo con tranquilidad.',
    orderStatusLabel: 'Estado del pedido',
    trackingNumberLabel: 'Número de seguimiento',
    codeSubject: 'Su código de verificación de Barbería Chicago Sport',
    codeTitle: 'Su código de verificación',
    codeIntro: 'Use el código siguiente para completar el inicio de sesión. Caduca en 10 minutos.',
    codeIgnore: 'Si no intentó iniciar sesión, puede ignorar este correo y su cuenta permanece segura.',
  },
};

// --- HTML building blocks (email-safe: tables + inline styles) --------------

function layout({ lang, preheader, contentHtml }) {
  const t = emailT[lang] || emailT.en;
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>Barbería Chicago Sport</title></head>
<body style="margin:0;padding:0;background:${C.cocoa};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.cocoa};">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.cocoa};padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:${C.ivory};border-radius:8px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,0.35);">
  <tr><td style="background:${C.black};padding:28px 32px;text-align:center;">
    <img src="${esc(config.emailLogoUrl)}" width="56" height="56" alt="Barbería Chicago Sport"
      style="display:block;margin:0 auto 10px;width:56px;height:56px;border-radius:50%;">
    <div style="font-family:Georgia,'Times New Roman',serif;color:${C.classicGold};font-size:20px;letter-spacing:5px;text-transform:uppercase;">Barbería Chicago Sport</div>
  </td></tr>
  <tr><td style="height:3px;background:${C.bronze};font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="padding:36px 32px 28px;font-family:Helvetica,Arial,sans-serif;color:${C.cocoa};">
    ${contentHtml}
  </td></tr>
  <tr><td style="background:${C.black};padding:24px 32px;text-align:center;font-family:Helvetica,Arial,sans-serif;">
    <div style="color:${C.classicGold};font-family:Georgia,serif;font-style:italic;font-size:14px;margin-bottom:6px;">${esc(t.footerTagline)}</div>
    <div style="color:${C.bronze};font-size:12px;line-height:1.6;">
      ${esc(t.supportLine(config.supportEmail))}<br>
      © ${new Date().getFullYear()} Barbería Chicago Sport
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function heading(text) {
  return `<h1 style="margin:0 0 16px;font-family:Georgia,serif;font-weight:normal;font-size:26px;color:${C.cocoa};">${esc(text)}</h1>`;
}
function paragraph(text, muted = false) {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${muted ? C.muted : C.cocoa};">${esc(text)}</p>`;
}
function button(href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr>
    <td style="border-radius:3px;background:${C.classicGold};">
      <a href="${esc(href)}" style="display:inline-block;padding:14px 34px;font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:${C.cocoa};text-decoration:none;">${esc(label)}</a>
    </td></tr></table>`;
}
function metaRow(label, value) {
  return `<tr>
    <td style="padding:4px 0;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:${C.muted};">${esc(label)}</td>
    <td style="padding:4px 0;font-size:14px;color:${C.cocoa};text-align:right;font-weight:bold;">${esc(value)}</td>
  </tr>`;
}

// Prominent, email-safe status badge (bordered colour box + bold label) so the
// customer can identify the new status at a glance.
const STATUS_COLORS = {
  pending: { bg: '#eee8db', fg: '#6b5d4c', bd: '#ddd2bb' },
  paid: { bg: '#e3ecd8', fg: '#3f5f28', bd: '#b9cfa0' },
  processing: { bg: '#fbf1d8', fg: '#8a6a12', bd: '#e6cf8f' },
  shipped: { bg: '#dde7f0', fg: '#2c5478', bd: '#b6cadd' },
  delivered: { bg: '#e3ecd8', fg: '#2f5426', bd: '#b9cfa0' },
  cancelled: { bg: '#f0dfdc', fg: '#86382c', bd: '#e0b3aa' },
};
function statusBadge(caption, label, status) {
  const c = STATUS_COLORS[status] || STATUS_COLORS.pending;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;"><tr>
    <td style="background:${c.bg};border:1px solid ${c.bd};border-radius:6px;padding:14px 22px;">
      <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${C.muted};margin-bottom:4px;">${esc(caption)}</div>
      <div style="font-family:Georgia,serif;font-size:22px;font-weight:bold;color:${c.fg};">${esc(label)}</div>
    </td></tr></table>`;
}
function metaTable(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-top:1px solid ${C.line};border-bottom:1px solid ${C.line};padding:8px 0;">${rows.join('')}</table>`;
}

// A build-your-own box line carries the customer's exact fragrance selections;
// list them under the item so both customer and seller see what goes inside.
function selectionsHtml(item) {
  if (!Array.isArray(item.selections) || item.selections.length === 0) return '';
  const names = item.selections.map((s) => `• ${esc(s.name)}`).join('<br>');
  return `<br><span style="font-size:12px;color:${C.muted};line-height:1.7;">${names}</span>`;
}

function itemsTableHtml(order, t) {
  // A free decant is marked as the gift it is. Listed as a plain $0.00 line it
  // read like a pricing fault on the very receipt that was meant to confirm the
  // promise the product page made.
  const rows = order.items.map((i) => `<tr>
    <td style="padding:10px 0;border-bottom:1px solid ${C.line};font-size:14px;color:${C.cocoa};">${esc(i.name)}${i.is_gift ? ` <span style="font-size:11px;color:${C.gold};letter-spacing:0.08em;text-transform:uppercase;">${esc(t.giftTag)}</span>` : ''}<br><span style="font-size:12px;color:${C.muted};">${esc(i.size)}</span>${selectionsHtml(i)}</td>
    <td style="padding:10px 0;border-bottom:1px solid ${C.line};font-size:14px;color:${C.muted};text-align:center;">${i.qty}</td>
    <td style="padding:10px 0;border-bottom:1px solid ${C.line};font-size:14px;color:${i.is_gift ? C.gold : C.cocoa};text-align:right;">${i.is_gift ? esc(t.giftTag) : money(i.unit_cents * i.qty)}</td>
  </tr>`).join('');
  const totals = [
    `<tr><td colspan="2" style="padding:6px 0;font-size:14px;color:${C.muted};">${esc(t.subtotal)}</td><td style="padding:6px 0;text-align:right;font-size:14px;color:${C.cocoa};">${money(order.subtotal_cents)}</td></tr>`,
    order.discount_cents > 0
      ? `<tr><td colspan="2" style="padding:6px 0;font-size:14px;color:#4f6b3a;">${esc(t.discount)} (${esc(order.promo_code)})</td><td style="padding:6px 0;text-align:right;font-size:14px;color:#4f6b3a;">−${money(order.discount_cents)}</td></tr>`
      : '',
    `<tr><td colspan="2" style="padding:6px 0;font-size:14px;color:${C.muted};">${esc(t.shipping)}</td><td style="padding:6px 0;text-align:right;font-size:14px;color:${C.cocoa};">${order.shipping_cents === 0 ? esc(t.freeShipping) : money(order.shipping_cents)}</td></tr>`,
    `<tr><td colspan="2" style="padding:12px 0 0;font-size:16px;font-weight:bold;color:${C.cocoa};border-top:2px solid ${C.bronze};">${esc(t.total)}</td><td style="padding:12px 0 0;text-align:right;font-size:18px;font-weight:bold;color:${C.cocoa};border-top:2px solid ${C.bronze};font-family:Georgia,serif;">${money(order.total_cents)}</td></tr>`,
  ].join('');
  return `<h2 style="margin:0 0 8px;font-family:Georgia,serif;font-weight:normal;font-size:18px;color:${C.cocoa};">${esc(t.itemsTitle)}</h2>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
    <tr><th align="left" style="padding:0 0 8px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:${C.muted};font-weight:bold;">${esc(t.itemCol)}</th>
        <th align="center" style="padding:0 0 8px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:${C.muted};font-weight:bold;">${esc(t.qtyCol)}</th>
        <th align="right" style="padding:0 0 8px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:${C.muted};font-weight:bold;">${esc(t.priceCol)}</th></tr>
    ${rows}${totals}
  </table>`;
}

function addressHtml(order, t) {
  const a = order.ship_address || {};
  const parts = [
    order.customer_name,
    a.line1, a.line2,
    [a.city, a.state, a.postal_code].filter(Boolean).join(', '),
    a.country,
  ].filter(Boolean).map(esc).join('<br>');
  return `<h2 style="margin:20px 0 8px;font-family:Georgia,serif;font-weight:normal;font-size:18px;color:${C.cocoa};">${esc(t.shipTo)}</h2>
  <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:${C.muted};">${parts}</p>`;
}

// --- Plain-text fallbacks ---------------------------------------------------

function orderSummaryText(order, t) {
  const lines = order.items.flatMap((i) => [
    `  ${i.qty} × ${i.name} (${i.size}) — ${i.is_gift ? t.giftTag : money(i.unit_cents * i.qty)}`,
    ...(Array.isArray(i.selections) ? i.selections.map((s) => `      • ${s.name}`) : []),
  ]);
  const a = order.ship_address || {};
  return [
    `${t.itemsTitle}:`, ...lines, '',
    `${t.subtotal}: ${money(order.subtotal_cents)}`,
    order.discount_cents > 0 ? `${t.discount} (${order.promo_code}): −${money(order.discount_cents)}` : null,
    `${t.shipping}: ${order.shipping_cents === 0 ? t.freeShipping : money(order.shipping_cents)}`,
    `${t.total}: ${money(order.total_cents)}`, '',
    `${t.shipTo}: ${order.customer_name}, ${a.line1}${a.line2 ? ', ' + a.line2 : ''}, ${a.city}, ${a.state || ''} ${a.postal_code}, ${a.country}`,
  ].filter(Boolean).join('\n');
}

const orderDate = (order) => new Date((order.created_at || '') + 'Z').toLocaleDateString();

// --- Delivery ---------------------------------------------------------------
// Returns { status: 'sent' | 'logged' | 'failed', error? } so callers (admin
// status/tracking actions) can tell the merchant whether the customer was
// actually notified. Also records the outcome on the order timeline.
async function send({ to, subject, html, text, orderId = null, eventNote = '' }) {
  if (transporter) {
    try {
      await transporter.sendMail({ from: config.smtp.from, to, subject, html, text });
      if (orderId) addOrderEvent(orderId, 'email_sent', `${eventNote} → ${to}`);
      return { status: 'sent' };
    } catch (err) {
      console.error(`[mail] Failed to send "${subject}" to ${to}:`, err.message);
      if (orderId) addOrderEvent(orderId, 'email_failed', `${eventNote} → ${to}: ${err.message}`);
      return { status: 'failed', error: err.message };
    }
  }
  console.log(`\n[mail:console] To: ${to}\nSubject: ${subject}\n${text}\n`);
  if (orderId) addOrderEvent(orderId, 'email_logged', `${eventNote} → ${to} (SMTP not configured)`);
  return { status: 'logged' };
}

// --- Public senders ---------------------------------------------------------

export async function sendOrderConfirmation(order) {
  const t = emailT[order.locale] || emailT.en;
  const orderUrl = links.account();
  const content = [
    heading(t.orderTitle),
    paragraph(t.greeting(order.customer_name)),
    paragraph(t.orderIntro(order)),
    metaTable([
      metaRow(t.orderNumberLabel, order.order_number),
      metaRow(t.orderDateLabel, orderDate(order)),
      metaRow(t.paymentStatusLabel, statusLabel[order.locale === 'es' ? 'es' : 'en'][order.status] || order.status),
    ]),
    itemsTableHtml(order, t),
    addressHtml(order, t),
    button(orderUrl, t.viewOrder),
    paragraph(t.accountHint, true),
  ].join('\n');
  const html = layout({ lang: order.locale === 'es' ? 'es' : 'en', preheader: t.orderIntro(order), contentHtml: content });
  const text = [t.orderTitle, '', t.greeting(order.customer_name), t.orderIntro(order), '',
    `${t.orderNumberLabel}: ${order.order_number}`, `${t.orderDateLabel}: ${orderDate(order)}`, '',
    orderSummaryText(order, t), '', t.accountHint, '', t.signature].join('\n');
  return send({ to: order.email, subject: t.orderSubject(order), html, text, orderId: order.id, eventNote: 'order confirmation' });
}

export async function sendSellerNewOrderNotice(order) {
  const t = emailT.en; // merchant email is always English
  const adminUrl = links.adminOrder(order.id);
  const content = [
    heading('New order received'),
    paragraph(`A new order has been placed for ${money(order.total_cents)}.`),
    metaTable([
      metaRow('Order number', order.order_number),
      metaRow('Customer', order.customer_name),
      metaRow('Email', order.email),
      order.phone ? metaRow('Phone', order.phone) : '',
      metaRow('Payment status', (statusLabel.en[order.status] || order.status)),
      order.promo_code ? metaRow('Promo code', `${order.promo_code} (−${money(order.discount_cents)})`) : '',
    ].filter(Boolean)),
    itemsTableHtml(order, t),
    addressHtml(order, t),
    button(adminUrl, 'Open order in dashboard'),
  ].join('\n');
  const html = layout({ lang: 'en', preheader: `New order ${order.order_number} — ${money(order.total_cents)}`, contentHtml: content });
  const text = [`New order ${order.order_number} — ${money(order.total_cents)}`,
    `Customer: ${order.customer_name} <${order.email}>${order.phone ? ' · ' + order.phone : ''}`,
    order.promo_code ? `Promo code used: ${order.promo_code} (−${money(order.discount_cents)})` : null, '',
    orderSummaryText(order, t), '', `Open the seller dashboard: ${adminUrl}`].filter(Boolean).join('\n');
  return send({ to: config.sellerNotifyEmail, subject: `New order ${order.order_number} — Barbería Chicago Sport`, html, text, orderId: order.id, eventNote: 'seller notification' });
}

export async function sendStatusUpdate(order) {
  const lang = order.locale === 'es' ? 'es' : 'en';
  const t = emailT[lang];
  const statusText = statusLabel[lang][order.status] || order.status;
  // When the order has shipped and carries tracking, surface it here too — a
  // customer who gets the "shipped" status email shouldn't have to hunt for it.
  const rows = [metaRow(t.orderNumberLabel, order.order_number)];
  const includeTracking = order.status === 'shipped' && order.tracking_number;
  if (includeTracking) {
    if (order.carrier) rows.push(metaRow(t.trackLabel, order.carrier));
    rows.push(metaRow(t.trackingNumberLabel, order.tracking_number));
  }
  const content = [
    heading(t.statusTitle),
    paragraph(t.greeting(order.customer_name)),
    statusBadge(t.orderStatusLabel, statusText, order.status),
    paragraph(t.statusFriendly, true),
    metaTable(rows),
    button(links.account(), t.viewOrder),
  ].join('\n');
  const html = layout({ lang, preheader: t.statusLine(order.status), contentHtml: content });
  const text = [t.statusTitle, '', t.greeting(order.customer_name), t.statusLine(order.status),
    includeTracking ? '' : null,
    includeTracking && order.carrier ? `${t.trackLabel}: ${order.carrier}` : null,
    includeTracking ? `${t.trackingNumberLabel}: ${order.tracking_number}` : null,
    '', `${t.orderNumberLabel}: ${order.order_number}`, '', t.signature].filter((l) => l !== null).join('\n');
  return send({ to: order.email, subject: t.statusSubject(order), html, text, orderId: order.id, eventNote: `status update (${order.status})` });
}

export async function sendTrackingUpdate(order) {
  const lang = order.locale === 'es' ? 'es' : 'en';
  const t = emailT[lang];
  const carrier = order.carrier || null;
  const trackingUrl = order.tracking_url || null;
  const rows = [metaRow(t.orderNumberLabel, order.order_number)];
  if (carrier) rows.push(metaRow(t.trackLabel, carrier));
  rows.push(metaRow(t.trackingNumberLabel, order.tracking_number));
  const content = [
    heading(t.trackingTitle),
    paragraph(t.greeting(order.customer_name)),
    statusBadge(t.orderStatusLabel, statusLabel[lang].shipped, 'shipped'),
    paragraph(t.trackingHint, true),
    metaTable(rows),
    trackingUrl ? button(trackingUrl, t.viewOrder) : button(links.account(), t.viewOrder),
  ].join('\n');
  const html = layout({ lang, preheader: t.trackingLine(order.tracking_number), contentHtml: content });
  const text = [t.trackingTitle, '', t.greeting(order.customer_name), t.trackingLine(order.tracking_number),
    carrier ? `${t.trackLabel}: ${carrier}` : null, trackingUrl ? trackingUrl : null,
    t.trackingHint, '', t.signature].filter(Boolean).join('\n');
  return send({ to: order.email, subject: t.trackingSubject(order), html, text, orderId: order.id, eventNote: 'tracking update' });
}

export async function sendPasswordReset(user, resetUrl) {
  const t = emailT[user.locale] || emailT.en;
  const content = [
    heading(t.resetTitle),
    paragraph(t.greeting(user.name)),
    paragraph(t.resetIntro),
    button(resetUrl, t.resetButton),
    paragraph(t.resetExpiry, true),
    paragraph(t.resetIgnore, true),
    `<p style="margin:0 0 8px;font-size:12px;color:${C.muted};">${esc(t.resetFallback)}</p>
     <p style="margin:0 0 16px;font-size:12px;word-break:break-all;"><a href="${esc(resetUrl)}" style="color:${C.gold};">${esc(resetUrl)}</a></p>`,
  ].join('\n');
  const html = layout({ lang: user.locale === 'es' ? 'es' : 'en', preheader: t.resetIntro, contentHtml: content });
  const text = [t.resetTitle, '', t.greeting(user.name), t.resetIntro, '', resetUrl, '',
    t.resetExpiry, t.resetIgnore, '', t.signature].join('\n');
  return send({ to: user.email, subject: t.resetSubject, html, text });
}

export async function sendEmailVerification(user, verifyUrl) {
  const t = emailT[user.locale] || emailT.en;
  const content = [
    heading(t.verifyTitle),
    paragraph(t.greeting(user.name)),
    paragraph(t.verifyIntro),
    button(verifyUrl, t.verifyButton),
    paragraph(t.verifyExpiry, true),
    paragraph(t.verifyIgnore, true),
    `<p style="margin:0 0 8px;font-size:12px;color:${C.muted};">${esc(t.resetFallback)}</p>
     <p style="margin:0 0 16px;font-size:12px;word-break:break-all;"><a href="${esc(verifyUrl)}" style="color:${C.gold};">${esc(verifyUrl)}</a></p>`,
  ].join('\n');
  const html = layout({ lang: user.locale === 'es' ? 'es' : 'en', preheader: t.verifyIntro, contentHtml: content });
  const text = [t.verifyTitle, '', t.greeting(user.name), t.verifyIntro, '', verifyUrl, '',
    t.verifyExpiry, t.verifyIgnore, '', t.signature].join('\n');
  return send({ to: user.email, subject: t.verifySubject, html, text });
}

export async function sendLoginCode(user, code) {
  const t = emailT[user.locale] || emailT.en;
  const codeBox = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;"><tr>
    <td style="background:${C.ivory};border:1px solid ${C.bronze};border-radius:6px;padding:16px 28px;text-align:center;">
      <div style="font-family:Georgia,serif;font-size:34px;font-weight:bold;letter-spacing:8px;color:${C.cocoa};">${esc(code)}</div>
    </td></tr></table>`;
  const content = [
    heading(t.codeTitle),
    paragraph(t.greeting(user.name)),
    paragraph(t.codeIntro),
    codeBox,
    paragraph(t.codeIgnore, true),
  ].join('\n');
  const html = layout({ lang: user.locale === 'es' ? 'es' : 'en', preheader: t.codeTitle, contentHtml: content });
  const text = [t.codeTitle, '', t.greeting(user.name), t.codeIntro, '', code, '', t.codeIgnore, '', t.signature].join('\n');
  return send({ to: user.email, subject: t.codeSubject, html, text });
}
