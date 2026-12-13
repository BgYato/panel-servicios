import { Router } from 'express';
import { ZodError } from 'zod';
import { HttpError } from '../../lib/http.js';
import { audit } from '../audit/audit.js';
import { createRole, deleteRole, PERMISSIONS, rolesRepo, updateRole } from './permissions.js';

/** Gestión de roles del panel (permiso roles.manage). */
export const rolesRouter = Router();

/** Convierte errores de zod en el formato de errores por campo del API. */
function wrap(fn) {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ZodError) {
      const fields = {};
      for (const i of err.issues) fields[i.path.join('.') || '_'] ??= i.message;
      throw new HttpError(400, 'Hay campos con errores', fields);
    }
    throw err;
  }
}

rolesRouter.get('/', (_req, res) => {
  res.json({ permissions: PERMISSIONS, roles: rolesRepo.list() });
});

rolesRouter.post('/', (req, res) => {
  const role = wrap(() => createRole(req.body));
  audit(req, 'role.create', role.name, `${role.permissions.length} permisos`);
  res.status(201).json(role);
});

rolesRouter.put('/:key', (req, res) => {
  const before = rolesRepo.get(req.params.key);
  const role = wrap(() => updateRole(req.params.key, req.body));
  const added = role.permissions.filter((p) => !before.permissions.includes(p));
  const removed = before.permissions.filter((p) => !role.permissions.includes(p));
  audit(req, 'role.update', role.name, [added.length && `+${added.join(', +')}`, removed.length && `-${removed.join(', -')}`].filter(Boolean).join(' ') || null);
  res.json(role);
});

rolesRouter.delete('/:key', (req, res) => {
  const role = rolesRepo.get(req.params.key);
  deleteRole(req.params.key);
  audit(req, 'role.delete', role?.name ?? req.params.key);
  res.status(204).end();
});
