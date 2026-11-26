# Despliegue de Nexiora Signal

Nexiora usa este reparto de servicios:

- **Supabase**: PostgreSQL y un bucket privado para fotografías de reportes y evidencias.
- **Render**: API NestJS. El blueprint está en `render.yaml` y aplica las migraciones antes de publicar una versión.
- **Vercel**: aplicación React/Vite. La configuración está en `vercel.json`.

## 1. Supabase

1. Crea o abre el proyecto de Supabase.
2. En **Connect**, copia la cadena **Transaction pooler** para `DATABASE_URL`. Render requiere esta conexión compatible con IPv4. Debe conservar `?pgbouncer=true`.
3. En **Settings → API**, copia el **Project URL** y la clave **service_role**. La clave `service_role` solo se usa en Render; nunca se configura en Vercel ni en el cliente web.

No hace falta crear tablas ni el bucket manualmente: al primer despliegue, Render ejecuta las migraciones de Prisma y la API crea el bucket privado `report-images` si no existe.

## 2. Render

1. En Render, crea un servicio desde el repositorio `SebasDeev/nexiora-signal` como **Blueprint**. Render detectará `render.yaml`.
2. Configura los valores secretos del servicio:

   - `DATABASE_URL`: cadena Transaction pooler de Supabase.
   - `JWT_SECRET`: cadena aleatoria de al menos 32 caracteres.
   - `SUPABASE_URL`: Project URL de Supabase.
   - `SUPABASE_SERVICE_ROLE_KEY`: clave `service_role` de Supabase.
   - `ADMIN_INITIAL_PASSWORD`: contraseña única del administrador inicial.

3. Publica el servicio y comprueba `https://TU-SERVICIO.onrender.com/health`. Debe responder con `status: "ok"`. Hasta configurar `CORS_ORIGIN`, la API bloquea las llamadas de otros dominios de forma segura.

Tras el primer inicio correcto, elimina `ADMIN_INITIAL_PASSWORD` del servicio. La cuenta administradora ya existe y la clave no debe permanecer guardada innecesariamente.

## 3. Vercel

1. Importa el mismo repositorio en Vercel. Mantén la raíz del proyecto en el repositorio; `vercel.json` construye automáticamente `apps/web`.
2. En **Settings → Environment Variables**, añade para Production, Preview y Development:

   ```
   VITE_API_URL=https://TU-SERVICIO.onrender.com
   ```

3. Publica el proyecto. Copia su dominio de producción y úsalo como `CORS_ORIGIN` en Render. Si usas un dominio propio, añádelo separado por coma.
4. Vuelve a desplegar Render después de guardar el origen permitido y prueba el inicio de sesión, la creación de un reporte con foto y una evidencia técnica.

## Operación

- Las fotografías quedan en un bucket privado. La API genera enlaces con vigencia de una hora en cada respuesta, por lo que no se exponen como archivos públicos permanentes.
- Cada despliegue de Render ejecuta `prisma migrate deploy`. No se requieren comandos SQL manuales.
- Para migrar desde una instancia local antes del primer despliegue, apunta temporalmente `DATABASE_URL` al Transaction pooler y ejecuta `pnpm run db:migrate:deploy`.
- No copies valores de `.env` al repositorio. Los ejemplos contienen solo marcadores seguros.
