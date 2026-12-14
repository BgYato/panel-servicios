import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const isProd = env.NODE_ENV === 'production';

function fail(message) {
  console.error(`[config] ${message}`);
  process.exit(1);
}

let jwtSecret = env.JWT_SECRET;
if (!jwtSecret) {
  if (isProd) fail('Falta JWT_SECRET');
  jwtSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[config] JWT_SECRET no definido: se usa uno aleatorio (las sesiones se pierden al reiniciar)');
}


export const config = {
  isProd,
  port: Number(env.PORT) || 3001,
  publicUrl: (env.PUBLIC_URL || `http://localhost:${Number(env.PORT) || 3001}`).replace(/\/$/, ''),
  timezone: env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone,

  // Auth
  jwtSecret,
  sessionHours: Number(env.SESSION_HOURS) || 12,
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,

  // Inicio de sesión con la cuenta bgyato (auth-bgyato, OpenID Connect)
  auth: {
    issuer: (env.AUTH_ISSUER || '').replace(/\/$/, ''),
    clientId: env.AUTH_CLIENT_ID || '',
    clientSecret: env.AUTH_CLIENT_SECRET || '',
    redirectUri: env.AUTH_REDIRECT_URI || `${(env.PUBLIC_URL || `http://localhost:${Number(env.PORT) || 3001}`).replace(/\/$/, '')}/api/auth/callback`,
    /** Rol en el panel para quien auth-bgyato deja entrar pero sin rol: viewer (solo lectura) o none */
    defaultRole: env.AUTH_DEFAULT_ROLE || 'viewer', // clave de un rol del panel, o "none"
    postLogoutRedirectUri: env.AUTH_POST_LOGOUT_URI || `${(env.PUBLIC_URL || `http://localhost:${Number(env.PORT) || 3001}`).replace(/\/$/, '')}/login?logged_out=1`,
  },
  // Acceso local de emergencia si el servicio de cuentas no responde (deshabilitado si no hay hash)
  emergency: {
    user: env.EMERGENCY_USER || 'emergencia',
    passwordHash: env.EMERGENCY_PASSWORD_HASH || '',
  },

  // Persistencia
  dbFile: env.DB_FILE || path.resolve(__dirname, '../data/panel.db'),
  checkRetentionDays: Number(env.CHECK_RETENTION_DAYS) || 30,
  backupKeep: Number(env.BACKUP_KEEP) || 7,

  // Docker
  dockerHost: env.DOCKER_HOST || 'unix:///var/run/docker.sock',
  /** Si se define (ej. "panel.manage=true"), solo se muestran/gestionan contenedores con esa etiqueta */
  dockerLabelFilter: env.DOCKER_LABEL_FILTER || '',
  /** Nombre del contenedor del propio panel: no se permite detenerlo desde la UI */
  selfContainer: env.SELF_CONTAINER || 'panel-servicios',
  autoRestartCooldownMin: Number(env.AUTO_RESTART_COOLDOWN_MIN) || 10,
  /** Permite eliminar contenedores detenidos (con docker-socket-proxy exige POST=1) */
  dockerAllowRemove: env.DOCKER_ALLOW_REMOVE === 'true',
  /** Permite hacer pull+recreate de la imagen de un contenedor (requiere IMAGES=1 en docker-socket-proxy) */
  dockerAllowRebuild: env.DOCKER_ALLOW_REBUILD === 'true',

  // Correo (SMTP). En Hostinger: smtp.hostinger.com, 465 (SSL) o 587 (STARTTLS)
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT) || 465,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : (Number(env.SMTP_PORT) || 465) === 465,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || (env.SMTP_USER ? `Panel de servicios <${env.SMTP_USER}>` : ''),
    replyTo: env.SMTP_REPLY_TO || '',
  },
  mailBrand: env.MAIL_BRAND || 'Panel de servicios',

  // Estadísticas de OurDevices (tarjeta del resumen). Sin URL, la integración queda desactivada.
  ourdevices: {
    statsUrl: env.OURDEVICES_STATS_URL || '',
    token: env.OURDEVICES_STATS_TOKEN || '',
  },

  clientDist: path.resolve(__dirname, '../../client/dist'),
};
