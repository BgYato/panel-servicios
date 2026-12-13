import { z } from 'zod';
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';

const log = logger('roles');

/**
 * CATÁLOGO DE PERMISOS (código).
 * Cada permiso existe porque hay código que lo aplica (un endpoint y su botón).
 * Agregar uno aquí sin usarlo en ninguna ruta no protegería nada.
 */
export const PERMISSIONS = [
  { key: 'overview.view', group: 'Resumen', name: 'Ver el resumen', description: 'Página de inicio con el estado general.' },

  { key: 'services.view', group: 'Servicios', name: 'Ver servicios', description: 'Listado, detalle, historial e incidencias.' },
  { key: 'services.create', group: 'Servicios', name: 'Crear servicios', description: 'Registrar nuevos servicios a monitorear.' },
  { key: 'services.edit', group: 'Servicios', name: 'Editar servicios', description: 'Cambiar la configuración de un servicio.' },
  { key: 'services.delete', group: 'Servicios', name: 'Eliminar servicios', description: 'Borrar un servicio y todo su historial.' },
  { key: 'services.check', group: 'Servicios', name: 'Verificar servicios', description: 'Lanzar un chequeo manual.' },
  { key: 'services.heartbeat', group: 'Servicios', name: 'Tokens de heartbeat', description: 'Ver y regenerar las URL secretas de reporte.' },

  { key: 'containers.view', group: 'Contenedores', name: 'Ver contenedores', description: 'Listado de contenedores y su estado.' },
  { key: 'containers.logs', group: 'Contenedores', name: 'Ver logs', description: 'Consultar los logs de los contenedores.' },
  { key: 'containers.start', group: 'Contenedores', name: 'Iniciar contenedores', description: 'Arrancar contenedores detenidos.' },
  { key: 'containers.stop', group: 'Contenedores', name: 'Detener contenedores', description: 'Parar contenedores en ejecución.' },
  { key: 'containers.restart', group: 'Contenedores', name: 'Reiniciar contenedores', description: 'Reiniciar contenedores (también desde un servicio).' },
  { key: 'containers.remove', group: 'Contenedores', name: 'Eliminar contenedores', description: 'Borrar contenedores detenidos (requiere DOCKER_ALLOW_REMOVE).' },
  { key: 'containers.rebuild', group: 'Contenedores', name: 'Reconstruir contenedores', description: 'Pull de la imagen más reciente y recreación del contenedor (requiere DOCKER_ALLOW_REBUILD).' },

  { key: 'tasks.view', group: 'Tareas', name: 'Ver tareas', description: 'Tareas programadas e historial de ejecuciones.' },
  { key: 'tasks.create', group: 'Tareas', name: 'Crear tareas', description: 'Programar nuevas tareas.' },
  { key: 'tasks.edit', group: 'Tareas', name: 'Editar tareas', description: 'Cambiar, pausar o reactivar tareas.' },
  { key: 'tasks.delete', group: 'Tareas', name: 'Eliminar tareas', description: 'Borrar tareas y su historial.' },
  { key: 'tasks.run', group: 'Tareas', name: 'Ejecutar tareas', description: 'Lanzar manualmente una tarea.' },

  { key: 'notifications.view', group: 'Notificaciones', name: 'Ver canales', description: 'Listado de canales de notificación.' },
  { key: 'notifications.create', group: 'Notificaciones', name: 'Crear canales', description: 'Agregar Telegram, Discord, correo o webhook.' },
  { key: 'notifications.edit', group: 'Notificaciones', name: 'Editar canales', description: 'Cambiar destinos, credenciales y eventos.' },
  { key: 'notifications.delete', group: 'Notificaciones', name: 'Eliminar canales', description: 'Borrar canales de notificación.' },
  { key: 'notifications.test', group: 'Notificaciones', name: 'Probar canales', description: 'Enviar un mensaje de prueba.' },

  { key: 'mail.view', group: 'Correo', name: 'Ver correo', description: 'Estado del servidor de correo e historial de envíos.' },
  { key: 'mail.send', group: 'Correo', name: 'Enviar correos', description: 'Redactar y enviar correos desde el panel.' },

  { key: 'activity.view', group: 'Sistema', name: 'Ver actividad', description: 'Bitácora de acciones y accesos.' },
  { key: 'settings.general', group: 'Sistema', name: 'Ajustes generales', description: 'Nombre, URL pública, historial y respaldos.' },
  { key: 'settings.email', group: 'Sistema', name: 'Servidor de correo', description: 'Probar SMTP y destinatarios predeterminados.' },
  { key: 'settings.templates', group: 'Sistema', name: 'Plantillas de correo', description: 'Diseño y HTML de los correos.' },
  { key: 'roles.manage', group: 'Sistema', name: 'Gestionar roles', description: 'Crear, editar y eliminar roles y sus permisos.' },
];

const ALL = PERMISSIONS.map((p) => p.key);
const VIEW = ['overview.view', 'services.view', 'containers.view', 'tasks.view', 'notifications.view', 'mail.view'];

