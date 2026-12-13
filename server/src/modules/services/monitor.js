import { appSettings } from '../settings/settings.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { restartContainer } from '../docker/docker.js';
import { notifyEvent } from '../notifications/notifications.js';
import { runCheck } from './checks.js';
import { servicesRepo } from './services.repo.js';

const log = logger('monitor');
const TICK_MS = 5000;

function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60}s`;
  const h = Math.floor(s / 3600);
  return h < 24 ? `${h} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
}

/**
 * Programa los chequeos de cada servicio según su intervalo, aplica el umbral
 * de fallos consecutivos, abre/cierra incidencias, notifica y (si está
 * configurado) reinicia el contenedor vinculado.
 */
class Monitor {
  #nextAt = new Map();
  #failures = new Map();
  #running = new Set();
  #lastAutoRestart = new Map();
  #timer = null;

  start() {
    this.#timer = setInterval(() => this.#tick(), TICK_MS);
    this.#tick();
    log.info('Monitor iniciado');
  }

  stop() {
    clearInterval(this.#timer);
  }

  /** Olvida el estado en memoria de un servicio (tras editarlo o borrarlo). */
  reset(id) {
    this.#nextAt.delete(id);
    this.#failures.delete(id);
  }

  #tick() {
    const now = Date.now();
    for (const svc of servicesRepo.listEnabled()) {
      if (this.#running.has(svc.id) || (this.#nextAt.get(svc.id) ?? 0) > now) continue;
      this.#nextAt.set(svc.id, now + svc.intervalSeconds * 1000);
      this.check(svc).catch((err) => log.error(`${svc.name}: ${err.stack || err}`));
    }
  }

  async check(svc) {
    if (this.#running.has(svc.id)) return;
    this.#running.add(svc.id);
    try {
      const result = await runCheck(svc);
      const current = servicesRepo.get(svc.id);
      if (!current) return; // eliminado mientras se chequeaba
      const prev = current.status;
      let next = result.status;
      let message = result.message;

      if (result.status === 'down') {
        const fails = (this.#failures.get(svc.id) ?? 0) + 1;
        this.#failures.set(svc.id, fails);
        if (fails < svc.failureThreshold && prev !== 'down') {
          next = prev; // aún no superó el umbral: no cambiamos de estado
          message = `${message} (fallo ${fails}/${svc.failureThreshold})`;
        }
      } else {
        this.#failures.set(svc.id, 0);
      }

      const changed = next !== prev;
      servicesRepo.saveCheck(svc.id, { ...result, message }, next, changed);
      if (changed) await this.#onTransition(current, prev, next, result.message);
    } finally {
      this.#running.delete(svc.id);
    }
  }

  async #onTransition(svc, prev, next, cause) {
    log.info(`${svc.name}: ${prev} → ${next} (${cause})`);

    if (next === 'down') {
      servicesRepo.openIncident(svc.id, cause);
      audit(null, 'service.down', svc.name, cause);
      let extra = '';
      if (svc.autoRestart && svc.containerName) extra = await this.#autoRestart(svc);
      await notifyEvent('service_down', {
        title: `${svc.name} está caído`,
        text: `Motivo: ${cause}${extra ? `\n${extra}` : ''}\nPanel: ${appSettings.publicUrl()}/services/${svc.id}`,
        level: 'error',
        badge: 'Servicio caído',
        action: { label: 'Ver servicio', url: `${appSettings.publicUrl()}/services/${svc.id}` },
      });
    } else if (prev === 'down' && next === 'up') {
      const downtime = servicesRepo.resolveIncident(svc.id);
      audit(null, 'service.recovered', svc.name, downtime ? `Caído durante ${formatDuration(downtime)}` : null);
      await notifyEvent('service_recovered', {
        title: `${svc.name} se recuperó`,
        text: downtime ? `Estuvo caído ${formatDuration(downtime)}.` : 'El servicio vuelve a responder.',
        level: 'success',
        badge: 'Resuelto',
        action: { label: 'Ver servicio', url: `${appSettings.publicUrl()}/services/${svc.id}` },
      });
    }
  }

  async #autoRestart(svc) {
    const last = this.#lastAutoRestart.get(svc.id) ?? 0;
    const cooldownMin = appSettings.autoRestartCooldownMin();
    const cooldownMs = cooldownMin * 60_000;
    if (Date.now() - last < cooldownMs) {
      return `Reinicio automático omitido (enfriamiento de ${cooldownMin} min).`;
    }
    this.#lastAutoRestart.set(svc.id, Date.now());
    try {
      await restartContainer(svc.containerName);
      audit(null, 'container.auto_restart', svc.containerName, `Servicio "${svc.name}" caído`);
      return `Se reinició automáticamente el contenedor "${svc.containerName}".`;
    } catch (err) {
      log.error(`Reinicio automático de ${svc.containerName} falló: ${err.message}`);
      return `El reinicio automático de "${svc.containerName}" falló: ${err.message}`;
    }
  }
}

export const monitor = new Monitor();
export { formatDuration };
