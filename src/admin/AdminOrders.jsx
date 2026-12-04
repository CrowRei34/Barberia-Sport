import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../api.js';

// "Pending" is last on purpose: it is not part of the fulfilment sequence, it is
// the drawer where a checkout that never finished — including a payment Stripe
// took and nothing finalised — waits to be noticed. Unreachable before, so those
// orders were invisible until housekeeping cancelled them.
const FILTERS = ['', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'pending'];
const PAGE_SIZES = [10, 25, 50, 100];

export default function AdminOrders({ t }) {
  const [data, setData] = useState({ orders: [], total: 0, page: 1, pages: 1, pageSize: 25 });
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (filter) params.set('status', filter);
    api.get(`/api/admin/orders?${params}`).then(setData).catch(() => {});
  }, [filter, page, pageSize]);

  // Changing the filter or page size resets to page 1.
  const changeFilter = (f) => { setFilter(f); setPage(1); };
  const changePageSize = (n) => { setPageSize(n); setPage(1); };

  const { orders, total, pages } = data;

  return (
    <div>
      <div className="admin-page-head">
        <h1>{t.admin.orders}</h1>
        <div className="category-pills">
          {FILTERS.map((f) => (
            <button key={f || 'all'} className={`pill ${filter === f ? 'pill-active' : ''}`} onClick={() => changeFilter(f)}>
              {f ? t.status[f] : t.admin.allStatuses}
            </button>
          ))}
        </div>
      </div>

      {orders.length === 0 ? (
        <p className="muted">{t.admin.noOrders}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>{t.admin.order}</th>
                  <th>{t.admin.date}</th>
                  <th>{t.admin.customer}</th>
                  <th>{t.admin.total}</th>
                  <th>{t.admin.statusLabel}</th>
                  <th>{t.admin.trackingCurrent}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td><Link to={`/admin/orders/${o.id}`} className="admin-order-link">{o.order_number}</Link></td>
                    <td>{new Date(o.created_at + 'Z').toLocaleString()}</td>
                    <td>{o.customer_name} <span className="muted">({o.email})</span></td>
                    <td>{money(o.total_cents)}</td>
                    <td><span className={`status-chip status-${o.status}`}>{t.status[o.status]}</span></td>
                    <td>{o.tracking_number || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="admin-pagination">
            <div className="pagination-meta">
              <span className="muted">{t.admin.totalOrders(total)}</span>
              <label className="per-page">
                {t.admin.perPage}
                <select className="input" value={pageSize} onChange={(e) => changePageSize(Number(e.target.value))}>
                  {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <div className="pagination-controls">
              <button className="btn btn-ghost-dark btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ← {t.admin.pagePrev}
              </button>
              <span className="page-indicator">{t.admin.pageOf(page, pages)}</span>
              <button className="btn btn-ghost-dark btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                {t.admin.pageNext} →
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
