import { Link } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import ProductImage from './ProductImage.jsx';
import ShareButton from './ShareButton.jsx';
import { money } from '../api.js';
import { useStore } from '../store.jsx';
import { hasDecants, decantFromCents, bottleFromCents, isOutOfStock } from '../catalog.js';

export default function ProductCard({ product, t, preferDecant = false }) {
  const { lang } = useStore();
  const isBox = Boolean(product.is_box);
  const decantPrice = decantFromCents(product);
  const bottlePrice = bottleFromCents(product);
  const out = isOutOfStock(product);
  let to = isBox ? ROUTES.boxUrl(product.slug) : ROUTES.productUrl(product.slug);
  if (!isBox && preferDecant) to += '?format=decant';
  return (
    // The share control is a sibling of the link, not a child: a <button> inside
    // an <a> is invalid HTML and breaks keyboard/AT navigation.
    <article className="product-card">
      <Link to={to} className="product-card-link">
        <div className="product-card-art">
          <ProductImage product={product} preferDecant={preferDecant} />
          {isBox && <span className="badge badge-box">{t.product.boxBadge}</span>}
          {product.is_bundle && <span className="badge badge-bundle">{t.product.bundleBadge}</span>}
          {!isBox && !product.is_bundle && hasDecants(product) && (
            <span className="badge badge-decant">{t.product.decantBadge}</span>
          )}
          {out && <span className="badge badge-out">{t.product.outOfStock}</span>}
        </div>
        <div className="product-card-body">
          <h3 className="product-card-name">{product.name}</h3>
          <p className="product-card-tagline">
            {isBox ? t.home.boxMeta(product.box.slots, product.box.decant_ml) : product[`tagline_${lang}`]}
          </p>
          {isBox ? (
            <>
              <p className="product-card-price">{money(product.box.price_cents)}</p>
              <span className="product-card-cta">{t.home.buildBox} →</span>
            </>
          ) : decantPrice != null ? (
            // Decants lead; the full-bottle price steps back to a second line.
            <>
              <p className="product-card-price">{t.product.decantFromPrice(money(decantPrice))}</p>
              {bottlePrice != null && (
                <p className="product-card-alt-price">{t.product.bottleFromPrice(money(bottlePrice))}</p>
              )}
            </>
          ) : (
            <p className="product-card-price">
              {bottlePrice != null && <span className="price-from">{t.shop.from} </span>}
              {money(bottlePrice ?? 0)}
            </p>
          )}
        </div>
      </Link>
      <ShareButton slug={product.slug} name={product.name} t={t} variant="icon" className="product-card-copy-link" />
    </article>
  );
}
