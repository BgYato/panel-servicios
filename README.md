# Panel de servicios

Panel de control para monitorear y administrar los servicios que corren en mi
servidor personal y se publican a Internet mediante Cloudflare Tunnel.

- **Monitoreo**: chequeos HTTP, TCP y heartbeat, con historial, uptime, latencia e incidencias.
- **Docker**: ver contenedores, logs, iniciar / detener / reiniciar, y reinicio automático al caer un servicio.
- **Tareas programadas** (cron): reiniciar contenedores, llamar endpoints y enviar reportes de estado.
- **Notificaciones**: Telegram, Discord, correo (SMTP de tu dominio) o webhook genérico.
- **Correo**: redactar y enviar correos con plantilla, destinatarios predeterminados e historial.
- **Auditoría**: registro de cada acción (quién, qué, cuándo, desde qué IP).
- **Persistencia**: SQLite con migraciones, limpieza automática y respaldo diario.

## Arquitectura

```
Internet ──► Cloudflare (Access opcional) ──► Tunnel ──► cloudflared (host)
                                                             │
                                                   http://localhost:3001
                                                             ▼
┌──────────────────────── docker compose ─────────────────────────────────┐
│  panel  (Node + Express + React compilado)                              │
│   ├─ SQLite en volumen /data  (+ /data/backups)                         │
│   ├─ chequea servicios  → host.docker.internal:<puerto> / contenedores  │
│   └─ tcp://docker-proxy:2375 ──► docker-proxy ──► /var/run/docker.sock  │
│                                  (solo list/logs/start/stop/restart)    │
└─────────────────────────────────────────────────────────────────────────┘
```

**¿Por qué un socket proxy?** Montar `/var/run/docker.sock` directamente en una app
expuesta a Internet equivale a darle root al servidor. `docker-socket-proxy`
solo deja pasar las llamadas que el panel necesita; crear contenedores, `exec`,
imágenes, volúmenes, etc. quedan bloqueados aunque alguien comprometiera el panel.

```
panel-servicios/
├── client/                     React + Vite + React Router
│   └── src/
│       ├── api/                cliente HTTP
│       ├── components/         Layout, Modal, UI kit, gráfica de latencia
│       ├── context/            sesión, toasts y confirmaciones
│       ├── hooks/              useResource (carga + polling), useAction
│       └── pages/              Resumen, Servicios, Contenedores, Tareas, Notificaciones, Actividad
├── server/
│   └── src/
│       ├── db/                 conexión SQLite + migraciones versionadas
│       ├── lib/                errores HTTP, validación (zod), logger
│       └── modules/
│           ├── auth/           login, sesión JWT en cookie httpOnly, rate-limit
│           ├── services/       CRUD, checks, monitor, incidencias, heartbeat
│           ├── docker/         cliente Docker (vía proxy), acciones y logs
│           ├── tasks/          programador cron, handlers, historial de ejecuciones
│           ├── notifications/  canales y envío (Telegram/Discord/correo/webhook)
│           ├── email/          SMTP, plantilla HTML, envío manual e historial
│           ├── settings/       ajustes clave-valor editables desde la UI
│           ├── overview/       resumen y reporte de estado
│           └── audit/          bitácora de acciones
├── Dockerfile
└── docker-compose.yml
```

## 1. Desarrollo local

Requisitos: Node 22.13+ (usa el módulo `node:sqlite` incluido en Node).

```bash
npm run install:all
npm run dev
```

- Panel: http://localhost:5173 (Vite, con proxy de `/api` hacia el backend en `:3001`)
- Sin `.env`, el acceso es **admin / admin** y la BD se crea en `server/data/panel.db`.
- Si en tu equipo tienes Docker y tu usuario puede usar el socket, la sección
  *Contenedores* funcionará también en local. Si no, mostrará "Docker no disponible"
  y el resto del panel funciona igual.

Para probar el build de producción sin Docker: `npm run build && npm start` → http://localhost:3001

