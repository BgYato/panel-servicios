import crypto from 'node:crypto';
import { Router } from 'express';
import { permissionsFor, requirePermission } from '../auth/permissions.js';

const view = requirePermission('services.view');
import { appSettings } from '../settings/settings.js';
import { HttpError, notFound, parseId, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.js';
import { restartContainer } from '../docker/docker.js';
import { monitor } from './monitor.js';
import { serviceSchema, servicesRepo } from './services.repo.js';

const DAY = 86_400_000;
const CHECK_FIELDS = ['type', 'url', 'method', 'expectedStatus', 'keyword', 'host', 'port'];

const heartbeatUrl = (svc) => `${appSettings.publicUrl()}/api/heartbeat/${svc.slug}?token=${svc.heartbeatToken}`;

/** Representación para el listado: sin token, con historial corto y uptime 24 h */
function summarize(svc, stats) {
  const { heartbeatToken: _t, ...rest } = svc;
  return { ...rest, uptime24h: stats.get(svc.id)?.uptime ?? null, history: servicesRepo.recentChecks(svc.id) };
}

function getOr404(id) {
  const svc = servicesRepo.get(id);
  if (!svc) throw notFound('Servicio');
  return svc;
}

// ---------------- Rutas protegidas ----------------
export const servicesRouter = Router();

servicesRouter.get('/', view, (_req, res) => {
  const stats = servicesRepo.stats(Date.now() - DAY);
  res.json(servicesRepo.list().map((s) => summarize(s, stats)));
});

servicesRouter.get('/incidents', view, (req, res) => {
  res.json(servicesRepo.incidents({ limit: Math.min(Number(req.query.limit) || 50, 200) }));
});

servicesRouter.get('/:id', view, (req, res) => {
  const { heartbeatToken: _secret, ...svc } = getOr404(parseId(req.params.id));
  const now = Date.now();
  const pick = (since) => servicesRepo.stats(since, svc.id).get(svc.id) ?? null;
  res.json({
    ...svc,
    heartbeatUrl: svc.type === 'heartbeat' && permissionsFor(req.role).includes('services.heartbeat') ? heartbeatUrl({ ...svc, heartbeatToken: _secret }) : null,
    stats: { day: pick(now - DAY), week: pick(now - 7 * DAY), month: pick(now - 30 * DAY) },
    checks: servicesRepo.checksSince(svc.id, now - DAY),
    incidents: servicesRepo.incidents({ serviceId: svc.id, limit: 20 }),
  });
});

servicesRouter.post('/', requirePermission('services.create'), (req, res) => {
  const data = validate(serviceSchema, req.body);
  const id = servicesRepo.create(data);
  audit(req, 'service.create', data.name);
  res.status(201).json(servicesRepo.get(id));
});

servicesRouter.put('/:id', requirePermission('services.edit'), (req, res) => {
  const id = parseId(req.params.id);
  const before = getOr404(id);
  const data = validate(serviceSchema, req.body);
  servicesRepo.update(id, data);
  if (CHECK_FIELDS.some((f) => (before[f] ?? null) !== (data[f] ?? null))) servicesRepo.resetStatus(id);
  monitor.reset(id);
  audit(req, 'service.update', data.name);
  res.json(servicesRepo.get(id));
});

servicesRouter.delete('/:id', requirePermission('services.delete'), (req, res) => {
  const id = parseId(req.params.id);
  const svc = getOr404(id);
  servicesRepo.remove(id);
  monitor.reset(id);
  audit(req, 'service.delete', svc.name);
  res.status(204).end();
});

servicesRouter.post('/:id/check', requirePermission('services.check'), async (req, res) => {
  const svc = getOr404(parseId(req.params.id));
  await monitor.check(svc);
  res.json(servicesRepo.get(svc.id));
});

servicesRouter.post('/:id/restart', requirePermission('containers.restart'), async (req, res) => {
  const svc = getOr404(parseId(req.params.id));
  if (!svc.containerName) throw new HttpError(400, 'Este servicio no tiene un contenedor vinculado');
  await restartContainer(svc.containerName);
  audit(req, 'container.restart', svc.containerName, `Desde el servicio "${svc.name}"`);
  res.json({ ok: true });
});

servicesRouter.post('/:id/regenerate-token', requirePermission('services.heartbeat'), (req, res) => {
  const svc = getOr404(parseId(req.params.id));
  if (svc.type !== 'heartbeat') throw new HttpError(400, 'Solo aplica a servicios heartbeat');
  servicesRepo.regenerateToken(svc.id);
  audit(req, 'service.token_regenerated', svc.name);
  res.json({ heartbeatUrl: heartbeatUrl(servicesRepo.get(svc.id)) });
});

// ---------------- Heartbeat público ----------------
export const heartbeatRouter = Router();

heartbeatRouter.all('/:slug', async (req, res) => {
  const token = String(req.query.token || req.headers['x-heartbeat-token'] || '');
  const svc = servicesRepo.getBySlug(req.params.slug);
  const valid = svc && svc.type === 'heartbeat' && svc.enabled && token
    && crypto.timingSafeEqual(
      crypto.createHash('sha256').update(token).digest(),
      crypto.createHash('sha256').update(svc.heartbeatToken).digest(),
    );
  if (!valid) return res.status(404).json({ error: 'Servicio o token inválido' });
  servicesRepo.recordBeat(svc.id);
  await monitor.check(servicesRepo.get(svc.id));
  res.json({ ok: true });
});
