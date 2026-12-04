import { Router } from 'express';
import { db } from '../db.js';
import { requireAdmin } from '../auth.js';

export const appointments = Router();
export const SERVICES = ['Corte clásico', 'Fade / degradado', 'Barba', 'Corte + barba', 'Diseño de líneas'];

db.exec(`CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  service TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
); CREATE INDEX IF NOT EXISTS idx_appointments_requested ON appointments(requested_at);`);

const clean = (value, max) => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);

appointments.post('/api/appointments', (req, res) => {
  const name = clean(req.body.name, 100);
  const phone = clean(req.body.phone, 30);
  const service = clean(req.body.service, 60);
  const requestedAt = clean(req.body.requested_at, 30);
  const note = clean(req.body.note, 300);
  const date = new Date(requestedAt);
  const nowCaracas = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(' ', 'T');
  if (!name || !/^[+\d ()-]{7,30}$/.test(phone) || !SERVICES.includes(service) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(requestedAt) || Number.isNaN(date.valueOf()) || requestedAt <= nowCaracas) {
    return res.status(400).json({ error: 'invalid_appointment' });
  }
  const result = db.prepare('INSERT INTO appointments (name,phone,service,requested_at,note) VALUES (?,?,?,?,?)').run(name, phone, service, requestedAt, note);
  res.status(201).json({ id: Number(result.lastInsertRowid), status: 'pending' });
});

appointments.get('/api/admin/appointments', requireAdmin, (req, res) => {
  res.json(db.prepare('SELECT * FROM appointments ORDER BY requested_at DESC LIMIT 500').all());
});

appointments.patch('/api/admin/appointments/:id', requireAdmin, (req, res) => {
  if (!['confirmed', 'cancelled', 'pending'].includes(req.body.status)) return res.status(400).json({ error: 'invalid_status' });
  const result = db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(req.body.status, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});