## 2. Despliegue en el servidor (Docker)

```bash
cp .env.example .env
npm run hash-password          # pega la línea ADMIN_PASSWORD_HASH='...' en .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # → JWT_SECRET
# edita PUBLIC_URL y TZ en .env

docker compose up -d --build
docker compose logs -f panel
```

Los datos viven en el volumen `panel-data` (`/data/panel.db` y `/data/backups/`).

### Conectar al túnel de Cloudflare
El túnel corre de forma independiente en [`cloudflare-tunnel`](../cloudflare-tunnel/README.md)
y comparte la red Docker externa `cloudflare-tunnel` con ambos servicios.
No necesitas un túnel por proyecto.

En Zero Trust → Networks → Tunnels → tu túnel → **Public Hostnames**, configura
`panel.bgyato.com` → `HTTP` → `panel-servicios:3001` y
`auth.bgyato.com` → `HTTP` → `auth-bgyato:3002`.

### Recomendado: Cloudflare Access delante del panel
Zero Trust → Access → Applications → *Self-hosted* → `panel.bgyato.com`, con
una política que solo permita tu correo. Así Cloudflare exige autenticación
**antes** de que la petición llegue al servidor (el login del panel queda como
segunda capa). Crea una regla **Bypass** para `panel.bgyato.com/api/heartbeat/*`
para que tus crons puedan seguir reportando.

## 3. Registrar servicios

Desde **Servicios → Nuevo servicio**. Tipos:

| Tipo        | Úsalo para                                      | Cómo funciona |
|-------------|-------------------------------------------------|---------------|
| `HTTP`      | webs, APIs, healthchecks                        | Petición a la URL; valida código (y opcionalmente un texto) |
| `TCP`       | MySQL, Postgres, Redis, SSH…                    | Comprueba que el puerto acepte conexiones |
| `Heartbeat` | crons, backups, scripts, procesos sin puerto    | El proceso llama a una URL del panel; si deja de hacerlo, se marca caído |

**¿Qué host uso si el panel corre en Docker?**

| El servicio corre…                                   | Usa                                   |
|------------------------------------------------------|---------------------------------------|
| en el host, o en un contenedor con puerto publicado  | `host.docker.internal:<puerto público>` |
| en otro compose, sin puerto publicado                | añade su red a `docker-compose.yml` (sección `networks`) y usa `<nombre-contenedor>:<puerto interno>` |
| en Internet                                          | su URL pública |

### Servicios del ecosistema bgyato

Todos comparten la red `cloudflare-tunnel`, así que el panel los consulta por nombre de
contenedor, sin salir a Internet ni pasar por Cloudflare Access:

| Servicio | Tipo | URL | Palabra clave |
|---|---|---|---|
| Cuentas (auth-bgyato) | HTTP | `http://auth-bgyato:3002/.well-known/openid-configuration` | `issuer` |
| OurDevices API + MySQL | HTTP | `http://ourdevices-frontend/actuator/health` | `UP` |
| OurDevices reportes | HTTP | `http://ourdevices-frontend/internal/reports-health?token=<APP_STATS_TOKEN>` | — |

- Si **Cuentas** se cae, nadie puede iniciar sesión en ninguna app (el panel queda con el acceso de
  emergencia). Ponle *Fallos antes de alertar* en 2.
- **OurDevices reportes** responde 503 cuando ningún dispositivo reporta hace más de
  `APP_STATS_MAX_SILENCE_MINUTES` (180 por defecto). Detecta, por ejemplo, un cliente roto aunque la web siga arriba.
- Con `OURDEVICES_STATS_URL` y `OURDEVICES_STATS_TOKEN` en el `.env`, el **Resumen** muestra una
  tarjeta «OurDevices» con los dispositivos en línea, los que están en segundo plano, los que tienen
  batería baja y el último reporte. El reporte de estado programado también incluye esos datos.
  Requiere el permiso `services.view`. Detalles en el README de OurDevices
  («Monitoreo desde el panel de servicios»).

