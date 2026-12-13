import { Router } from 'express';
import { requirePermission } from '../auth/permissions.js';
import { HttpError, notFound, parseId, validate } from '../../lib/http.js';
import { audit } from '../audit/audit.js';
import { nextRunOf, runTask, scheduleTask, unscheduleTask } from './scheduler.js';
import { taskSchema, tasksRepo } from './tasks.repo.js';

export const tasksRouter = Router();

const withMeta = (task, lastRuns) => ({ ...task, nextRunAt: nextRunOf(task.id), lastRun: lastRuns.get(task.id) ?? null });

function getOr404(id) {
  const task = tasksRepo.get(id);
  if (!task) throw notFound('Tarea');
  return task;
}

tasksRouter.get('/', requirePermission('tasks.view'), (_req, res) => {
  const lastRuns = tasksRepo.lastRuns();
  res.json(tasksRepo.list().map((t) => withMeta(t, lastRuns)));
});

tasksRouter.post('/', requirePermission('tasks.create'), (req, res) => {
  const data = validate(taskSchema, req.body);
  const id = tasksRepo.create(data);
  scheduleTask(tasksRepo.get(id));
  audit(req, 'task.create', data.name);
  res.status(201).json(withMeta(tasksRepo.get(id), new Map()));
});

tasksRouter.put('/:id', requirePermission('tasks.edit'), (req, res) => {
  const id = parseId(req.params.id);
  getOr404(id);
  const data = validate(taskSchema, req.body);
  tasksRepo.update(id, data);
  scheduleTask(tasksRepo.get(id));
  audit(req, 'task.update', data.name);
  res.json(withMeta(tasksRepo.get(id), tasksRepo.lastRuns()));
});

tasksRouter.delete('/:id', requirePermission('tasks.delete'), (req, res) => {
  const id = parseId(req.params.id);
  const task = getOr404(id);
  unscheduleTask(id);
  tasksRepo.remove(id);
  audit(req, 'task.delete', task.name);
  res.status(204).end();
});

tasksRouter.post('/:id/run', requirePermission('tasks.run'), async (req, res) => {
  const id = parseId(req.params.id);
  getOr404(id);
  try {
    res.json(await runTask(id, 'manual', req));
  } catch (err) {
    throw new HttpError(409, err.message);
  }
});

tasksRouter.get('/:id/runs', requirePermission('tasks.view'), (req, res) => {
  const id = parseId(req.params.id);
  getOr404(id);
  res.json(tasksRepo.runs(id, Math.min(Number(req.query.limit) || 30, 100)));
});
