import { config } from './env.js';

// The customer-facing paths the server puts inside transactional email.
//
// Mirrored by copy from src/routes.js, not imported from it: the API must not
// depend on the SPA source tree being present, since production serves the
// built dist/ and a deploy may not ship src/ at all. Keep the two in step —
// an email pointing at the old English path is not immediately broken (App.jsx
// redirects it, carrying the query) but it costs the customer a hop and only
// survives for as long as that redirect does.
const PATHS = {
  account: '/cuenta',
  verify: '/cuenta/verificar',
  reset: '/cuenta/restablecer',
};

const url = (path) => `${config.baseUrl}${path}`;

export const links = {
  account: () => url(PATHS.account),
  // The post-verification redirect is already validated to a same-site relative
  // path by the caller; encode it so a query of its own cannot leak into ours.
  verify: (token, redirect = null) =>
    `${url(PATHS.verify)}?token=${token}${redirect ? `&redirect=${encodeURIComponent(redirect)}` : ''}`,
  reset: (token) => `${url(PATHS.reset)}?token=${token}`,
  adminOrder: (id) => url(`/admin/orders/${id}`),
};