Opciones útiles:
- **Fallos antes de alertar**: evita falsas alarmas por un timeout puntual.
- **Contenedor vinculado**: añade el botón *Reiniciar* al servicio.
- **Reinicio automático**: si el servicio se cae, el panel reinicia el contenedor
  (como máximo una vez cada `AUTO_RESTART_COOLDOWN_MIN` minutos) y lo notifica.

## 4. Tareas programadas

Desde **Tareas programadas → Nueva tarea**, con expresión cron (zona horaria `TZ`):

| Tipo                    | Ejemplo de uso |
|-------------------------|----------------|
| Reiniciar contenedores  | reinicio semanal de un servicio con fugas de memoria |
| Llamar a un endpoint    | disparar un job de limpieza o sincronización de tus apps |
| Reporte de estado       | resumen diario a Telegram; opción "solo si hay incidencias" |

Cada ejecución guarda estado, duración y salida (ver *Historial*). Si una tarea
falla, se notifica a los canales con "Tarea fallida" activado.

> No existe un tipo "ejecutar comando de shell" a propósito: desde una web
> expuesta a Internet sería la vía más directa para comprometer el servidor.
> Para scripts del host, usa el cron del sistema + un servicio **Heartbeat**.

Tareas internas automáticas (03:30 diario): limpieza de historial antiguo
(`CHECK_RETENTION_DAYS`) y respaldo de la BD (`BACKUP_KEEP` copias).

## 5. Notificaciones

