import { useState } from 'react';

export default function PagoMovil() {
  const [notice, setNotice] = useState('');
  const id = import.meta.env.VITE_PAGO_MOVIL_ID?.trim();
  const phone = import.meta.env.VITE_PAGO_MOVIL_TELEFONO?.trim();
  const ready = Boolean(id && phone);
  const demo = import.meta.env.DEV && !ready;
  const fields = [['Banco', '0102 · Banco de Venezuela']];
  if (ready) fields.push(['Cédula o RIF', id], ['Teléfono afiliado', phone]);

  if (demo) fields.push(['Cédula de prueba', 'V-00000000'], ['Teléfono de prueba', '0400-0000000']);

  async function copy() {
    try {
      const values = fields.map(([, value]) => value);
      if (demo) values.unshift('DEMO · Datos ficticios');
      await navigator.clipboard.writeText(values.join('\n'));
      setNotice('Datos copiados.');
    } catch {
      setNotice('Selecciona los datos de arriba para copiarlos.');
    }
  }

  return <section className="transfer-info" aria-label="Datos para Pago Móvil">
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {ready || demo
      ? <><p>{demo ? 'Demo · Datos ficticios para probar la copia.' : 'Transfiere el monto en bolívares acordado para tu cita.'}</p><button type="button" onClick={copy}>Copiar datos</button><span role="status">{notice}</span></>
      : <a href="https://wa.me/584128365668?text=Hola%2C%20quisiera%20los%20datos%20de%20Pago%20M%C3%B3vil%20y%20el%20monto%20en%20bol%C3%ADvares%20para%20mi%20cita.">Pedir datos y monto por WhatsApp</a>}
  </section>;
}
