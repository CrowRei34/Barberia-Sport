import { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { Field, isNonEmpty } from '../components/forms.jsx';
import BottleArt from '../components/BottleArt.jsx';
import ProductImage from '../components/ProductImage.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import ShareButton from '../components/ShareButton.jsx';

const CATEGORIES = ['floral', 'woody', 'fresh', 'oriental', 'bundle'];
const DEFAULT_ART = { glass: '#1b1611', liquid: '#8a6a2f', accent: '#c9a25a' };
const PAGE_SIZES = [10, 25, 50];
const MAX_IMAGE_BYTES = 512 * 1024;
const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif)$/;
const DEFAULT_GIFT_QTY = 2;
const MAX_GIFT_QTY = 12;
const MAX_BUNDLE_QTY = 12;

// How long a confirmation stays on screen. Left up permanently, banners pile
// into scenery and stop being read; one that offers an undo is given longer,
// because it has to outlive the second thought that follows the click.
const FEEDBACK_MS = 6000;
const UNDO_MS = 12000;

// Dollar <-> cents helpers. The database stores cents; the merchant only ever
// sees and types dollars, mirroring the promotions form.
const centsToDollars = (cents) => (cents ? (cents / 100).toFixed(2) : '');
function dollarsToCents(str) {
  const s = String(str).trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return cents > 0 ? cents : null;
}
const notesToStr = (arr) => (Array.isArray(arr) ? arr.join(', ') : '');
const strToNotes = (str) => String(str).split(',').map((s) => s.trim()).filter(Boolean);

