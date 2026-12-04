import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function AdminAppointments() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const reload = () => api.get('/api/admin/appointments').then(setRows).catch(() => setError('No se pudieron cargar las citas.'));
  useEffect(() => { reload(); }, []);
  const update = async (id, status) => {
    try { await api.patch(`/api/admin/appointments/${id}`, { status }); reload(); }
    catch { setError('No se pudo actualizar la cita.'); }
  };
  return <section className="page"><h1 className="page-title">Solicitudes de cita</h1><p className="muted">Las horas solicitadas están pendientes hasta que las confirmes con el cliente.</p>{error && <p role="alert">{error}</p>}{rows.length === 0 ? <p>No hay solicitudes todavía.</p> : <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th>Fecha solicitada</th><th>Cliente</th><th>Teléfono</th><th>Servicio</th><th>Nota</th><th>Estado</th><th>Acción</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}>{[row.requested_at, row.name, row.phone, row.service, row.note, row.status].map((value, i) => <td key={i} style={{ padding: 12, borderBottom: '1px solid #ddd' }}>{value}</td>)}<td><select aria-label={`Estado de ${row.name}`} value={row.status} onChange={e => update(row.id, e.target.value)}><option value="pending">Pendiente</option><option value="confirmed">Confirmada</option><option value="cancelled">Cancelada</option></select></td></tr>)}</tbody></table></div>}</section>;
}
