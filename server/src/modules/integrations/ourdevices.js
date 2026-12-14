import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';

const log = logger('ourdevices');
const TIMEOUT_MS = 5000;
/** El resumen se refresca cada 15 s por usuario: basta con consultar OurDevices cada 30 s. */
const CACHE_MS = 30_000;

let cache = { at: 0, value: null, pending: null };

export const ourDevicesConfigured = () => Boolean(config.ourdevices.statsUrl);

async function fetchStats() {
  const { statsUrl, token } = config.ourdevices;
  try {
    const res = await fetch(statsUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'panel-servicios/2.0', ...(token ? { 'X-Stats-Token': token } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // OurDevices responde 404 tanto si falta la credencial como si no coincide.
    if (res.status === 404) return { available: false, error: 'OurDevices rechazó la credencial (revisa OURDEVICES_STATS_TOKEN y APP_STATS_TOKEN)' };
    if (!res.ok) return { available: false, error: `OurDevices respondió HTTP ${res.status}` };
    const data = await res.json();
    return {
      available: true,
      users: data.users ?? null,
      devices: data.devices ?? null,
      lastReportAt: data.lastReportAt ? Date.parse(data.lastReportAt) : null,
    };
  } catch (err) {
    const error = err.name === 'TimeoutError' ? `Sin respuesta en ${TIMEOUT_MS} ms` : err.cause?.code || err.cause?.message || err.message;
    log.warn(`No se pudieron leer las estadísticas: ${error}`);
    return { available: false, error };
  }
}

/** Estadísticas agregadas de OurDevices, o null si la integración no está configurada. */
export async function getOurDevicesStats() {
  if (!ourDevicesConfigured()) return null;
  if (cache.value && Date.now() - cache.at < CACHE_MS) return cache.value;
  // Varias pestañas abiertas comparten la misma petición en curso.
  cache.pending ??= fetchStats().then((value) => {
    cache = { at: Date.now(), value, pending: null };
    return value;
  });
  return cache.pending;
}
