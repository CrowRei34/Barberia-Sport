export const ROUTES = {
  home: '/',
  shop: '/tienda',
  boxes: '/cajas',
  decants: '/decantes',
  product: '/producto/:slug',
  productUrl: (slug) => `/producto/${slug}`,
  box: '/caja/:slug',
  boxUrl: (slug) => `/caja/${slug}`,
  cart: '/carrito',
  checkout: '/pago',
  confirmation: '/confirmacion',
  account: '/cuenta',
  reset: '/cuenta/restablecer',
  verify: '/cuenta/verificar',
  legal: '/legal/:page',
  legalUrl: (page) => `/legal/${page}`
};

// One URL per meaning. Boxes and decants have landing routes of their own, so
// the listing for those formats lives at /cajas and /decantes rather than at a
// query those routes would override — everything else is a filter on /tienda.
// Shared by the shop's format pills, the homepage section links and the footer,
// which were each spelling the same mapping out separately.
export const formatUrl = (format) => {
  if (format === 'boxes') return ROUTES.boxes;
  if (format === 'decants') return ROUTES.decants;
  return format ? `${ROUTES.shop}?format=${format}` : ROUTES.shop;
};