// URL-friendly slug from a product name (lowercase, accents stripped, hyphens).
function slugify(s) {
  return String(s).toLowerCase().trim()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const emptyVariant = (type = 'full_bottle') => ({
  id: null, type, label: '', volume_ml: '', price: '', stock: '0', active: true,
});

const emptyProduct = {
  name: '', slug: '', category: 'floral', stock: 0,
  tagline_en: '', tagline_es: '', desc_en: '', desc_es: '',
  variants: [
    { id: null, type: 'decant', label: '5 ml', volume_ml: 5, price_cents: 0, stock: 0, active: true },
    { id: null, type: 'full_bottle', label: '50 ml', volume_ml: null, price_cents: 0, stock: 0, active: true },
  ],
  is_bundle: false, bundle_items: [], is_box: false,
  box_config: { slots: 5, decant_ml: 10, price_cents: 0, allow_duplicates: true, eligible_product_ids: [] },
  price_tier: 'affordable', featured: false, best_seller: false,
  notes_en: {}, notes_es: {}, art: { ...DEFAULT_ART }, image_url: '', decant_image_url: '',
  // A new perfume ships with the promotion on; 0 turns it off.
  gift_decant_qty: 2,
};

// The three shapes a catalog row can take. is_box/is_bundle are two independent
// booleans in the database, but to the merchant they are one question — and
// answering it changes which half of the form is relevant, so it is asked once,
// in plain words, instead of as two checkboxes that quietly contradict.
const productKind = (p) => (p.is_box ? 'box' : p.is_bundle ? 'collection' : 'perfume');
const KIND_FLAGS = {
  perfume: { is_box: false, is_bundle: false },
  collection: { is_box: false, is_bundle: true },
  box: { is_box: true, is_bundle: false },
};

// Per-row formats summary. Spelling out every variant ("5 ml $32.00 · 10 ml
// $55.00 · 30 ml …") ran to three wrapped lines per row and crushed the name
// column, which is what the merchant actually scans by. Counts and a price
// range say the same thing in one line; the per-variant detail is one click
// away in the edit form, where it can be changed anyway.
function FormatCell({ p, t }) {
  if (p.is_box) {
    const c = p.box_config || {};
    return <span>{`${c.slots || '?'} × ${c.decant_ml || '?'} ml — ${money(c.price_cents || 0)}`}</span>;
  }
  const vs = p.variants || [];
  if (vs.length === 0) return <span className="muted">—</span>;
  const decants = vs.filter((v) => v.type === 'decant').length;
  const bottles = vs.filter((v) => v.type === 'full_bottle').length;
  const hidden = vs.filter((v) => v.active === false).length;
  const prices = vs.map((v) => v.price_cents);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const counts = [
    decants > 0 && t.admin.decantCount(decants),
    bottles > 0 && t.admin.bottleCount(bottles),
  ].filter(Boolean).join(' · ');
  return (
    <>
      <span className="format-counts">{counts}</span>
      <span className="format-range">{low === high ? money(low) : `${money(low)} – ${money(high)}`}</span>
      {hidden > 0 && <span className="format-hidden">{t.admin.hiddenVariants(hidden)}</span>}
    </>
  );
}

function stockSummary(p) {
  if (p.is_box) return p.stock;
  return (p.variants || []).reduce((sum, v) => sum + (v.stock || 0), 0);
}

export default function AdminProducts({ t }) {
  const [products, setProducts] = useState([]);
  const [editing, setEditing] = useState(null); // product object or 'new'
  const [error, setError] = useState(null);

  // List controls
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [format, setFormat] = useState(''); // '' | 'perfume' | 'decants' | 'box' | 'collection'
  const [tier, setTier] = useState(''); // '' | 'affordable' | 'luxury'
  const [status, setStatus] = useState('visible'); // '' | 'visible' | 'hidden' — default to visible
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const [toDelete, setToDelete] = useState(null);
  const [feedback, setFeedback] = useState(null); // { kind, msg, undo }

  const load = () => api.get('/api/admin/products').then(setProducts).catch(() => {});
  useEffect(() => { load(); }, []);

  // A message that clears itself: the merchant should never have to tidy up
  // after being told something worked.
  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(null), feedback.undo ? UNDO_MS : FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  // Apply a change to the row on screen first and reconcile with the server
  // afterwards, so a switch answers the click rather than the round trip.
  const patchRow = (id, changes) =>
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...changes } : p)));
  const replaceRow = (fresh) =>
    setProducts((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p)));

  const toggleActive = async (p) => {
    const next = !p.active;
    patchRow(p.id, { active: next });
    try {
      const fresh = await api.patch(`/api/admin/products/${p.id}/active`, { active: next });
      replaceRow(fresh);
      setFeedback({
        kind: 'success',
        msg: next ? t.admin.shownMsg(p.name) : t.admin.hiddenMsg(p.name),
        undo: () => toggleActive({ ...p, active: next }),
      });
    } catch {
      patchRow(p.id, { active: p.active });
      setFeedback({ kind: 'error', msg: t.admin.actionFailed });
    }
  };

  // The storefront promises free decants only when the quantity is set *and* a
  // decant variant is on sale (see gift_decant in server/routes/store.js), so
  // the list has to judge the offer the same way — otherwise this column would
  // claim "× 2" for a perfume that has no decant to give away.
  const offerState = (p) => {
    if (p.is_box || p.is_bundle) return 'n/a';
    if (!(p.variants || []).some((v) => v.type === 'decant' && v.active !== false)) return 'nodecant';
    return p.gift_decant_qty > 0 ? 'on' : 'off';
  };

  const toggleGift = async (p, enabled) => {
    // Mirror the server's restore rule (own quantity, else the remembered one,
    // else the default) so the cell settles on the right number immediately
    // instead of flicking through a placeholder.
    const optimistic = enabled
      ? Math.min(MAX_GIFT_QTY, p.gift_decant_qty || p.gift_decant_qty_prev || DEFAULT_GIFT_QTY)
      : 0;
    patchRow(p.id, { gift_decant_qty: optimistic });
    try {
      const fresh = await api.patch(`/api/admin/products/${p.id}/gift-decant`, { enabled });
      replaceRow(fresh);
      setFeedback({
        kind: 'success',
        msg: enabled ? t.admin.giftOnMsg(fresh.gift_decant_qty) : t.admin.giftOffMsg,
        undo: () => toggleGift(fresh, !enabled),
      });
    } catch (err) {
      patchRow(p.id, { gift_decant_qty: p.gift_decant_qty });
      setFeedback({
        kind: 'error',
        msg: err.data?.error === 'no_decant' ? t.admin.giftNoDecant : t.admin.actionFailed,
      });
    }
  };

  const save = async (form) => {
    setError(null);
    try {
      if (form.id) await api.put(`/api/admin/products/${form.id}`, form);
      else await api.post('/api/admin/products', form);
      setEditing(null);
      setFeedback({ kind: 'success', msg: t.admin.productSavedName(form.name) });
      load();
    } catch (err) {
      setError(err.data?.error || err.message);
    }
  };

  const confirmDelete = async () => {
    const p = toDelete;
    setToDelete(null);
    try {
      await api.del(`/api/admin/products/${p.id}`);
      setFeedback({ kind: 'success', msg: t.admin.productDeleted });
      load();
    } catch {
      setFeedback({ kind: 'error', msg: t.admin.actionFailed });
    }
  };

  // Filter + paginate on the client (the catalog is small and fetched whole).
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (category && p.category !== category) return false;
      if (format === 'perfume' && (p.is_box || p.is_bundle)) return false;
      if (format === 'decants' && !(p.variants || []).some((v) => v.type === 'decant')) return false;
      if (format === 'box' && !p.is_box) return false;
      if (format === 'collection' && !p.is_bundle) return false;
      if (tier && !p.is_box && !p.is_bundle && p.price_tier !== tier) return false;
      if (status === 'visible' && !p.active) return false;
      if (status === 'hidden' && p.active) return false;
      if (q && !`${p.name} ${p.slug}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [products, query, category, format, tier, status]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const pageItems = filtered.slice((current - 1) * pageSize, current * pageSize);

  // Any filter change returns to page 1.
  const resetPage = () => setPage(1);
  // "Visible only" is the default, so a hidden product is missing from the list
  // for a reason the merchant did not choose and cannot see. Counting it as an
  // active filter is what makes the count line — and the way back — honest.
  const narrowed = Boolean(query || category || format || tier || status);
  const clearFilters = () => {
    setQuery(''); setCategory(''); setFormat(''); setTier(''); setStatus('');
    resetPage();
  };

  if (editing) {
    return (
      <ProductForm
        t={t}
        initial={editing === 'new' ? emptyProduct : editing}
        perfumes={products.filter((p) => !p.is_bundle && !p.is_box && !p.archived)}
        error={error}
        onSave={save}
        onCancel={() => { setEditing(null); setError(null); }}
      />
    );
  }

  return (
    <div>
      <div className="admin-page-head">
        <h1>{t.admin.products}</h1>
        <button className="btn btn-gold" onClick={() => setEditing('new')}>{t.admin.newProduct}</button>
      </div>

      <FeedbackBar t={t} feedback={feedback} onDismiss={() => setFeedback(null)} />

      <div className="admin-filters">
        <input
          className="input admin-filter-search"
          type="search"
          placeholder={t.admin.searchProducts}
          value={query}
          onChange={(e) => { setQuery(e.target.value); resetPage(); }}
        />
        <select className="input" value={format} onChange={(e) => { setFormat(e.target.value); resetPage(); }}>
          <option value="">{t.admin.allFormats}</option>
          <option value="perfume">{t.admin.formatPerfume}</option>
          <option value="decants">{t.admin.formatDecant}</option>
          <option value="box">{t.admin.formatBox}</option>
          <option value="collection">{t.admin.formatCollection}</option>
        </select>
        <select className="input" value={tier} onChange={(e) => { setTier(e.target.value); resetPage(); }}>
          <option value="">{t.admin.allTiers}</option>
          <option value="luxury">{t.admin.tierLuxury}</option>
          {/* Stored as 'affordable' — the column keeps its two values, but the
              merchant only ever sees the mark being on or off. */}
          <option value="affordable">{t.admin.tierNone}</option>
        </select>
        <select className="input" value={category} onChange={(e) => { setCategory(e.target.value); resetPage(); }}>
          <option value="">{t.admin.allCategories}</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{t.shop.categories[c]}</option>)}
        </select>
        <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); resetPage(); }}>
          <option value="">{t.admin.allStatusesProducts}</option>
          <option value="visible">{t.admin.onlyVisible}</option>
          <option value="hidden">{t.admin.onlyHidden}</option>
        </select>
      </div>

      {/* What you are looking at, and how to get back to everything. Without
          this line a filtered list and a shrinking catalog look identical. */}
      <div className="admin-result-line">
        <span className="muted">{t.admin.showingCount(filtered.length, products.length)}</span>
        {narrowed && (
          <button className="link-button" onClick={clearFilters}>{t.admin.clearFilters}</button>
        )}
      </div>

      {pageItems.length === 0 ? (
        <div className="admin-empty">
          <p className="muted">{narrowed ? t.admin.noProducts : t.admin.noProductsYet}</p>
          {narrowed
            ? <button className="btn btn-ghost-dark btn-sm" onClick={clearFilters}>{t.admin.clearFilters}</button>
            : <button className="btn btn-gold btn-sm" onClick={() => setEditing('new')}>{t.admin.newProduct}</button>}
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="admin-table admin-catalog-table">
              <thead>
                <tr>
                  <th>{t.admin.nameField}</th>
                  <th>{t.admin.formatsColumn}</th>
                  <th className="admin-col-num">{t.admin.stockField}</th>
                  <th className="admin-col-mid">{t.admin.giftColumn}</th>
                  <th className="admin-col-mid">{t.admin.statusLabel}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((p) => {
                  const offer = offerState(p);
                  const stock = stockSummary(p);
                  // Category, tier and slug used to be columns of their own.
                  // They are attributes *of the product*, not things the
                  // merchant scans down a column, so they sit under the name —
                  // same information, four columns of quiet reclaimed.
                  const meta = [
                    t.shop.categories[p.category] || p.category,
                    // Only the mark is worth a word; its absence is the norm.
                    !p.is_box && !p.is_bundle && p.price_tier === 'luxury' && t.admin.tierLuxury,
                    `/${p.slug}`,
                  ].filter(Boolean).join(' · ');
                  return (
                    <tr key={p.id} className={p.active ? '' : 'row-hidden'}>
                      <td>
                        <div className="admin-name-cell">
                          <span className="admin-thumb"><ProductImage product={p} /></span>
                          <span className="admin-name-text">
                            <span className="admin-name-line">
                              <strong>{p.name}</strong>
                              {p.is_box && <span className="badge badge-box badge-inline">{t.product.boxBadge}</span>}
                              {p.is_bundle && <span className="badge badge-bundle badge-inline">{t.product.bundleBadge}</span>}
                            </span>
                            <span className="admin-name-meta">{meta}</span>
                          </span>
                        </div>
                      </td>
                      <td className="admin-variant-cell"><FormatCell p={p} t={t} /></td>
                      <td className={`admin-col-num ${stock === 0 ? 'stock-zero' : ''}`}>{stock}</td>
                      {/* State and control in one cell: a row action reading
                          "restore offer" several columns from the count left the
                          merchant guessing what it applied to. */}
                      <td className="admin-gift-cell">
                        {offer === 'n/a' ? <span className="muted">—</span> : (
                          <button
                            className={`gift-switch gift-switch-${offer}`}
                            aria-pressed={offer === 'on'}
                            title={offer === 'on' ? `${t.admin.giftOn(p.gift_decant_qty)} — ${t.admin.giftTurnOff}`
                              : offer === 'nodecant' ? t.admin.giftNoDecant
                                : `${t.admin.giftOff} — ${t.admin.giftTurnOn}`}
                            onClick={() => (offer === 'nodecant' ? setEditing(p) : toggleGift(p, offer !== 'on'))}
                          >
                            {offer === 'on' ? t.admin.giftCellOn(p.gift_decant_qty)
                              : offer === 'nodecant' ? t.admin.giftCellNoDecant
                                : t.admin.giftCellOff}
                          </button>
                        )}
                      </td>
                      <td className="admin-col-mid">
                        <button
                          className={`visibility-switch visibility-switch-${p.active ? 'on' : 'off'}`}
                          aria-pressed={p.active}
                          title={p.active ? t.admin.hide : t.admin.show}
                          onClick={() => toggleActive(p)}
                        >
                          {p.active ? t.admin.visible : t.admin.hidden}
                        </button>
                      </td>
                      <td className="admin-row-actions">
                        <button className="btn btn-ghost-dark btn-xs" onClick={() => setEditing(p)}>{t.admin.edit}</button>
                        <ShareButton slug={p.slug} name={p.name} t={t} variant="link" />
                        <button className="link-button link-danger" onClick={() => setToDelete(p)}>{t.admin.deleteProduct}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="admin-pagination">
            <div className="pagination-meta">
              <label className="per-page">
                {t.admin.perPage}
                <select className="input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); resetPage(); }}>
                  {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <div className="pagination-controls">
              <button className="btn btn-ghost-dark btn-sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>
                ← {t.admin.pagePrev}
              </button>
              <span className="page-indicator">{t.admin.pageOf(current, pages)}</span>
              <button className="btn btn-ghost-dark btn-sm" disabled={current >= pages} onClick={() => setPage(current + 1)}>
                {t.admin.pageNext} →
              </button>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t.admin.confirmProductDeleteTitle}
        body={toDelete ? t.admin.confirmProductDeleteBody(toDelete.name) : ''}
        confirmLabel={t.admin.confirmProductDelete}
        cancelLabel={t.admin.cancel}
        danger
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

// One banner, one place, always the same place — and where the action can be
// walked back, the way back travels with the confirmation instead of being
// something the merchant has to reconstruct.
export function FeedbackBar({ t, feedback, onDismiss }) {
  if (!feedback) return null;
  return (
    <div className={`admin-feedback admin-feedback-${feedback.kind}`} role="status">
      <span>{feedback.msg}</span>
      <span className="admin-feedback-actions">
        {feedback.undo && (
          <button className="link-button admin-undo" onClick={() => { onDismiss(); feedback.undo(); }}>
            {t.admin.undo}
          </button>
        )}
        <button className="admin-feedback-close" onClick={onDismiss} aria-label={t.admin.dismiss}>×</button>
      </span>
    </div>
  );
}

// A section of the form that stays out of the way until it is wanted. The
// summary is the point: closed, it still reports what is inside, so nothing is
// hidden — only quiet. Sections that can hold a validation error (variants, box
// configuration) are never collapsible, so an error can never be missed.
function Section({ title, hint, summary, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`field-group ${open ? 'field-group-open' : ''}`}>
      <button type="button" className="field-group-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="field-group-chevron" aria-hidden="true">›</span>
        <span className="field-group-title">{title}</span>
        <span className="field-group-summary">{summary}</span>
      </button>
      {open && (
        <div className="field-group-body">
          {hint && <p className="field-hint">{hint}</p>}
          {children}
        </div>
      )}
    </section>
  );
}

// Builds the editable shape once, so the same function can produce the
// comparison snapshot the unsaved-changes guard needs.
function toFormState(initial) {
  return {
    ...initial,
    variants: (initial.variants || []).map((v) => ({
      id: v.id ?? null, type: v.type, label: v.label,
      volume_ml: v.volume_ml ?? '', price: centsToDollars(v.price_cents),
      stock: String(v.stock ?? 0), active: v.active !== false,
    })),
    box_config: {
      slots: initial.box_config?.slots ?? 5,
      decant_ml: initial.box_config?.decant_ml ?? 10,
      price: centsToDollars(initial.box_config?.price_cents),
      allow_duplicates: initial.box_config?.allow_duplicates !== false,
      eligible_product_ids: initial.box_config?.eligible_product_ids || [],
    },
    notes_en: initial.notes_en || {},
    notes_es: initial.notes_es || {},
    art: { ...DEFAULT_ART, ...(initial.art || {}) },
  };
}

function ProductForm({ t, initial, perfumes, error, onSave, onCancel }) {
  // Variants hold a dollar string in `price`; notes/art are plain objects.
  const [form, setForm] = useState(() => toFormState(initial));
  const [pristine] = useState(() => JSON.stringify(toFormState(initial)));
  const [errors, setErrors] = useState({});
  // Existing products keep their slug fixed (don't change the URL on unrelated
  // edits); new products auto-derive the slug from the name until the admin
  // types their own.
  const [slugEdited, setSlugEdited] = useState(Boolean(initial.id));
  const [imageError, setImageError] = useState(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const dirty = JSON.stringify(form) !== pristine;
  const kind = productKind(form);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const clearErr = (key) => { if (errors[key]) setErrors((p) => ({ ...p, [key]: null })); };

  const onNameChange = (v) => {
    setForm((f) => ({ ...f, name: v, ...(!f.id && !slugEdited ? { slug: slugify(v) } : {}) }));
    clearErr('name');
  };
  const onSlugChange = (v) => { setSlugEdited(true); set('slug', v); clearErr('slug'); };

  const setVariant = (i, key, value) => {
    const next = form.variants.map((v, idx) => {
      if (idx !== i) return v;
      const updated = { ...v, [key]: value };
      // Auto-derive the label from the volume for decants until the admin
      // types their own — never the other way around.
      // A decant's label *is* its volume, and the row no longer offers a
      // separate field for it, so it is kept in step here rather than left to
      // drift out of agreement with the number the merchant typed.
      if (key === 'volume_ml' && updated.type === 'decant') {
        updated.label = value === '' ? '' : `${value} ml`;
      }
      // Switching format moves the size between the two fields rather than
      // leaving a stale number behind. A bottle has no volume of its own —
      // its size is the label — so keeping one only produced a row that
      // contradicted itself: labelled "50 ml", volume 1.
      if (key === 'type') {
        if (value === 'full_bottle') updated.volume_ml = '';
        else {
          const fromLabel = /^\s*([\d.]+)\s*ml\b/i.exec(updated.label || '');
          const ml = updated.volume_ml || (fromLabel ? fromLabel[1] : '');
          updated.volume_ml = ml;
          updated.label = ml ? `${ml} ml` : '';
        }
      }
      return updated;
    });
    set('variants', next);
    if (errors.variants?.[i]) {
      const row = next[i];
      if (isNonEmpty(row.label) && dollarsToCents(row.price) != null && (row.type !== 'decant' || Number(row.volume_ml) > 0)) {
        setErrors((p) => {
          const variants = { ...(p.variants || {}) };
          delete variants[i];
          return { ...p, variants: Object.keys(variants).length ? variants : undefined };
        });
      }
    }
  };
  const setBox = (key, value) => set('box_config', { ...form.box_config, [key]: value });
  const setNote = (lang, key, value) => set(`notes_${lang}`, { ...form[`notes_${lang}`], [key]: strToNotes(value) });
  const setArt = (key, value) => set('art', { ...form.art, [key]: value });

  const onImageFile = (field) => (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file
    if (!file) return;
    setImageError(null);
    if (!IMAGE_TYPES.test(file.type)) { setImageError(t.admin.imageBadType); return; }
    if (file.size > MAX_IMAGE_BYTES) { setImageError(t.admin.imageTooBig); return; }
    const reader = new FileReader();
    reader.onload = () => set(field, String(reader.result));
    reader.readAsDataURL(file);
  };

  const toggleBundleItem = (productId) => {
    const items = form.bundle_items.some((b) => b.product_id === productId)
      ? form.bundle_items.filter((b) => b.product_id !== productId)
      : [...form.bundle_items, { product_id: productId, qty: 1 }];
    set('bundle_items', items);
  };

  // Clamped here as well as on the server: the stepper should never be able to
  // put the form into a state the save would reject.
  const setBundleQty = (productId, value) => {
    const qty = Math.max(1, Math.min(MAX_BUNDLE_QTY, Math.round(Number(value)) || 1));
    set('bundle_items', form.bundle_items.map((b) => (b.product_id === productId ? { ...b, qty } : b)));
  };
  const bundleKinds = form.bundle_items.length;
  const bundleUnits = form.bundle_items.reduce((sum, b) => sum + (Number(b.qty) || 1), 0);

  const toggleEligible = (productId) => {
    const ids = form.box_config.eligible_product_ids.includes(productId)
      ? form.box_config.eligible_product_ids.filter((id) => id !== productId)
      : [...form.box_config.eligible_product_ids, productId];
    setBox('eligible_product_ids', ids);
  };

  const leave = () => (dirty ? setConfirmLeave(true) : onCancel());

  const submit = (e) => {
    e.preventDefault();
    const errs = {};
    if (!isNonEmpty(form.name)) errs.name = t.admin.required;
    if (!isNonEmpty(form.slug)) errs.slug = t.admin.required;
    let variantsOut = [];
    let boxOut = null;
    if (form.is_box) {
      const priceCents = dollarsToCents(form.box_config.price);
      if (priceCents == null) errs.boxPrice = t.admin.priceError;
      const slots = Number(form.box_config.slots);
      if (!Number.isInteger(slots) || slots < 1) errs.boxSlots = t.admin.required;
      const ml = Number(form.box_config.decant_ml);
      if (!(ml > 0)) errs.boxMl = t.admin.required;
      boxOut = {
        slots, decant_ml: ml, price_cents: priceCents,
        allow_duplicates: Boolean(form.box_config.allow_duplicates),
        eligible_product_ids: form.box_config.eligible_product_ids,
      };
    } else {
      const variantErrs = {};
      variantsOut = form.variants.map((v, i) => {
        const cents = dollarsToCents(v.price);
        if (!isNonEmpty(v.label)) variantErrs[i] = t.admin.required;
        else if (cents == null) variantErrs[i] = t.admin.priceError;
        else if (v.type === 'decant' && !(Number(v.volume_ml) > 0)) variantErrs[i] = t.admin.required;
        return {
          id: v.id, type: v.type, label: String(v.label).trim(),
          volume_ml: v.volume_ml === '' ? null : Number(v.volume_ml),
          price_cents: cents, stock: Math.max(0, Number(v.stock) || 0),
          active: Boolean(v.active),
        };
      });
      if (form.variants.length === 0) errs.variantsEmpty = t.admin.required;
      if (Object.keys(variantErrs).length) errs.variants = variantErrs;
    }
    // Mirror the server's rule so a bad number is caught before the round trip.
    if (!form.is_box && !form.is_bundle) {
      const g = Number(form.gift_decant_qty);
      if (!Number.isInteger(g) || g < 0 || g > MAX_GIFT_QTY) errs.gift_decant_qty = t.admin.giftQtyError;
    }
    if (Object.keys(errs).length) { setErrors(errs); return; }
    onSave({
      ...form,
      stock: Number(form.stock),
      variants: variantsOut,
      box_config: boxOut,
      notes_en: form.notes_en, notes_es: form.notes_es, art: form.art,
    });
  };

  const noteCount = ['top', 'heart', 'base']
    .reduce((n, k) => n + (form.notes_en[k]?.length || 0) + (form.notes_es[k]?.length || 0), 0);
  const hasPhoto = Boolean(form.image_url);
  const hasDecantPhoto = Boolean(form.decant_image_url);

  return (
    <form className="admin-card admin-product-form" onSubmit={submit} noValidate>
      {/* The way back, in the place a way back always is. Editing replaces the
          list, so without this the merchant has only the browser to trust. */}
      <button type="button" className="breadcrumb admin-form-back" onClick={leave}>
        ← {t.admin.products}
      </button>
      <div className="admin-form-head">
        <span className="admin-form-eyebrow">{form.id ? t.admin.editProduct : t.admin.newProduct}</span>
        <h1>{form.name || (form.id ? t.admin.editProduct : t.admin.newProductHeading)}</h1>
      </div>

      {/* Asked once, in words, before anything else: the answer decides which
          half of this form the merchant will be reading. */}
      <div className="field">
        <label>{t.admin.kindQuestion}</label>
        <div className="kind-choice">
          {['perfume', 'collection', 'box'].map((k) => (
            <button
              type="button"
              key={k}
              className={`kind-option ${kind === k ? 'kind-option-active' : ''}`}
              aria-pressed={kind === k}
              onClick={() => setForm((f) => ({ ...f, ...KIND_FLAGS[k] }))}
            >
              <span className="kind-option-name">{t.admin.kindNames[k]}</span>
              <span className="kind-option-hint">{t.admin.kindHints[k]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="field-row">
        <Field id="pf-name" label={t.admin.nameField} required error={errors.name}>
          {({ id }) => <input id={id} className="input" value={form.name} onChange={(e) => onNameChange(e.target.value)} />}
        </Field>
        <Field id="pf-slug" label={t.admin.slugField} required error={errors.slug} hint={!form.id ? t.admin.slugAuto : undefined}>
          {({ id }) => <input id={id} className="input" value={form.slug} onChange={(e) => onSlugChange(e.target.value)} />}
        </Field>
      </div>

      <div className="admin-flags">
        {/* One mark, not a price scale: a perfume either carries the luxury
            distinction or it is simply one of the fragrances. Stored in the
            same price_tier column ('luxury' | 'affordable'). */}
        {!form.is_box && !form.is_bundle && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.price_tier === 'luxury'}
              onChange={(e) => set('price_tier', e.target.checked ? 'luxury' : 'affordable')}
            />
            <span>{t.admin.luxuryFlag}</span>
          </label>
        )}
        <label className="checkbox-row">
          <input type="checkbox" checked={!!form.featured} onChange={(e) => set('featured', e.target.checked)} />
          <span>{t.admin.featuredField}</span>
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={!!form.best_seller} onChange={(e) => set('best_seller', e.target.checked)} />
          <span>{t.admin.bestSellerField}</span>
        </label>
      </div>

      <div className="field-row">
        {!form.is_box && (
          <Field id="pf-category" label={t.admin.categoryField}>
            {({ id }) => (
              <select id={id} className="input" value={form.category} onChange={(e) => set('category', e.target.value)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{t.shop.categories[c]}</option>)}
              </select>
            )}
          </Field>
        )}
        {!form.is_box && !form.is_bundle && (
          <Field id="pf-gift" label={t.admin.giftQtyField} hint={t.admin.giftQtyHint} error={errors.gift_decant_qty}>
            {({ id }) => (
              <div className="gift-qty-field">
                <input
                  id={id} className="input" type="number" min="0" max={MAX_GIFT_QTY}
                  value={form.gift_decant_qty ?? 0}
                  onChange={(e) => set('gift_decant_qty', e.target.value)}
                />
                <span className={Number(form.gift_decant_qty) > 0 ? 'gift-state-on' : 'muted'}>
                  {Number(form.gift_decant_qty) > 0
                    ? t.admin.giftOn(Number(form.gift_decant_qty))
                    : t.admin.giftOff}
                </span>
              </div>
            )}
          </Field>
        )}
        {form.is_box && (
          <Field id="pf-stock" label={t.admin.packageStock}>
            {({ id }) => <input id={id} className="input" type="number" min="0" value={form.stock} onChange={(e) => set('stock', e.target.value)} />}
          </Field>
        )}
      </div>

      <div className="field-row">
        <Field id="pf-tag-en" label={t.admin.taglineEn}>
          {({ id }) => <input id={id} className="input" value={form.tagline_en} onChange={(e) => set('tagline_en', e.target.value)} />}
        </Field>
        <Field id="pf-tag-es" label={t.admin.taglineEs}>
          {({ id }) => <input id={id} className="input" value={form.tagline_es} onChange={(e) => set('tagline_es', e.target.value)} />}
        </Field>
      </div>
      <Field id="pf-desc-en" label={t.admin.descEn}>
        {({ id }) => <textarea id={id} className="input" rows="3" value={form.desc_en} onChange={(e) => set('desc_en', e.target.value)} />}
      </Field>
      <Field id="pf-desc-es" label={t.admin.descEs}>
        {({ id }) => <textarea id={id} className="input" rows="3" value={form.desc_es} onChange={(e) => set('desc_es', e.target.value)} />}
      </Field>

      {form.is_box ? (
        <fieldset className="admin-fieldset">
          <legend>{t.admin.boxTitle}</legend>
          <div className="field-row">
            <Field id="bx-slots" label={t.admin.boxSlots} required error={errors.boxSlots}>
              {({ id }) => <input id={id} className="input" type="number" min="1" max="24" value={form.box_config.slots}
                onChange={(e) => setBox('slots', e.target.value)} />}
            </Field>
            <Field id="bx-ml" label={t.admin.boxSizeMl} required error={errors.boxMl}>
              {({ id }) => <input id={id} className="input" type="number" min="1" step="0.5" value={form.box_config.decant_ml}
                onChange={(e) => setBox('decant_ml', e.target.value)} />}
            </Field>
            <Field id="bx-price" label={t.admin.boxPrice} required error={errors.boxPrice}>
              {({ id }) => (
                <div className="price-input">
                  <span className="price-prefix">$</span>
                  <input id={id} className={`input ${errors.boxPrice ? 'input-invalid' : ''}`} inputMode="decimal"
                    placeholder="129.00" value={form.box_config.price} onChange={(e) => setBox('price', e.target.value)} />
                </div>
              )}
            </Field>
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={!!form.box_config.allow_duplicates}
              onChange={(e) => setBox('allow_duplicates', e.target.checked)} />
            <span>{t.admin.boxAllowDup}</span>
          </label>
          <div className="field">
            <label>{t.admin.boxEligible}</label>
            <p className="field-hint">{t.admin.boxEligibleHint}</p>
            <div className="admin-bundle-picker">
              {perfumes.map((p) => (
                <label key={p.id} className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={form.box_config.eligible_product_ids.includes(p.id)}
                    onChange={() => toggleEligible(p.id)}
                  />
                  <span>{p.name}</span>
                </label>
              ))}
            </div>
          </div>
        </fieldset>
      ) : (
        <div className="field">
          <label>{t.admin.variantsField} *</label>
          <p className="field-hint">{t.admin.variantsHint}</p>
          {form.variants.map((v, i) => {
            const rowErr = errors.variants?.[i];
            const isDecant = v.type === 'decant';
            return (
              <div key={i}>
                <div className="admin-variant-row">
                  <select className="input" value={v.type} onChange={(e) => setVariant(i, 'type', e.target.value)} aria-label={t.admin.variantType}>
                    <option value="decant">{t.admin.typeDecant}</option>
                    <option value="full_bottle">{t.admin.typeBottle}</option>
                  </select>
                  {/* One field for the size, whichever the format needs. A
                      decant is a volume — the number is what matches it to a
                      box's slot size — and its label is that volume ("5 ml"),
                      so asking for both put two fields on one fact and let
                      them disagree. A bottle has no volume of its own; its
                      size is free text, because a set is "2 × 50 ml". */}
                  {isDecant ? (
                    <div className="volume-input">
                      <input
                        className={`input ${rowErr ? 'input-invalid' : ''}`} type="number" min="0" step="0.5" placeholder="5"
                        value={v.volume_ml} onChange={(e) => setVariant(i, 'volume_ml', e.target.value)} aria-label={t.admin.volumeMl}
                      />
                      <span className="volume-suffix">{t.admin.volumeShort}</span>
                    </div>
                  ) : (
                    <input className={`input ${rowErr ? 'input-invalid' : ''}`} placeholder={t.admin.sizeLabel} value={v.label}
                      onChange={(e) => setVariant(i, 'label', e.target.value)} aria-label={t.admin.sizeLabel} />
                  )}
                  <div className="price-input">
                    <span className="price-prefix">$</span>
                    <input
                      className={`input ${rowErr ? 'input-invalid' : ''}`} inputMode="decimal" placeholder="48.00"
                      value={v.price} onChange={(e) => setVariant(i, 'price', e.target.value)} aria-label={t.admin.priceUsd}
                    />
                  </div>
                  <input className="input admin-variant-stock" type="number" min="0" placeholder={t.admin.stockField}
                    value={v.stock} onChange={(e) => setVariant(i, 'stock', e.target.value)} aria-label={t.admin.stockField} />
                  <label className="checkbox-row admin-variant-active">
                    <input type="checkbox" checked={!!v.active} onChange={(e) => setVariant(i, 'active', e.target.checked)} />
                    <span>{t.admin.variantActive}</span>
                  </label>
                  <button type="button" className="link-button" onClick={() => set('variants', form.variants.filter((_, idx) => idx !== i))}
                    disabled={form.variants.length === 1} aria-label={t.admin.delete}>
                    ✕
                  </button>
                </div>
                {rowErr && <p className="field-error" role="alert">{rowErr}</p>}
              </div>
            );
          })}
          <button type="button" className="link-button" onClick={() => set('variants', [...form.variants, emptyVariant('decant')])}>
            + {t.admin.addVariant}
          </button>
          <CustomerPreview variants={form.variants} t={t} />
        </div>
      )}

      {/* A collection is the made-up counterpart to the build-your-own box:
          the house decides what goes in and how many. The quantity was always
          in the data and always rendered on the storefront ("× 2"), but the
          form could only ever write 1 — so a two-of-a-kind set was impossible
          to express here. */}
      {form.is_bundle && !form.is_box && (
        <div className="field">
          <label>{t.admin.bundleItems}</label>
          <p className="field-hint">{t.admin.bundleItemsHint}</p>
          <div className="admin-bundle-picker">
            {perfumes.map((p) => {
              const item = form.bundle_items.find((b) => b.product_id === p.id);
              return (
                <div key={p.id} className={`bundle-pick ${item ? 'bundle-pick-on' : ''}`}>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={!!item} onChange={() => toggleBundleItem(p.id)} />
                    <span>{p.name}</span>
                  </label>
                  {item && (
                    <span className="bundle-qty">
                      <span aria-hidden="true">×</span>
                      <input
                        className="input" type="number" min="1" max={MAX_BUNDLE_QTY}
                        value={item.qty}
                        onChange={(e) => setBundleQty(p.id, e.target.value)}
                        aria-label={`${t.admin.bundleQty} — ${p.name}`}
                      />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <p className="field-hint">
            {bundleKinds === 0
              ? t.admin.bundleEmpty
              : t.admin.bundleSummary(bundleKinds, bundleUnits)}
          </p>
        </div>
      )}

      {/* Presentation: everything below is optional polish. Folded away by
          default so the required half of the form is the whole first screen,
          each one still saying what it holds. */}
      {!form.is_bundle && !form.is_box && (
        <Section
          title={t.admin.notesTitle}
          hint={t.admin.notesHint}
          summary={noteCount > 0 ? t.admin.notesSummary(noteCount) : t.admin.notesSummaryNone}
        >
          <div className="field-row">
            <NoteField id="nt-top-en" label={t.admin.notesTopEn} value={notesToStr(form.notes_en.top)} onChange={(v) => setNote('en', 'top', v)} />
            <NoteField id="nt-top-es" label={t.admin.notesTopEs} value={notesToStr(form.notes_es.top)} onChange={(v) => setNote('es', 'top', v)} />
          </div>
          <div className="field-row">
            <NoteField id="nt-heart-en" label={t.admin.notesHeartEn} value={notesToStr(form.notes_en.heart)} onChange={(v) => setNote('en', 'heart', v)} />
            <NoteField id="nt-heart-es" label={t.admin.notesHeartEs} value={notesToStr(form.notes_es.heart)} onChange={(v) => setNote('es', 'heart', v)} />
          </div>
          <div className="field-row">
            <NoteField id="nt-base-en" label={t.admin.notesBaseEn} value={notesToStr(form.notes_en.base)} onChange={(v) => setNote('en', 'base', v)} />
            <NoteField id="nt-base-es" label={t.admin.notesBaseEs} value={notesToStr(form.notes_es.base)} onChange={(v) => setNote('es', 'base', v)} />
          </div>
        </Section>
      )}

      <Section
        title={t.admin.imageTitle}
        hint={t.admin.imageHint}
        summary={
          <span className="field-group-summary-media">
            {hasPhoto && <span className="field-group-thumb"><ProductImage product={{ image_url: form.image_url, name: form.name, is_box: form.is_box }} /></span>}
            {hasPhoto ? t.admin.photoSet : t.admin.photoNone}
          </span>
        }
      >
        <div className="art-editor">
          <div className="image-controls">
            <label className="btn btn-ghost-dark btn-sm image-upload-btn">
              {t.admin.imageUpload}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={onImageFile('image_url')} hidden />
            </label>
            {form.image_url && (
              <button type="button" className="link-button link-danger" onClick={() => { set('image_url', ''); setImageError(null); }}>
                {t.admin.imageRemove}
              </button>
            )}
            {imageError && <p className="field-error" role="alert">{imageError}</p>}
            <Field id="pf-image" label={t.admin.imageOrUrl}>
              {/* Uploads show as data: (before save) or as the /api/products/:id/image
                  endpoint URL (after save) — both mean "uploaded photo", so keep the
                  external-URL input blank for them. */}
              {({ id }) => <input id={id} className="input" type="url"
                value={form.image_url?.startsWith('data:') || form.image_url?.startsWith('/api/') ? '' : (form.image_url || '')}
                onChange={(e) => set('image_url', e.target.value)} placeholder="https://…" />}
            </Field>
          </div>
          <div className="art-preview">
            <span className="art-preview-label">{t.admin.artPreview}</span>
            <ProductImage product={{ image_url: form.image_url, name: form.name, art: form.art, is_bundle: form.is_bundle, is_box: form.is_box, slug: form.slug || 'new' }} />
          </div>
        </div>
      </Section>

      {!form.is_box && !form.is_bundle && (
        <Section
          title={t.admin.decantImageTitle}
          hint={t.admin.decantImageHint}
          summary={
            <span className="field-group-summary-media">
              {hasDecantPhoto && <span className="field-group-thumb"><ProductImage product={{ image_url: form.decant_image_url, name: form.name }} /></span>}
              {hasDecantPhoto ? t.admin.photoSet : t.admin.photoNone}
            </span>
          }
        >
          <div className="art-editor">
            <div className="image-controls">
              <label className="btn btn-ghost-dark btn-sm image-upload-btn">
                {t.admin.imageUpload}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={onImageFile('decant_image_url')} hidden />
              </label>
              {form.decant_image_url && (
                <button type="button" className="link-button link-danger" onClick={() => set('decant_image_url', '')}>
                  {t.admin.imageRemove}
                </button>
              )}
              <Field id="pf-decant-image" label={t.admin.imageOrUrl}>
                {({ id }) => <input id={id} className="input" type="url"
                  value={form.decant_image_url?.startsWith('data:') || form.decant_image_url?.startsWith('/api/') ? '' : (form.decant_image_url || '')}
                  onChange={(e) => set('decant_image_url', e.target.value)} placeholder="https://…" />}
              </Field>
            </div>
            <div className="art-preview">
              <span className="art-preview-label">{t.admin.artPreview}</span>
              <ProductImage
                product={{ image_url: form.image_url, decant_image_url: form.decant_image_url, name: form.name, art: form.art, slug: form.slug || 'new' }}
                preferDecant
              />
            </div>
          </div>
        </Section>
      )}

      <Section
        title={t.admin.artTitle}
        hint={t.admin.artHint}
        summary={
          <span className="field-group-summary-media">
            {['glass', 'liquid', 'accent'].map((k) => (
              <span key={k} className="field-group-dot" style={{ background: form.art[k] }} />
            ))}
          </span>
        }
      >
        <div className="art-editor">
          <div className="art-swatches">
            <ColorField id="art-glass" label={t.admin.artGlass} value={form.art.glass} onChange={(v) => setArt('glass', v)} />
            <ColorField id="art-liquid" label={t.admin.artLiquid} value={form.art.liquid} onChange={(v) => setArt('liquid', v)} />
            <ColorField id="art-accent" label={t.admin.artAccent} value={form.art.accent} onChange={(v) => setArt('accent', v)} />
          </div>
          <div className="art-preview">
            <span className="art-preview-label">{t.admin.artPreview}</span>
            <BottleArt art={form.art} isBundle={form.is_bundle || form.is_box} seed={`preview-${form.slug || 'new'}`} />
          </div>
        </div>
      </Section>

      {error && <p className="form-error" role="alert">{error}</p>}
      {/* Save stays within reach of wherever the merchant has scrolled to, and
          says whether there is anything to save. */}
      <div className="admin-form-actions admin-form-actions-sticky">
        <button className="btn btn-gold" type="submit">{t.admin.save}</button>
        <button className="btn btn-ghost-dark" type="button" onClick={leave}>{t.admin.cancel}</button>
        <span className={`admin-dirty-note ${dirty ? 'admin-dirty-note-on' : ''}`}>
          {dirty ? t.admin.unsavedChanges : t.admin.allSaved}
        </span>
      </div>

      <ConfirmDialog
        open={confirmLeave}
        title={t.admin.unsavedTitle}
        body={t.admin.unsavedBody}
        confirmLabel={t.admin.unsavedDiscard}
        cancelLabel={t.admin.unsavedKeep}
        danger
        onConfirm={() => { setConfirmLeave(false); onCancel(); }}
        onCancel={() => setConfirmLeave(false)}
      />
    </form>
  );
}

// What the shop will actually show for this product, assembled the way the
// card and the product page assemble it: the cheapest decant leads, bottles
// step back to a second line, hidden formats do not count. It replaces a
// per-row "Customers will see: $22.00" that echoed the number just typed —
// once per row, five times over — and never said what the page looked like.
function CustomerPreview({ variants, t }) {
  const live = variants.filter((v) => v.active && dollarsToCents(v.price) != null);
  const hidden = variants.length - live.length;
  if (live.length === 0) {
    return (
      <div className="customer-preview">
        <span className="customer-preview-title">{t.admin.previewTitle}</span>
        <p className="muted">{t.admin.previewNothing}</p>
      </div>
    );
  }
  const decants = live.filter((v) => v.type === 'decant');
  const bottles = live.filter((v) => v.type === 'full_bottle');
  const cheapest = (list) => Math.min(...list.map((v) => dollarsToCents(v.price)));
  const labels = (list) => list.map((v) => v.label.trim() || '…').join(' · ');
  return (
    <div className="customer-preview">
      <span className="customer-preview-title">{t.admin.previewTitle}</span>
      <p className="customer-preview-price">
        {decants.length > 0
          ? t.product.decantFromPrice(money(cheapest(decants)))
          : `${t.shop.from} ${money(cheapest(bottles))}`}
      </p>
      {decants.length > 0 && bottles.length > 0 && (
        <p className="customer-preview-alt">{t.product.bottleFromPrice(money(cheapest(bottles)))}</p>
      )}
      <dl className="customer-preview-groups">
        {decants.length > 0 && (
          <div><dt>{t.product.decantsGroup}</dt><dd>{labels(decants)}</dd></div>
        )}
        {bottles.length > 0 && (
          <div><dt>{t.product.bottlesGroup}</dt><dd>{labels(bottles)}</dd></div>
        )}
      </dl>
      {hidden > 0 && <p className="customer-preview-hidden">{t.admin.hiddenVariants(hidden)}</p>}
    </div>
  );
}

function NoteField({ id, label, value, onChange }) {
  return (
    <Field id={id} label={label}>
      {({ id: fid }) => <input id={fid} className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Bergamot, Rose, Musk" />}
    </Field>
  );
}

function ColorField({ id, label, value, onChange }) {
  const hex = /^#[0-9a-fA-F]{6}$/.test(value || '') ? value : '#000000';
  return (
    <div className="field color-field">
      <label htmlFor={id}>{label}</label>
      <div className="color-input">
        <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <input id={id} className="input" value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder="#1b1611" />
      </div>
    </div>
  );
}
