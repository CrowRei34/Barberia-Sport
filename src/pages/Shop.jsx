import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import ProductCard from '../components/ProductCard.jsx';
import { SkeletonGrid } from '../components/ProductCardSkeleton.jsx';
import { FORMATS, matchesFormat, displayFromCents } from '../catalog.js';
import { formatUrl } from '../routes.js';

const FAMILIES = ['floral', 'woody', 'fresh', 'oriental', 'bundle'];
const PAGE = 12;

// The full catalog listing. Format pills (all / boxes / decants / luxury) are
// the primary navigation; scent family, search and sort refine within. A "Load
// more" reveal keeps a 20+ product catalog fast without capping how much of it
// is reachable. `presetFormat` is how /cajas and /decantes reuse this page as
// their own landing route, with the pill already chosen.
export default function Shop({ t, presetFormat }) {
  const { lang } = useStore();
  const navigate = useNavigate();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get('q') || '');
  const [sort, setSort] = useState('featured');
  const [visible, setVisible] = useState(PAGE);
  const category = params.get('category') || '';
  const format = presetFormat || (FORMATS.includes(params.get('format')) ? params.get('format') : '');

  useEffect(() => {
    api.get('/api/products').then(setProducts).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = products.filter((p) => {
      if (format && !matchesFormat(p, format)) return false;
      if (category && p.category !== category) return false;
      if (!q) return true;
      const notes = Object.values(p[`notes_${lang}`] || {}).flat().join(' ');
      return `${p.name} ${p[`tagline_${lang}`]} ${notes}`.toLowerCase().includes(q);
    });
    if (sort === 'priceAsc') list = [...list].sort((a, b) => displayFromCents(a) - displayFromCents(b));
    else if (sort === 'priceDesc') list = [...list].sort((a, b) => displayFromCents(b) - displayFromCents(a));
    else if (sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [products, query, category, format, sort, lang]);

  // Filter changes restart the reveal window.
  useEffect(() => { setVisible(PAGE); }, [query, category, format, sort]);

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const shown = filtered.slice(0, visible);

  return (
    <div className="page shop-page">
      <h1 className="page-title">{t.shop.title}</h1>
      {/* A pill goes to that format's own address. Writing ?format= instead
          left every pill inert on /cajas and /decantes, where presetFormat
          wins: the URL changed and the listing did not. */}
      <div className="category-pills">
        <button className={`pill ${!format ? 'pill-active' : ''}`} onClick={() => navigate(formatUrl(''))}>
          {t.shop.formats.all}
        </button>
        {FORMATS.map((f) => (
          <button key={f} className={`pill ${format === f ? 'pill-active' : ''}`} onClick={() => navigate(formatUrl(f))}>
            {t.shop.formats[f]}
          </button>
        ))}
      </div>
      <div className="shop-controls">
        <input
          type="search"
          className="input shop-search"
          placeholder={t.shop.search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="input shop-family" value={category} onChange={(e) => setParam('category', e.target.value)} aria-label={t.shop.allFamilies}>
          <option value="">{t.shop.allFamilies}</option>
          {FAMILIES.map((c) => <option key={c} value={c}>{t.shop.categories[c]}</option>)}
        </select>
        <select className="input shop-sort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t.shop.sort}>
          <option value="featured">{t.shop.sortFeatured}</option>
          <option value="priceAsc">{t.shop.sortPriceAsc}</option>
          <option value="priceDesc">{t.shop.sortPriceDesc}</option>
          <option value="name">{t.shop.sortName}</option>
        </select>
      </div>
      {loading ? (
        <SkeletonGrid count={6} className="grid-3" />
      ) : filtered.length === 0 ? (
        <p className="muted shop-empty">{t.shop.noResults}</p>
      ) : (
        <>
          <div className="product-grid grid-3">
            {shown.map((p) => <ProductCard key={p.id} product={p} t={t} preferDecant={format === 'decants'} />)}
          </div>
          {filtered.length > visible && (
            <div className="shop-more">
              <p className="muted">{t.shop.shown(shown.length, filtered.length)}</p>
              <button className="btn btn-ghost-dark" onClick={() => setVisible((v) => v + PAGE)}>
                {t.shop.loadMore}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
