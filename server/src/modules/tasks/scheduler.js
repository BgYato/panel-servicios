import fs from 'node:fs';
import path from 'node:path';
import { Cron } from 'croner';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { notifyEvent } from '../notifications/notifications.js';
import { appSettings } from '../settings/settings.js';
import { servicesRepo } from '../services/services.repo.js';
import { handlers } from './handlers.js';
import { tasksRepo } from './tasks.repo.js';

const log = logger('scheduler');
const jobs = new Map(); // taskId → Cron
const systemJobs = [];
const running = new Set();

export function scheduleTask(task) {
  unscheduleTask(task.id);
  if (!task.enabled) return;
  jobs.set(task.id, new Cron(task.schedule, { timezone: config.timezone, protect: true }, () => runTask(task.id, 'schedule')));
}

export function unscheduleTask(id) {
  jobs.get(id)?.stop();
  jobs.delete(id);
}

export const nextRunOf = (id) => jobs.get(id)?.nextRun()?.getTime() ?? null;

export async function runTask(taskId, trigger, req = null) {
  const task = tasksRepo.get(taskId);
  if (!task) return null;
  if (running.has(taskId)) throw new Error('La tarea ya se está ejecutando');
  running.add(taskId);
  const runId = tasksRepo.startRun(taskId, trigger);
  let status = 'success';
  let output;
  try {
    output = await handlers[task.type](task.params);
  } catch (err) {
    status = 'failed';
    output = err.message;
  } finally {
    running.delete(taskId);
  }
  tasksRepo.finishRun(runId, status, output);
  log.info(`Tarea "${task.name}" (${trigger}): ${status}`);
  if (trigger === 'manual') audit(req, 'task.run', task.name, status);

  if (status === 'failed') {
    await notifyEvent('task_failed', {
      title: `Falló la tarea "${task.name}"`,
      text: String(output).slice(0, 1500),
      level: 'warning',
    });
  }
  return { id: runId, status, output };
}

/** Copia consistente de la BD (VACUUM INTO) en <dir de datos>/backups; conserva las últimas N. */
export function backupDatabase() {
  const dir = path.join(path.dirname(config.dbFile), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `panel-${new Date().toISOString().slice(0, 10)}.db`);
  fs.rmSync(file, { force: true });
  db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  const backups = fs.readdirSync(dir).filter((f) => /^panel-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const old of backups.slice(0, -appSettings.backupKeep())) fs.rmSync(path.join(dir, old));
  log.info(`Respaldo creado: ${file}`);
}

/** Mantenimiento interno: limpia histórico antiguo para que la BD no crezca sin límite. */
function housekeeping() {
  const before = Date.now() - appSettings.retentionDays() * 86_400_000;
  const checks = servicesRepo.purgeChecks(before);
  const runs = tasksRepo.purgeRuns(Date.now() - 90 * 86_400_000);
  const audits = db.prepare('DELETE FROM audit_log WHERE at < ?').run(Date.now() - 180 * 86_400_000).changes;
  db.exec('PRAGMA optimize');
  try {
    backupDatabase();
  } catch (err) {
    log.error(`Respaldo fallido: ${err.message}`);
  }
  log.info(`Limpieza: ${checks} chequeos, ${runs} ejecuciones, ${audits} registros de auditoría eliminados`);
}

export function startScheduler() {
  tasksRepo.failStaleRuns();
  for (const task of tasksRepo.list()) {
    try {
      scheduleTask(task);
    } catch (err) {
      log.error(`No se pudo programar "${task.name}": ${err.message}`);
    }
  }
  systemJobs.push(new Cron('30 3 * * *', { timezone: config.timezone, protect: true }, housekeeping));
  log.info(`${jobs.size} tarea(s) programadas (zona horaria ${config.timezone})`);
}
