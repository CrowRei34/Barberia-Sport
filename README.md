# Barbería Chicago Sport

Sitio web responsive para mostrar cortes, horarios, formas de pago y recibir solicitudes de cita.

## Ejecutar en desarrollo

```bash
npm install
cp .env.example .env
npm run dev
```

La web abre en `http://localhost:5173` y la API en `http://localhost:8787`. El panel de citas está en `/admin/citas` usando el acceso de administrador configurado en `.env`. Las solicitudes se guardan con estado `pending` para confirmarse por teléfono o WhatsApp.

## Producción

```bash
npm run build
NODE_ENV=production npm start
```

Configurar `SESSION_SECRET` (mínimo 32 caracteres), `ADMIN_EMAIL`, `ADMIN_PASSWORD` (mínimo 12 caracteres), `PUBLIC_BASE_URL` y `DB_PATH` apuntando a almacenamiento persistente fuera del directorio de despliegue. Hacer copias de seguridad periódicas de SQLite compatibles con WAL.
