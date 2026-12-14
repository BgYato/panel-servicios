import { Router } from 'express';
import { permissionsFor, requirePermission } from '../auth/permissions.js';
import { db, camelize } from '../../db/index.js';
import { dockerInfo, listContainers } from '../docker/docker.js';
import { getOurDevicesStats } from '../integrations/ourdevices.js';
import { formatDuration } from '../services/monitor.js';
import { servicesRepo } from '../services/services.repo.js';
import { appSettings } from '../settings/settings.js';
import { nextRunOf } from '../tasks/scheduler.js';

const DAY = 86_400_000;

async function dockerSummary() {
  const info = await dockerInfo();
  if (!info.available) return { available: false, error: info.error };
  const containers = await listContainers().catch(() => []);
  return {
    available: true,
    total: containers.length,
    running: containers.filter((c) => c.state === 'running').length,
    unhealthy: containers.filter((c) => c.health === 'unhealthy').map((c) => c.name),
    stopped: containers.filter((c) => c.state !== 'running').map((c) => c.name),
  };
}

export async function buildOverview() {
  const services = servicesRepo.list();
  const enabled = services.filter((s) => s.enabled);
  const stats = servicesRepo.stats(Date.now() - DAY);
  const uptimes = enabled.map((s) => stats.get(s.id)?.uptime).filter((u) => u != null);

  const tasks = db.prepare('SELECT id, name, type, enabled FROM tasks ORDER BY name').all().map((r) => camelize(r, ['enabled']));
  const recentRuns = db.prepare(`
    SELECT r.id, r.task_id, r.trigger, r.started_at, r.finished_at, r.status, t.name AS task_name
    FROM task_runs r JOIN tasks t ON t.id = r.task_id ORDER BY r.started_at DESC LIMIT 8`).all().map((r) => camelize(r));

  const [docker, ourdevices] = await Promise.all([dockerSummary(), getOurDevicesStats()]);

  return {
    services: {
      total: services.length,
      up: enabled.filter((s) => s.status === 'up').length,
      down: enabled.filter((s) => s.status === 'down').length,
      pending: enabled.filter((s) => s.status === 'pending').length,
      paused: services.length - enabled.length,
      uptime24h: uptimes.length ? Math.round((uptimes.reduce((a, b) => a + b, 0) / uptimes.length) * 100) / 100 : null,
      downList: enabled.filter((s) => s.status === 'down').map((s) => ({ id: s.id, name: s.name, since: s.statusChangedAt, message: s.lastMessage })),
    },
    incidents: servicesRepo.incidents({ limit: 8 }),
    docker,
    ourdevices,
    tasks: {
      total: tasks.length,
      enabled: tasks.filter((t) => t.enabled).length,
      upcoming: tasks
        .filter((t) => t.enabled)
        .map((t) => ({ ...t, nextRunAt: nextRunOf(t.id) }))
        .filter((t) => t.nextRunAt)
        .sort((a, b) => a.nextRunAt - b.nextRunAt)
        .slice(0, 5),
      recentRuns,
    },
  };
}

/** Texto del reporte general que envían las tareas "status_report". */
export async function buildStatusReport() {
  const o = await buildOverview();
  const s = o.services;
  const lines = [];
  lines.push(`Servicios: ${s.up} operativos, ${s.down} caídos, ${s.pending} pendientes${s.paused ? `, ${s.paused} pausados` : ''}`);
  if (s.uptime24h != null) lines.push(`Disponibilidad media 24 h: ${s.uptime24h}%`);
  if (s.downList.length) {
    lines.push('', 'Caídos:');
    for (const d of s.downList) lines.push(`• ${d.name} — ${d.message ?? ''}${d.since ? ` (hace ${formatDuration(Date.now() - d.since)})` : ''}`);
  }
  if (o.docker.available) {
    lines.push('', `Contenedores: ${o.docker.running}/${o.docker.total} en ejecución`);
    if (o.docker.stopped.length) lines.push(`Detenidos: ${o.docker.stopped.join(', ')}`);
    if (o.docker.unhealthy.length) lines.push(`No saludables: ${o.docker.unhealthy.join(', ')}`);
  } else {
    lines.push('', 'Docker: no disponible');
  }
  if (o.ourdevices) {
    const od = o.ourdevices;
    lines.push('');
    if (!od.available) lines.push(`OurDevices: sin datos (${od.error})`);
    else {
      const d = od.devices ?? {};
      lines.push(`OurDevices: ${d.online ?? 0} en línea, ${d.background ?? 0} en segundo plano, ${d.total ?? 0} dispositivos`);
      if (od.lastReportAt) lines.push(`Último reporte: hace ${formatDuration(Date.now() - od.lastReportAt)}`);
      if (d.lowBattery) lines.push(`Batería baja: ${d.lowBattery} dispositivo(s)`);
    }
  }
  const failedRuns = o.tasks.recentRuns.filter((r) => r.status === 'failed' && r.startedAt > Date.now() - DAY);
  if (failedRuns.length) lines.push('', `Tareas fallidas (24 h): ${[...new Set(failedRuns.map((r) => r.taskName))].join(', ')}`);
  lines.push('', appSettings.publicUrl());

  const hasIssues = s.down > 0 || (o.docker.available && (o.docker.stopped.length > 0 || o.docker.unhealthy.length > 0)) || failedRuns.length > 0;
  return { text: lines.join('\n'), hasIssues };
}

export const overviewRouter = Router();
overviewRouter.get('/', requirePermission('overview.view'), async (req, res) => {
  const o = await buildOverview();
  const can = (p) => permissionsFor(req.role).includes(p);
  res.json({
    ...o,
    can: { services: can('services.view'), containers: can('containers.view'), tasks: can('tasks.view') },
    services: can('services.view') ? o.services : null,
    incidents: can('services.view') ? o.incidents : [],
    docker: can('containers.view') ? o.docker : null,
    ourdevices: can('services.view') ? o.ourdevices : null,
    tasks: can('tasks.view') ? o.tasks : null,
  });
});
