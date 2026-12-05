import PagoMovil from './components/PagoMovil.jsx';
import { useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { useStore } from './store.jsx';
import { api } from './api.js';
import AdminApp from './admin/AdminApp.jsx';

const services = [
  ['01', 'Corte clásico', 'Tijera arriba y laterales cortos.'],
  ['02', 'Fade / degradado', 'Degradado bajo, medio o alto.'],
  ['03', 'Barba', 'Perfilado y arreglo de barba.'],
  ['04', 'Corte + barba', 'Corte de cabello y perfilado de barba.'],
  ['05', 'Diseño de líneas', 'Líneas marcadas con máquina.'],
];

function Booking({ selected, onSelect }) {
  const [form, setForm] = useState({ name: '', phone: '', service: services[0][1], requested_at: '', note: '' });
  const [status, setStatus] = useState('idle');
  const submit = async (event) => {
    event.preventDefault(); setStatus('loading');
    try {
      await api.post('/api/appointments', { ...form, service: selected || form.service });
      setStatus('success'); setForm({ name: '', phone: '', service: services[0][1], requested_at: '', note: '' }); onSelect('');
    } catch { setStatus('error'); }
  };
  return <section id="reservar" className="booking-section" data-section="reservar">
    <div className="booking-heading"><h2>Tu cita</h2><p>Déjanos tu número y la hora que te conviene. Te llamamos o escribimos para confirmar el turno y el precio.</p></div>
    <form className="booking-form" onSubmit={submit}>
      <label>Nombre<input required maxLength="100" autoComplete="name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></label>
      <label>Teléfono / WhatsApp<input required type="tel" minLength="7" maxLength="30" autoComplete="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}/></label>
      <label>Servicio<select value={selected || form.service} onChange={e => { onSelect(''); setForm({ ...form, service: e.target.value }); }}>{services.map(s => <option key={s[0]}>{s[1]}</option>)}</select></label>
      <label>Fecha y hora deseada<input required type="datetime-local" value={form.requested_at} onChange={e => setForm({ ...form, requested_at: e.target.value })}/></label>
      <label className="wide">Nota opcional<textarea maxLength="300" rows="2" value={form.note} onChange={e => setForm({ ...form, note: e.target.value })}/></label>
      <button className="booking-submit" disabled={status === 'loading'}>{status === 'loading' ? 'ENVIANDO…' : 'Enviar solicitud'}</button>
      <p className="form-note" role="status">{status === 'success' ? 'Solicitud recibida. Tu cita queda pendiente de confirmación.' : status === 'error' ? 'No pudimos guardar la solicitud. Revisa los datos e inténtalo de nuevo.' : ''}</p>
    </form>
  </section>;
}

function BarberSite() {
  const [selected, setSelected] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [paymentInfo, setPaymentInfo] = useState(null);
  const choose = (service) => { setSelected(service); document.getElementById('reservar')?.scrollIntoView({ behavior: 'smooth' }); };
  return <div className="barber-site">
    
    <header className="barber-header"><a className="brand" href="#inicio" aria-label="Chicago Sport, inicio"><img src="/assets/chicago-transparente.png" alt="Barbería Chicago Sport"/></a><button className="menu-toggle" aria-expanded={menuOpen} aria-label="Abrir menú" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? 'CERRAR ×' : 'MENÚ ☰'}</button><nav className={menuOpen ? 'open' : ''} aria-label="Principal"><a href="#servicios" onClick={() => setMenuOpen(false)}>SERVICIOS</a><a href="#nosotros" onClick={() => setMenuOpen(false)}>CONTACTO</a></nav></header>
    <main><section className="barber-hero" id="inicio" data-section="inicio"><div className="hero-media" aria-hidden="true"><img className="hero-media-desktop" src="/assets/portada-chicago-final-v2.webp" alt="" /><img className="hero-media-mobile" src="/assets/retrato-chicago-final-v2.webp" alt="" /></div><div className="hero-main">
        <h1><span>BARBERÍA</span><br />CHICAGO</h1>
        <dl className="hero-details">
          <div><dt>Corte de cabello</dt><dd>$5</dd></div>
          <div><dt>Horario</dt><dd>8 AM — 8 PM</dd></div>
        </dl>
        <div className="hero-actions">
        <div className="hero-bottom"><a href="#reservar">Pedir cita</a></div>
        <div className="payment-options" role="group" aria-label="Formas de pago">
          {['Pago Móvil', 'Cashea'].map(method => (
            <button key={method} className={method === 'Cashea' ? 'pay-cashea' : 'pay-movil'} type="button" aria-label={method === "Cashea" ? "Cashea, en preparación" : "Pago Móvil, Banco de Venezuela"} aria-expanded={paymentInfo === method}
              aria-controls={method === 'Cashea' ? 'cashea-info' : 'bdv-info'}
              onClick={() => setPaymentInfo(paymentInfo === method ? null : method)}>
              {method === 'Cashea'
                ? <><img src="/assets/cashea.png" alt="" /><span className="cashea-wip">WIP</span></>
                : <><span>Pago Móvil</span><img src="/assets/bdv-simbolo.png" alt="" /></>}
            </button>
          ))}
        </div>
        </div>
        {['Pago Móvil', 'Cashea'].map(method => {
          const open = paymentInfo === method;
          return (
            <div key={method} id={method === 'Cashea' ? 'cashea-info' : 'bdv-info'}
              className="payment-panel" data-open={open} aria-hidden={!open}
              inert={open ? undefined : ''}>
              <div className="payment-clip"><div className="payment-content">
                {method === 'Pago Móvil' ? <PagoMovil /> : <p>El pago en cuotas con Cashea está en preparación.</p>}
              </div></div>
            </div>
          );
        })}
      </div></section>
      <section id="servicios" className="services-section" data-section="servicios"><div className="section-intro"><h2>CORTES<br/><em>Y BARBA</em></h2></div><div className="service-list">{services.map(s => <button key={s[0]} className="service-row" onClick={() => choose(s[1])}><span className="service-copy"><strong>{s[1]}</strong><small>{s[2]}</small></span><span className="service-action">Elegir</span></button>)}</div><figure className="cuts-photo"><div className="cuts-poster-frame"><img src="/assets/cartel-chicago-tijeras.png" alt="Cartel original de Chicago Sport: corte de cabello, agenda abierta y horario de 8 a. m. a 8 p. m." loading="lazy"/></div></figure></section>
      <section id="nosotros" className="statement" data-section="nosotros">
        <h2>Contacto</h2>
        <div><p>Horario</p><strong>8 AM — 8 PM</strong></div>
        <div><p>Teléfono</p><a href="tel:+584128365668">0412 836 5668</a></div>
      </section><Booking selected={selected} onSelect={setSelected}/></main>
    <footer className="barber-footer"><img src="/assets/chicago-transparente.png" alt="Barbería Chicago Sport"/><a href="#inicio">VOLVER ARRIBA ↑</a></footer>
  </div>;
}

export default function App() { const { t } = useStore(); const location = useLocation(); return location.pathname.startsWith('/admin') ? <Routes><Route path="/admin/*" element={<AdminApp t={t}/>}/></Routes> : <BarberSite/>; }
