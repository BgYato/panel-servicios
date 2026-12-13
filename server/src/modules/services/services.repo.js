import crypto from 'node:crypto';
import { z } from 'zod';
import { db, camelize } from '../../db/index.js';
import { HttpError } from '../../lib/http.js';
import { bool, name, optionalString } from '../../lib/validation.js';

const BOOL_FIELDS = ['autoRestart', 'enabled'];

/** Campos editables: clave camelCase → columna */
const FIELDS = {
  slug: 'slug',
  name: 'name',
  type: 'type',
  groupName: 'group_name',
  description: 'description',
  link: 'link',
  url: 'url',
  method: 'method',
  expectedStatus: 'expected_status',
  keyword: 'keyword',
  host: 'host',
  port: 'port',
  timeoutMs: 'timeout_ms',
  intervalSeconds: 'interval_seconds',
  maxSilenceSeconds: 'max_silence_seconds',
  failureThreshold: 'failure_threshold',
  containerName: 'container_name',
  autoRestart: 'auto_restart',
  enabled: 'enabled',
};

const int = (min, max, def) => z.coerce.number({ error: 'Debe ser un número' }).int().min(min).max(max).default(def);

export const serviceSchema = z
  .object({
    name,
    slug: z.string().trim().min(1, 'Requerido').max(60).regex(/^[a-z0-9][a-z0-9-]*$/, 'Solo minúsculas, números y guiones'),
    type: z.enum(['http', 'tcp', 'heartbeat']),
    groupName: z.string().trim().max(40).default('General').transform((v) => v || 'General'),
    description: z.string().trim().max(300).default(''),
    link: optionalString(z.string().url('URL inválida')),
    url: optionalString(z.string().url('URL inválida')),
    method: z.enum(['GET', 'HEAD', 'POST']).default('GET'),
    expectedStatus: optionalString(z.string().regex(/^\d{3}(\s*,\s*\d{3})*$/, 'Ej: 200 o 200,301')),
    keyword: optionalString(z.string().max(200)),
    host: optionalString(z.string().max(255)),
    port: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(1).max(65535).nullable()),
    timeoutMs: int(500, 60_000, 5000),
    intervalSeconds: int(10, 86_400, 60),
    maxSilenceSeconds: int(30, 30 * 86_400, 300),
    failureThreshold: int(1, 10, 2),
    containerName: optionalString(z.string().max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'Nombre de contenedor inválido')),
    autoRestart: bool(false),
    enabled: bool(true),
  })
  .superRefine((v, ctx) => {
    const req = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (v.type === 'http' && !v.url) req('url', 'Requerido para servicios HTTP');
    if (v.type === 'tcp' && !v.host) req('host', 'Requerido para servicios TCP');
    if (v.type === 'tcp' && !v.port) req('port', 'Requerido para servicios TCP');
    if (v.autoRestart && !v.containerName) req('containerName', 'Indica el contenedor para el reinicio automático');
  });

export const toService = (row) => camelize(row, BOOL_FIELDS);

function persist(data) {
  return Object.entries(FIELDS).map(([key]) => {
    const v = data[key];
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v ?? null;
  });
}

function wrapUnique(fn) {
  try {
    return fn();
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) throw new HttpError(409, 'Ya existe un servicio con ese identificador', { slug: 'Ya está en uso' });
    throw err;
  }
}

