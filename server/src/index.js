import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { db } from './db/index.js';
import { errorHandler, HttpError } from './lib/http.js';
import { logger } from './lib/logger.js';
import { auditRouter } from './modules/audit/audit.js';
import { accessGuard, authRouter, requireAuth } from './modules/auth/auth.js';
import { ensureDefaultRoles, requirePermission } from './modules/auth/permissions.js';
import { rolesRouter } from './modules/auth/roles.routes.js';
import { dockerRouter } from './modules/docker/docker.js';
import { emailRouter } from './modules/email/email.js';
import { notificationsRouter } from './modules/notifications/notifications.js';
import { overviewRouter } from './modules/overview/overview.js';
import { monitor } from './modules/services/monitor.js';
import { heartbeatRouter, servicesRouter } from './modules/services/services.routes.js';
import { startScheduler } from './modules/tasks/scheduler.js';
import { tasksRouter } from './modules/tasks/tasks.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';

const log = logger('server');

ensureDefaultRoles();



const app = express();
app.set('trust proxy', 'loopback, uniquelocal'); // cloudflared / docker network
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '50kb' }));
app.use(cookieParser());

// ---- Públicas ----
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRouter);
app.use('/api/heartbeat', heartbeatRouter);

// ---- Protegidas ----
const api = express.Router();
api.use(requireAuth);
api.use(accessGuard);
api.use('/overview', overviewRouter);
api.use('/services', servicesRouter);
api.use('/docker', dockerRouter);
api.use('/tasks', tasksRouter);
api.use('/notifications', notificationsRouter);
api.use('/email', emailRouter);
api.use('/audit', requirePermission('activity.view'), auditRouter);
api.use('/settings', settingsRouter);
api.use('/roles', requirePermission('roles.manage'), rolesRouter);
app.use('/api', api);

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Ruta no encontrada')));

app.use(errorHandler);

// ---- Frontend compilado ----
if (fs.existsSync(config.clientDist)) {
  app.use(express.static(config.clientDist, { index: false, maxAge: '7d', immutable: true }));
  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(config.clientDist, 'index.html'));
  });
} else if (config.isProd) {
  log.warn('No se encontró client/dist. Ejecuta `npm run build`.');
}

const server = app.listen(config.port, () => {
  log.info(`Escuchando en http://localhost:${config.port} (${config.isProd ? 'producción' : 'desarrollo'})`);
  monitor.start();
  startScheduler();
});

function shutdown(signal) {
  log.info(`${signal} recibido, cerrando…`);
  monitor.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
