import { Router } from 'express';
import { requirePermission } from '../auth/permissions.js';
import Docker from 'dockerode';
import { config } from '../../config.js';
import { HttpError } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';

const log = logger('docker');
const ACTIONS = new Set(['start', 'stop', 'restart']);
const ACTION_PERMISSION = { start: 'containers.start', stop: 'containers.stop', restart: 'containers.restart' };
/** Tiempo máximo (ms) que se espera a que el contenedor se detenga antes de forzar kill en un rebuild */
const REBUILD_STOP_TIMEOUT_S = 30;
const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

function createClient(host) {
  if (/^(tcp|http):\/\//.test(host)) {
    const url = new URL(host.replace(/^tcp:/, 'http:'));
    return new Docker({ protocol: 'http', host: url.hostname, port: Number(url.port) || 2375 });
  }
  return new Docker({ socketPath: host.replace(/^unix:\/\//, '') });
}

const docker = createClient(config.dockerHost);

function matchesLabelFilter(labels = {}) {
  if (!config.dockerLabelFilter) return true;
  const [key, value] = config.dockerLabelFilter.split('=');
  return value === undefined ? key in labels : labels[key] === value;
}

export async function dockerInfo() {
  try {
    const v = await docker.version();
    return { available: true, version: v.Version, host: config.dockerHost };
  } catch (err) {
    return { available: false, error: err.code || err.message, host: config.dockerHost };
  }
}

export async function listContainers() {
  const items = await docker.listContainers({ all: true });
  return items
    .filter((c) => matchesLabelFilter(c.Labels))
    .map((c) => {
      const name = (c.Names?.[0] || c.Id).replace(/^\//, '');
      const health = /\((healthy|unhealthy|health: starting)\)/.exec(c.Status)?.[1]?.replace('health: ', '') ?? null;
      return {
        id: c.Id.slice(0, 12),
        name,
        image: c.Image,
        state: c.State, // running | exited | paused | restarting | created | dead
        status: c.Status,
        health,
        created: c.Created * 1000,
        project: c.Labels?.['com.docker.compose.project'] ?? null,
        ports: [...new Set((c.Ports || []).filter((p) => p.PublicPort).map((p) => `${p.PublicPort}→${p.PrivatePort}/${p.Type}`))],
        isSelf: name === config.selfContainer,
      };
    })
    .sort((a, b) => (a.project ?? '~').localeCompare(b.project ?? '~') || a.name.localeCompare(b.name));
}

async function assertManageable(name) {
  if (!NAME_RE.test(name)) throw new HttpError(400, 'Nombre de contenedor inválido');
  if (!config.dockerLabelFilter) return;
  const containers = await listContainers();
  if (!containers.some((c) => c.name === name)) throw new HttpError(403, 'Contenedor no gestionable por el panel');
}

export async function containerAction(name, action) {
  if (!ACTIONS.has(action)) throw new HttpError(400, 'Acción no permitida');
  if (action === 'stop' && name === config.selfContainer) throw new HttpError(400, 'No puedes detener el propio panel');
  await assertManageable(name);
  try {
    const container = docker.getContainer(name);
    // start no acepta cuerpo en la petición (API >= 1.24); stop/restart sí aceptan el timeout
    if (action === 'start') await container.start();
    else await container[action]({ t: 10 });
  } catch (err) {
    // 304 = ya estaba en ese estado
    if (err.statusCode === 304) return;
    if (err.statusCode === 404) throw new HttpError(404, `Contenedor "${name}" no encontrado`);
    throw new HttpError(502, `Docker: ${err.json?.message || err.message}`);
  }
  log.info(`${action} → ${name}`);
}

export const restartContainer = (name) => containerAction(name, 'restart');

/** Docker multiplexa stdout/stderr con cabeceras de 8 bytes cuando no hay TTY. */
function demux(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 8 || buf[1] !== 0 || buf[2] !== 0 || buf[3] !== 0 || buf[0] > 2) return buf.toString('utf8');
  let out = '';
  let i = 0;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i + 4);
    out += buf.subarray(i + 8, i + 8 + len).toString('utf8');
    i += 8 + len;
  }
  return out;
}

export async function containerLogs(name, tail = 200) {
  await assertManageable(name);
  try {
    const raw = await docker.getContainer(name).logs({ stdout: true, stderr: true, tail, timestamps: true });
    return demux(raw);
  } catch (err) {
    if (err.statusCode === 404) throw new HttpError(404, `Contenedor "${name}" no encontrado`);
    throw new HttpError(502, `Docker: ${err.json?.message || err.message}`);
  }
}

// ---------------- Rutas ----------------
export const dockerRouter = Router();

dockerRouter.get('/', requirePermission('containers.view'), async (_req, res) => {
  const info = await dockerInfo();
  const containers = info.available ? await listContainers().catch(() => []) : [];
  res.json({ ...info, containers, allowRemove: config.dockerAllowRemove, allowRebuild: config.dockerAllowRebuild });
});

dockerRouter.get('/containers/:name/logs', requirePermission('containers.logs'), async (req, res) => {
  const tail = Math.min(Math.max(Number(req.query.tail) || 200, 10), 2000);
  res.json({ logs: await containerLogs(req.params.name, tail) });
});

/**
 * Rebuild: hace pull de la imagen más reciente y reinicia el contenedor para que use la nueva imagen.
 * Requiere DOCKER_ALLOW_REBUILD=true y que docker-socket-proxy tenga IMAGES=1 y POST=1.
 */
dockerRouter.post('/containers/:name/rebuild', requirePermission('containers.rebuild'), async (req, res) => {
  if (!config.dockerAllowRebuild) throw new HttpError(403, 'Rebuild está deshabilitado en este servidor (DOCKER_ALLOW_REBUILD)');
  const { name } = req.params;
  if (name === config.selfContainer) throw new HttpError(400, 'No puedes hacer rebuild del propio panel desde aquí');
  await assertManageable(name);

  const container = docker.getContainer(name);
  let info;
  try {
    info = await container.inspect();
  } catch (err) {
    if (err.statusCode === 404) throw new HttpError(404, `Contenedor "${name}" no encontrado`);
    throw new HttpError(502, `Docker: ${err.json?.message || err.message}`);
  }

  const image = info.Config?.Image;
  if (!image) throw new HttpError(502, 'No se pudo determinar la imagen del contenedor');

  // 1. Pull de la imagen más reciente (si es una imagen de registro remoto)
  log.info(`rebuild: pulling image ${image} for ${name}`);
  let pullWarning = null;
  try {
    await new Promise((resolve, reject) => {
      docker.pull(image, (err, stream) => {
        if (err) return reject(err);
        docker.modem.followProgress(stream, (err2) => (err2 ? reject(err2) : resolve()));
      });
    });
  } catch (err) {
    // Si la imagen fue construida localmente (docker compose build / docker build sin push al registry),
    // el pull al registry fallará con 404 o error de conexión. En ese caso se continúa usando la imagen local disponible.
    log.warn(`rebuild: pull falló para "${image}" (${err.json?.message || err.message}). Continuando con imagen local.`);
    pullWarning = err.json?.message || err.message;
  }

  // 2. Detener el contenedor (si está corriendo)
  if (info.State?.Running) {
    try {
      await container.stop({ t: REBUILD_STOP_TIMEOUT_S });
    } catch (err) {
      if (err.statusCode !== 304) throw new HttpError(502, `No se pudo detener: ${err.json?.message || err.message}`);
    }
  }

  // 3. Eliminar el contenedor
  try {
    await container.remove({ v: false, force: false });
  } catch (err) {
    throw new HttpError(502, `No se pudo eliminar el contenedor: ${err.json?.message || err.message}`);
  }

  // 4. Recrear el contenedor con la misma configuración
  const hc = info.HostConfig ?? {};
  const cfg = info.Config ?? {};
  const networkCfg = info.NetworkSettings?.Networks
    ? Object.fromEntries(
        Object.entries(info.NetworkSettings.Networks).map(([net, data]) => [
          net,
          { IPAMConfig: data.IPAMConfig, Links: data.Links, Aliases: data.Aliases },
        ]),
      )
    : {};

  let newContainer;
  try {
    newContainer = await docker.createContainer({
      name,
      Image: image,
      Env: cfg.Env ?? [],
      Labels: cfg.Labels ?? {},
      Cmd: cfg.Cmd ?? undefined,
      Entrypoint: cfg.Entrypoint ?? undefined,
      WorkingDir: cfg.WorkingDir ?? undefined,
      User: cfg.User ?? undefined,
      ExposedPorts: cfg.ExposedPorts ?? {},
      HostConfig: hc,
      NetworkingConfig: { EndpointsConfig: networkCfg },
    });
  } catch (err) {
    throw new HttpError(502, `No se pudo recrear el contenedor: ${err.json?.message || err.message}`);
  }

  // 5. Iniciar el nuevo contenedor
  try {
    await newContainer.start();
  } catch (err) {
    throw new HttpError(502, `No se pudo iniciar el contenedor reconstruido: ${err.json?.message || err.message}`);
  }

  log.info(`rebuild complete → ${name} (${image})`);
  audit(req, 'container.rebuild', name);
  res.json({ ok: true, image, pulled: !pullWarning, warning: pullWarning });
});

dockerRouter.post('/containers/:name/:action', (req, res, next) => requirePermission(ACTION_PERMISSION[req.params.action] ?? 'containers.restart')(req, res, next), async (req, res) => {
  const { name, action } = req.params;
  await containerAction(name, action);
  audit(req, `container.${action}`, name);
  res.json({ ok: true });
});

/** Elimina un contenedor DETENIDO (nunca el propio panel). Deshabilitado salvo DOCKER_ALLOW_REMOVE=true. */
dockerRouter.delete('/containers/:name', requirePermission('containers.remove'), async (req, res) => {
  if (!config.dockerAllowRemove) throw new HttpError(403, 'Eliminar contenedores está deshabilitado en este servidor (DOCKER_ALLOW_REMOVE)');
  const { name } = req.params;
  if (name === config.selfContainer) throw new HttpError(400, 'No puedes eliminar el propio panel');
  await assertManageable(name);
  const container = docker.getContainer(name);
  let info;
  try {
    info = await container.inspect();
  } catch (err) {
    if (err.statusCode === 404) throw new HttpError(404, `Contenedor "${name}" no encontrado`);
    throw new HttpError(502, `Docker: ${err.json?.message || err.message}`);
  }
  if (info.State?.Running) throw new HttpError(409, 'Detén el contenedor antes de eliminarlo');
  try {
    await container.remove({ v: false, force: false });
  } catch (err) {
    throw new HttpError(502, `Docker: ${err.json?.message || err.message}`);
  }
  audit(req, 'container.remove', name);
  res.status(204).end();
});