**Telegram**: crea un bot con [@BotFather](https://t.me/BotFather), copia el token,
escríbele al bot y obtén tu chat ID (p. ej. con @userinfobot).
**Discord**: Ajustes del canal → Integraciones → Webhooks → copiar URL.
**Webhook**: recibe `POST` JSON `{ event, level, title, text, at }` y el header
`X-Panel-Secret` si configuras un secreto.

Usa el botón *Enviar prueba* para verificar cada canal.

## 5.1 Correo con tu dominio (Hostinger + DNS en Cloudflare)

La sección **Correo** permite enviar correos manuales (con vista previa), definir
destinatarios predeterminados, probar la conexión SMTP y ver el historial de envíos.
Además existe el canal de notificación **Correo** para alertas y reportes programados.

**1. Crea un buzón dedicado** (recomendado) en hPanel → Correos → Cuentas de correo,
p. ej. `panel@bgyato.com`. Así, si algún día se filtra la contraseña, no
compromete tu correo personal.

**2. Datos SMTP** (hPanel → Correos → *Conectar apps y dispositivos*):

| Variable | Valor |
|---|---|
| `SMTP_HOST` | `smtp.hostinger.com` |
| `SMTP_PORT` | `465` (SSL) — o `587` (STARTTLS) si tu proveedor de Internet bloquea el 465 |
| `SMTP_USER` | la dirección completa, `panel@bgyato.com` |
| `SMTP_PASS` | la contraseña de ese buzón |
| `SMTP_FROM` | `"Panel bgyato <panel@bgyato.com>"` (misma dirección que `SMTP_USER`) |

**3. DNS en Cloudflare** (imprescindible para que tus correos no caigan en spam).
Como movilizaste los DNS a Cloudflare, los registros de correo de Hostinger deben
existir allí. Cópialos **exactamente** desde hPanel → Correos → *Registros DNS* (o
*Configuración de DNS*) y crea en Cloudflare → DNS:

| Tipo | Nombre | Valor (referencia; usa el de hPanel) | Proxy |
|---|---|---|---|
| MX | `@` | `mx1.hostinger.com` (prioridad 5) | — |
| MX | `@` | `mx2.hostinger.com` (prioridad 10) | — |
| TXT | `@` | `v=spf1 include:_spf.mail.hostinger.com ~all` | — |
| CNAME | `hostingermail-a._domainkey` (y `-b`, `-c`) | los que indique hPanel (DKIM) | **DNS only (nube gris)** |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:tu-correo@bgyato.com` | — |

- Solo puede haber **un** registro SPF (`v=spf1 …`). Si ya tienes otro, combínalos en uno.
- Los CNAME de DKIM deben estar en **DNS only**; con la nube naranja, DKIM falla.
- Comprueba el resultado enviándote un correo a Gmail → *Mostrar original*:
  SPF, DKIM y DMARC deben decir **PASS**. También sirve https://www.mail-tester.com.

**4. En el panel**: Correo → *Probar conexión* → configura los destinatarios
predeterminados → en Notificaciones crea un canal **Correo** (déjalo vacío para usar
los predeterminados) → en Tareas crea un *Reporte de estado* que use ese canal.

> Hostinger limita la cantidad de correos diarios según tu plan. Para alertas y
> reportes de un panel personal es más que suficiente; no lo uses para envíos masivos.

## 5.2 Inicio de sesión con la cuenta bgyato

El panel **no tiene usuarios propios**: inicia sesión con la *cuenta bgyato*
(proyecto hermano [`auth-bgyato`](../auth-bgyato/README.md), proveedor OpenID Connect).
Usuarios, contraseñas, verificación por correo y registro se gestionan allí.

### Roles y permisos

- **Qué se puede controlar** (≈30 permisos: ver/crear/editar/eliminar servicios, iniciar/detener/reiniciar/eliminar
  contenedores, tareas, canales, correo, ajustes, roles…) lo define el código: `server/src/modules/auth/permissions.js`.
- **Qué permisos tiene cada rol** vive en la tabla `roles` y se edita en *Configuración → Roles y permisos*
  (crear, duplicar, editar, eliminar). Los cambios aplican al instante, sin volver a iniciar sesión.
- **Roles base**: Administrador (bloqueado con todos los permisos, también los futuros), Operador y Lector
  (editables, no eliminables). Puedes crear roles propios, p. ej. "Soporte".
- **A quién se asigna cada rol** se decide en la Cuenta bgyato. El panel publica sus roles en
  `GET /api/auth/roles-manifest` y auth-bgyato los sincroniza (al iniciar sesión si pasaron >10 min,
  al abrir Aplicaciones, cada día o con *Sincronizar ahora*).

| Rol que envía auth-bgyato | Rol en el panel |
|---|---|
| `superadmin` | Administrador |
| clave de un rol del panel | ese rol |
| sin rol | `AUTH_DEFAULT_ROLE` (por defecto `viewer`) |
| rol que el panel no tiene | sin acceso, con un mensaje que lo explica |

Cada endpoint exige su permiso y la interfaz oculta botones, menús y secciones del Resumen que el rol no puede usar.

**Eliminar contenedores** está desactivado por defecto (`DOCKER_ALLOW_REMOVE=true` para activarlo). Con el
`docker-socket-proxy` del compose además hay que poner `POST: 1`, lo que también permitiría crear contenedores:
actívalo solo si lo necesitas. Solo se pueden eliminar contenedores detenidos y nunca el propio panel.

Variables en `.env`:

```env
AUTH_ISSUER=https://auth.bgyato.com          # dev: http://localhost:5174
AUTH_CLIENT_ID=panel-de-control-xxxxxx
AUTH_CLIENT_SECRET=…
AUTH_REDIRECT_URI=https://panel.bgyato.com/api/auth/callback
AUTH_POST_LOGOUT_URI=https://panel.bgyato.com/login?logged_out=1
```

El panel se registra como aplicación en auth-bgyato con esas URLs
(`npm run create-app` en auth-bgyato, o desde *Aplicaciones* en su interfaz).

**Cierre de sesión al instante**: el panel recibe los avisos de la Cuenta bgyato en
`POST /api/auth/backchannel-logout` (regístralo en la app *Panel de control* de auth-bgyato). Si desactivas a
alguien, le cambias el rol o la contraseña, su sesión en el panel se cierra sin esperar a que venza.
Con Cloudflare Access delante del panel, deja en *Bypass* `/api/auth/backchannel-logout` y `/api/auth/roles-manifest`
(los llama el servidor de auth-bgyato, no un navegador).

**Acceso de emergencia**: si auth-bgyato no responde, no podrías entrar a revisar qué pasa.
Define `EMERGENCY_USER` y `EMERGENCY_PASSWORD_HASH` (`npm run hash-password`) para habilitar
un acceso local que aparece plegado en el login. Cada uso queda en *Actividad*.
Consejo: crea en el panel un servicio HTTP que monitoree `https://auth.bgyato.com/api/health`
para enterarte por Telegram/correo si el servicio de cuentas se cae.

> La sesión del panel dura `SESSION_HOURS`. Al cerrar sesión en el panel también se cierra
> la cuenta bgyato (cierre de sesión centralizado).

## 6. Seguridad

- Inicio de sesión delegado en auth-bgyato (OIDC con PKCE); roles del panel a partir del claim `roles`.
- Acceso de emergencia local opcional (bcrypt, límite de intentos, auditado).
- Sesión JWT en cookie `httpOnly`, `Secure` (producción) y `SameSite=Strict`.
- Login limitado a 5 intentos fallidos cada 15 min por IP (usa `CF-Connecting-IP`).
- Toda la API valida entradas con zod y responde errores por campo.
- Secretos de canales enmascarados en las respuestas de la API.
- Acceso a Docker restringido por el socket proxy; opcionalmente limita los
  contenedores visibles con `DOCKER_LABEL_FILTER=panel.manage=true`.
- El puerto del panel solo se publica en `127.0.0.1`.

## 7. Respaldos y restauración

```bash
# Copiar los respaldos al host
docker cp panel-servicios:/data/backups ./backups

# Restaurar: detener, reemplazar la BD y levantar
docker compose stop panel
docker run --rm -v panel-servicios_panel-data:/data -v "$PWD/backups":/b alpine \
  cp /b/panel-AAAA-MM-DD.db /data/panel.db
docker compose start panel
```

## API (resumen)

Todas bajo `/api`, protegidas por sesión salvo las marcadas.

| Recurso | Endpoints |
|---|---|
| Auth (pública) | `GET /auth/info`, `GET /auth/login` (redirige a auth-bgyato), `GET /auth/callback`, `POST /auth/emergency`, `POST /auth/logout`, `GET /auth/me` |
| Configuración (admin) | `GET /settings`, `PUT /settings/general`, `PUT /settings/email/recipients`, `PUT/DELETE /settings/email/template` |
| Heartbeat (pública, token) | `GET\|POST /heartbeat/:slug?token=…` |
| Resumen | `GET /overview` |
| Servicios | `GET/POST /services`, `GET/PUT/DELETE /services/:id`, `POST /services/:id/check`, `POST /services/:id/restart`, `POST /services/:id/regenerate-token`, `GET /services/incidents` |
| Docker | `GET /docker`, `POST /docker/containers/:name/(start\|stop\|restart)`, `GET /docker/containers/:name/logs?tail=` |
| Tareas | `GET/POST /tasks`, `PUT/DELETE /tasks/:id`, `POST /tasks/:id/run`, `GET /tasks/:id/runs` |
| Notificaciones | `GET/POST /notifications`, `PUT/DELETE /notifications/:id`, `POST /notifications/:id/test` |
| Correo | `GET /email`, `POST /email/verify`, `PUT /email/settings`, `POST /email/preview`, `POST /email/send`, `GET /email/log` |
| Auditoría | `GET /audit?limit=` |

## Ideas futuras
- Métricas de CPU/RAM por contenedor (`docker stats`).
- Página de estado pública (solo lectura) para compartir.
