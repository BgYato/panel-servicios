import { z } from 'zod';
import { Cron } from 'croner';
import { config } from '../../config.js';
import { db, camelize } from '../../db/index.js';
import { bool, name } from '../../lib/validation.js';

export function isValidCron(expr) {
  try {
    new Cron(expr, { paused: true, timezone: config.timezone }).stop();
    return true;
  } catch {
    return false;
  }
}

const common = {
  name,
  schedule: z.string().trim().min(1, 'Requerido').refine(isValidCron, 'Expresión cron inválida'),
  enabled: bool(true),
};

export const taskSchema = z.discriminatedUnion('type', [
  z.object({
    ...common,
    type: z.literal('docker_restart'),
    params: z.object({
      containers: z.array(z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)).min(1, 'Selecciona al menos un contenedor'),
    }),
  }),
  z.object({
    ...common,
    type: z.literal('http_request'),
    params: z.object({
      url: z.string().trim().url('URL inválida'),
      method: z.enum(['GET', 'POST', 'PUT', 'DELETE']).default('POST'),
      expectedStatus: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(100).max(599).nullable()).default(null),
    }),
  }),
  z.object({
    ...common,
    type: z.literal('status_report'),
    params: z.object({
      channelIds: z.array(z.number().int()).default([]),
      onlyIfIssues: z.boolean().default(false),
    }),
  }),
]);

function fromRow(row) {
  const t = camelize(row, ['enabled']);
  if (t) t.params = JSON.parse(t.params);
  return t;
}

export const tasksRepo = {
  list: () => db.prepare('SELECT * FROM tasks ORDER BY name').all().map(fromRow),
  get: (id) => fromRow(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)),

  create(data) {
    const now = Date.now();
    const r = db.prepare('INSERT INTO tasks (name, type, schedule, params, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(data.name, data.type, data.schedule, JSON.stringify(data.params), +data.enabled, now, now);
    return Number(r.lastInsertRowid);
  },

  update(id, data) {
    db.prepare('UPDATE tasks SET name = ?, type = ?, schedule = ?, params = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(data.name, data.type, data.schedule, JSON.stringify(data.params), +data.enabled, Date.now(), id);
  },

  remove: (id) => db.prepare('DELETE FROM tasks WHERE id = ?').run(id),

  lastRuns() {
    const rows = db.prepare(`
      SELECT r.* FROM task_runs r
      JOIN (SELECT task_id, MAX(started_at) AS m FROM task_runs GROUP BY task_id) x
        ON x.task_id = r.task_id AND x.m = r.started_at`).all();
    return new Map(rows.map((r) => [r.task_id, camelize(r)]));
  },

  runs: (taskId, limit = 30) =>
    db.prepare('SELECT * FROM task_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?').all(taskId, limit).map((r) => camelize(r)),

  startRun: (taskId, trigger) =>
    Number(db.prepare(`INSERT INTO task_runs (task_id, trigger, started_at, status) VALUES (?, ?, ?, 'running')`).run(taskId, trigger, Date.now()).lastInsertRowid),

  finishRun: (runId, status, output) =>
    db.prepare('UPDATE task_runs SET finished_at = ?, status = ?, output = ? WHERE id = ?').run(Date.now(), status, String(output ?? '').slice(0, 10_000), runId),

  /** Si el proceso murió con ejecuciones a medias, márcalas como fallidas al arrancar. */
  failStaleRuns: () =>
    db.prepare(`UPDATE task_runs SET status = 'failed', finished_at = ?, output = 'Interrumpida por reinicio del panel' WHERE status = 'running'`).run(Date.now()),

  purgeRuns: (before) => db.prepare('DELETE FROM task_runs WHERE started_at < ?').run(before).changes,
};
