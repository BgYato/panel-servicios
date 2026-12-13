import { restartContainer } from '../docker/docker.js';
import { sendToChannels } from '../notifications/notifications.js';
import { buildStatusReport } from '../overview/overview.js';
import { appSettings } from '../settings/settings.js';

/**
 * Cada handler recibe los `params` validados de la tarea y devuelve el texto
 * de salida. Para marcar la ejecución como fallida, lanza un Error.
 */
export const handlers = {
  async docker_restart({ containers }) {
    const lines = [];
    let failed = false;
    for (const name of containers) {
      try {
        await restartContainer(name);
        lines.push(`✔ ${name} reiniciado`);
      } catch (err) {
        failed = true;
        lines.push(`✖ ${name}: ${err.message}`);
      }
    }
    if (failed) throw new Error(lines.join('\n'));
    return lines.join('\n');
  },

  async http_request({ url, method, expectedStatus }) {
    const res = await fetch(url, {
      method,
      headers: { 'User-Agent': 'panel-servicios/2.0 (scheduled-task)' },
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.text().catch(() => '')).slice(0, 1000);
    const ok = expectedStatus ? res.status === expectedStatus : res.ok;
    const output = `${method} ${url}\nHTTP ${res.status}${body ? `\n\n${body}` : ''}`;
    if (!ok) throw new Error(output);
    return output;
  },

  async status_report({ channelIds, onlyIfIssues }) {
    const report = await buildStatusReport();
    if (onlyIfIssues && !report.hasIssues) return `Sin incidencias: no se envió el reporte.\n\n${report.text}`;
    const result = await sendToChannels(channelIds, {
      title: report.hasIssues ? 'Reporte de estado: hay incidencias' : 'Reporte de estado: todo operativo',
      text: report.text,
      level: report.hasIssues ? 'warning' : 'success',
      badge: 'Reporte de estado',
      action: { label: 'Abrir el panel', url: appSettings.publicUrl() },
      event: 'status_report',
    });
    const failures = result.failures.length ? `\nFallos: ${result.failures.join('; ')}` : '';
    return `Enviado a ${result.sent} canal(es).${failures}\n\n${report.text}`;
  },
};