export const servicesRepo = {
  list: () => db.prepare('SELECT * FROM services ORDER BY group_name, name').all().map(toService),
  listEnabled: () => db.prepare('SELECT * FROM services WHERE enabled = 1').all().map(toService),
  get: (id) => toService(db.prepare('SELECT * FROM services WHERE id = ?').get(id)),
  getBySlug: (slug) => toService(db.prepare('SELECT * FROM services WHERE slug = ?').get(slug)),

  create(data) {
    const now = Date.now();
    const cols = [...Object.values(FIELDS), 'heartbeat_token', 'created_at', 'updated_at'];
    const token = crypto.randomBytes(24).toString('hex');
    return wrapUnique(() => {
      const r = db
        .prepare(`INSERT INTO services (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...persist(data), token, now, now);
      return Number(r.lastInsertRowid);
    });
  },

  update(id, data) {
    const sets = Object.values(FIELDS).map((c) => `${c} = ?`).join(', ');
    wrapUnique(() => db.prepare(`UPDATE services SET ${sets}, updated_at = ? WHERE id = ?`).run(...persist(data), Date.now(), id));
  },

  /** Si cambió el tipo de chequeo o el destino, el estado anterior ya no aplica. */
  resetStatus(id) {
    db.prepare(`UPDATE services SET status = 'pending', status_changed_at = NULL, last_message = 'Configuración actualizada' WHERE id = ?`).run(id);
  },

  regenerateToken(id) {
    db.prepare('UPDATE services SET heartbeat_token = ?, updated_at = ? WHERE id = ?').run(crypto.randomBytes(24).toString('hex'), Date.now(), id);
  },

  remove: (id) => db.prepare('DELETE FROM services WHERE id = ?').run(id),

  recordBeat: (id) => db.prepare('UPDATE services SET last_beat_at = ? WHERE id = ?').run(Date.now(), id),

  saveCheck(id, { status, latency, message }, effectiveStatus, changed) {
    const now = Date.now();
    db.prepare('INSERT INTO checks (service_id, checked_at, status, latency_ms, message) VALUES (?, ?, ?, ?, ?)').run(id, now, status, latency, message);
    db.prepare(`UPDATE services SET status = ?, last_checked_at = ?, last_latency_ms = ?, last_message = ?,
      status_changed_at = CASE WHEN ? THEN ? ELSE status_changed_at END WHERE id = ?`)
      .run(effectiveStatus, now, latency, message, changed ? 1 : 0, now, id);
  },

  // ---- Lecturas de historial / métricas ----
  recentChecks: (id, limit = 45) =>
    db.prepare('SELECT checked_at AS t, status, latency_ms AS latency FROM checks WHERE service_id = ? ORDER BY checked_at DESC LIMIT ?')
      .all(id, limit).reverse(),

  checksSince: (id, since) =>
    db.prepare('SELECT checked_at AS t, status, latency_ms AS latency FROM checks WHERE service_id = ? AND checked_at >= ? ORDER BY checked_at')
      .all(id, since),

  /** Mapa serviceId → { uptime (%), avgLatency } desde `since`. */
  stats(since, id = null) {
    const rows = db.prepare(`
      SELECT service_id AS id,
             ROUND(100.0 * SUM(status = 'up') / COUNT(*), 2) AS uptime,
             ROUND(AVG(latency_ms)) AS avg_latency,
             COUNT(*) AS total
      FROM checks
      WHERE checked_at >= ? AND status != 'pending' ${id ? 'AND service_id = ?' : ''}
      GROUP BY service_id`).all(...(id ? [since, id] : [since]));
    return new Map(rows.map((r) => [r.id, { uptime: r.uptime, avgLatency: r.avg_latency, total: r.total }]));
  },

  // ---- Incidencias ----
  openIncident: (id, cause) =>
    db.prepare('INSERT INTO incidents (service_id, started_at, cause) VALUES (?, ?, ?)').run(id, Date.now(), cause),

  resolveIncident(id) {
    const open = db.prepare('SELECT * FROM incidents WHERE service_id = ? AND resolved_at IS NULL ORDER BY started_at DESC LIMIT 1').get(id);
    if (!open) return null;
    const now = Date.now();
    db.prepare('UPDATE incidents SET resolved_at = ? WHERE service_id = ? AND resolved_at IS NULL').run(now, id);
    return now - open.started_at;
  },

  incidents({ serviceId = null, limit = 50 } = {}) {
    return db.prepare(`
      SELECT i.*, s.name AS service_name, s.slug AS service_slug
      FROM incidents i JOIN services s ON s.id = i.service_id
      ${serviceId ? 'WHERE i.service_id = ?' : ''}
      ORDER BY i.started_at DESC LIMIT ?`).all(...(serviceId ? [serviceId, limit] : [limit])).map((r) => camelize(r));
  },

  purgeChecks: (before) => db.prepare('DELETE FROM checks WHERE checked_at < ?').run(before).changes,
};