/** Roles base: se crean la primera vez. Administrador queda bloqueado con todos los permisos. */
export const DEFAULT_ROLES = [
  { key: 'admin', name: 'Administrador', description: 'Acceso total al panel de control.', permissions: ALL, locked: true },
  {
    key: 'operator',
    name: 'Operador',
    description: 'Opera el día a día: verifica servicios, controla contenedores y ejecuta tareas, sin cambiar la configuración.',
    permissions: [...VIEW, 'services.check', 'containers.logs', 'containers.start', 'containers.restart', 'tasks.run', 'activity.view'],  },
  { key: 'viewer', name: 'Lector', description: 'Solo consulta el estado de servicios, contenedores, tareas e incidencias.', permissions: VIEW },
];

// ---------------- Repositorio (tabla roles) ----------------
let cache = null;
const load = () => {
  cache ??= db.prepare('SELECT * FROM roles ORDER BY position, name').all().map((r) => ({
    key: r.key,
    name: r.name,
    description: r.description,
    system: Boolean(r.system),
    locked: Boolean(r.locked),
    // Administrador siempre tiene TODOS los permisos (también los que se agreguen en el futuro)
    permissions: r.locked ? ALL : JSON.parse(r.permissions).filter((p) => ALL.includes(p)),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
  return cache;
};
const invalidate = () => { cache = null; };

export const rolesRepo = {
  list: () => load(),
  get: (key) => load().find((r) => r.key === key) ?? null,
  keys: () => load().map((r) => r.key),
};

export const permissionsFor = (role) => rolesRepo.get(role)?.permissions ?? [];
export const roleName = (role) => rolesRepo.get(role)?.name ?? role;

/** Crea los roles base si la tabla está vacía. */
export function ensureDefaultRoles() {
  if (db.prepare('SELECT COUNT(*) AS n FROM roles').get().n > 0) return;
  const now = Date.now();
  const insert = db.prepare('INSERT INTO roles (key, name, description, permissions, system, locked, position, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)');
  DEFAULT_ROLES.forEach((r, i) => insert.run(r.key, r.name, r.description, JSON.stringify(r.permissions), r.locked ? 1 : 0, i, now, now));
  invalidate();
  log.info('Roles base creados: Administrador, Operador, Lector');
}

// ---------------- Middlewares ----------------
const NAMES = Object.fromEntries(PERMISSIONS.map((p) => [p.key, p.name]));

/** Exige un permiso concreto. */
export const requirePermission = (permission) => (req, _res, next) =>
  next(permissionsFor(req.role).includes(permission) ? undefined : new HttpError(403, `No tienes permiso para: ${NAMES[permission] ?? permission}`));

/** Exige al menos uno de varios permisos. */
export const requireAny = (...permissions) => (req, _res, next) => {
  const own = permissionsFor(req.role);
  next(permissions.some((p) => own.includes(p)) ? undefined : new HttpError(403, 'No tienes permiso para esta sección'));
};

// ---------------- CRUD ----------------
const roleSchema = z.object({
  key: z.string().trim().min(2, 'Mínimo 2 caracteres').max(40).regex(/^[a-z][a-z0-9_-]*$/, 'Minúsculas, números, guion o guion bajo (empieza con letra)'),
  name: z.string().trim().min(1, 'Requerido').max(60),
  description: z.string().trim().max(300).default(''),
  permissions: z.array(z.string()).max(PERMISSIONS.length).transform((l) => [...new Set(l)].filter((p) => ALL.includes(p))),
});

export function createRole(data) {
  const d = roleSchema.parse(data);
  if (rolesRepo.get(d.key)) throw new HttpError(409, 'Ya existe un rol con esa clave', { key: 'Ya está en uso' });
  if (d.key === 'superadmin') throw new HttpError(400, 'Clave reservada', { key: '"superadmin" lo usa la cuenta bgyato' });
  const now = Date.now();
  const position = (db.prepare('SELECT MAX(position) AS m FROM roles').get().m ?? 0) + 1;
  db.prepare('INSERT INTO roles (key, name, description, permissions, system, locked, position, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)')
    .run(d.key, d.name, d.description, JSON.stringify(d.permissions), position, now, now);
  invalidate();
  return rolesRepo.get(d.key);
}

export function updateRole(key, data) {
  const current = rolesRepo.get(key);
  if (!current) throw new HttpError(404, 'Rol no encontrado');
  const d = roleSchema.omit({ key: true }).parse(data);
  // El rol bloqueado (Administrador) conserva todos sus permisos; solo cambian nombre y descripción
  db.prepare('UPDATE roles SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE key = ?')
    .run(d.name, d.description, JSON.stringify(current.locked ? ALL : d.permissions), Date.now(), key);
  invalidate();
  return rolesRepo.get(key);
}

export function deleteRole(key) {
  const current = rolesRepo.get(key);
  if (!current) throw new HttpError(404, 'Rol no encontrado');
  if (current.system) throw new HttpError(400, 'Los roles base no se pueden eliminar (sí puedes editar sus permisos)');
  db.prepare('DELETE FROM roles WHERE key = ?').run(key);
  invalidate();
}

export { roleSchema };

/** Manifiesto público que lee auth-bgyato para mostrar roles y permisos en español. */
export function rolesManifest({ appName, defaultRole }) {
  return {
    schema: 'bgyato-roles/v1',
    app: appName,
    defaultRole: rolesRepo.get(defaultRole) ? defaultRole : null,
    permissions: PERMISSIONS,
    roles: rolesRepo.list().map(({ key, name, description, permissions }) => ({ key, name, description, permissions })),
  };
}
