import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ROUTES, formatUrl } from '../routes.js';
import { api, money } from '../api.js';
import ProductCard from '../components/ProductCard.jsx';
import ProductImage from '../components/ProductImage.jsx';
import { SkeletonGrid } from '../components/ProductCardSkeleton.jsx';
import { matchesFormat } from '../catalog.js';

// Homepage hierarchy (decants first): box hero → boxes & packs → luxury
// bottles → brand story. Sections are curated previews of live catalog data —
// anything added in the admin appears here automatically — and each links to
// its complete listing in the shop. Legacy full-bottle collections are not
// promoted here.
export default function Home({ t }) {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api.get('/api/products').then(setProducts).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const boxes = products.filter((p) => matchesFormat(p, 'boxes'));
  const luxury = products.filter((p) => matchesFormat(p, 'luxury'));
  const hero = boxes.find((p) => p.featured) || boxes[0] || null;

  const section = (title, list, format, count, dark = false) => {
    if (!list.length) return null;
    const to = formatUrl(format);
    return (
      <section className={`section ${dark ? 'section-dark' : ''}`}>
        <div className="section-head">
          <h2>{title}</h2>
          <Link to={to} className="section-link">{t.home.viewAll}</Link>
        </div>
        <div className={`product-grid grid-${count}`}>
          {list.slice(0, count).map((p) => <ProductCard key={p.id} product={p} t={t} preferDecant={format === 'decants'} />)}
        </div>
      </section>
    );
  };

  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div className="hero-copy">
            <p className="hero-kicker">{t.hero.kicker}</p>
            <h1 className="hero-title">{t.hero.title}</h1>
            <p className="hero-subtitle">{t.hero.subtitle}</p>
            <div className="hero-ctas">
              {hero
                ? <Link to={ROUTES.boxUrl(hero.slug)} className="btn btn-gold">{t.hero.ctaBuild}</Link>
                : <Link to={ROUTES.boxes} className="btn btn-gold">{t.hero.ctaBuild}</Link>}
              <Link to={ROUTES.decants} className="btn btn-ghost">{t.hero.ctaDecants}</Link>
            </div>
          </div>
          <div className="hero-art">
            {loading ? (
              <div className="hero-feature hero-feature-skeleton">
                <span className="hero-feature-media skeleton-block" />
              </div>
            ) : hero ? (
              <Link to={ROUTES.boxUrl(hero.slug)} className="hero-feature">
                <span className="hero-feature-label">{t.hero.boxLabel}</span>
                <span className="hero-feature-media">
                  <ProductImage product={hero} />
                  <span className="badge badge-box">{t.product.boxBadge}</span>
                </span>
                <span className="hero-feature-body">
                  <span className="hero-feature-name">{hero.name}</span>
                  <span className="hero-feature-tagline">{t.home.boxMeta(hero.box.slots, hero.box.decant_ml)}</span>
                  <span className="hero-feature-price">{money(hero.box.price_cents)}</span>
                  <span className="btn btn-gold hero-feature-cta">{t.home.buildBox} →</span>
                </span>
              </Link>
            ) : null}
          </div>
        </div>
      </section>

      {loading ? (
        <section className="section"><SkeletonGrid count={3} className="grid-3" /></section>
      ) : (
        <>
          {section(t.home.boxes, boxes, 'boxes', 3)}
          {section(t.home.luxury, luxury, 'luxury', 4, true)}
        </>
      )}

      <section className="section brand-story">
        <div className="brand-story-inner">
          <img src="/assets/OneColorDarkVersion.png" alt="" className="brand-story-mark" />
          <div>
            <h2>{t.home.storyTitle}</h2>
            <p>{t.home.story}</p>
          </div>
        </div>
        <div className="values">
          <div className="value">
            <h3>{t.home.valueAuthentic}</h3>
            <p>{t.home.valueAuthenticText}</p>
          </div>
          <div className="value">
            <h3>{t.home.valueShipping}</h3>
            <p>{t.home.valueShippingText}</p>
          </div>
          <div className="value">
            <h3>{t.home.valueReturns}</h3>
            <p>{t.home.valueReturnsText}</p>
          </div>
        </div>
      </section>
    </>
  );
}
