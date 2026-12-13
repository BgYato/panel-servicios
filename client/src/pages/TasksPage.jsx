import { useState } from 'react';
import { CalendarClock, History, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api } from '../api/client.js';
import Modal from '../components/Modal.jsx';
import { EmptyState, ErrorState, Loading, PageHeader, Spinner, StatusBadge } from '../components/ui.jsx';
import { useFeedback } from '../context/FeedbackContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useResource } from '../hooks/useResource.js';
import { describeCron, formatDateTime, formatDuration, timeAgo } from '../lib/format.js';
import TaskFormModal, { TASK_TYPES } from './TaskFormModal.jsx';

const RUN_STATUS = { success: ['up', 'Correcta'], failed: ['down', 'Fallida'], running: ['pending', 'En curso'] };

function RunsModal({ task, onClose }) {
  const { data, error, loading, reload } = useResource(`/tasks/${task.id}/runs`);
  const [open, setOpen] = useState(null);
  return (
    <Modal title={`Historial · ${task.name}`} size="lg" onClose={onClose}>
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? (
        <EmptyState title="Sin ejecuciones" description="Aún no se ha ejecutado esta tarea." />
      ) : (
        <div className="runs">
          {data.map((r) => (
            <div key={r.id} className="run">
              <button className="run-head" onClick={() => setOpen(open === r.id ? null : r.id)}>
                <StatusBadge status={RUN_STATUS[r.status][0]} label={RUN_STATUS[r.status][1]} />
                <span>{formatDateTime(r.startedAt)}</span>
                <span className="text-muted text-sm">{r.trigger === 'manual' ? 'Manual' : 'Programada'}</span>
                <span className="text-muted text-sm ml-auto">{r.finishedAt ? formatDuration(r.finishedAt - r.startedAt) : '…'}</span>
              </button>
              {open === r.id && <pre className="logs logs-sm">{r.output || 'Sin salida.'}</pre>}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export default function TasksPage() {
  const { can } = useAuth();
  const feedback = useFeedback();
  const { busy, run } = useAction(feedback);
  const { data, error, loading, reload } = useResource('/tasks', { interval: 30_000 });
  const [editing, setEditing] = useState(null);
  const [history, setHistory] = useState(null);

  async function runNow(t) {
    const result = await run(`run-${t.id}`, () => api.post(`/tasks/${t.id}/run`));
    if (result) feedback.toast(result.status === 'success' ? `"${t.name}" ejecutada correctamente` : `"${t.name}" falló: ${result.output.split('\n')[0]}`, result.status === 'success' ? 'success' : 'error');
    reload();
  }

  async function remove(t) {
    const ok = await feedback.confirm({ title: 'Eliminar tarea', message: `Se eliminará "${t.name}" y su historial.`, confirmLabel: 'Eliminar', danger: true });
    if (ok && (await run(`del-${t.id}`, () => api.del(`/tasks/${t.id}`), 'Tarea eliminada')) !== undefined) reload();
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="Tareas programadas"
        description="Acciones automáticas que se ejecutan según una expresión cron."
        actions={can('tasks.create') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} /> Nueva tarea</button>}
      />

      {data.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={CalendarClock}
            title="No hay tareas programadas"
            description="Programa reinicios, llamadas a endpoints o reportes de estado periódicos."
            action={can('tasks.create') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} /> Nueva tarea</button>}
          />
        </div>
      ) : (
        <section className="card table-card">
          <div className="table-wrap">
            <table className="table table-hover table-fixed">
              <thead>
                <tr><th>Tarea</th><th className="hide-sm col-schedule">Programación</th><th className="hide-md col-next">Próxima</th><th className="col-last">Última ejecución</th><th className="actions-col col-actions-4" /></tr>
              </thead>
              <tbody>
                {data.map((t) => {
                  const type = TASK_TYPES[t.type];
                  return (
                    <tr key={t.id} className={t.enabled ? '' : 'row-muted'}>
                      <td>
                        <div className="cell-main">
                          <div className="cell-icon"><type.icon size={16} /></div>
                          <div className="min-w-0">
                            <span className="link-strong">{t.name}</span>
                            {!t.enabled && <span className="tag">pausada</span>}
                            <div className="text-muted text-sm">{type.label}</div>
                          </div>
                        </div>
                      </td>
                      <td className="hide-sm">
                        <div>{describeCron(t.schedule) ?? 'Personalizada'}</div>
                        <div className="text-muted text-sm mono">{t.schedule}</div>
                      </td>
                      <td className="hide-md nowrap" title={formatDateTime(t.nextRunAt)}>{t.nextRunAt ? timeAgo(t.nextRunAt) : '—'}</td>
                      <td>
                        {t.lastRun ? (
                          <div className="cell-main">
                            <StatusBadge status={RUN_STATUS[t.lastRun.status][0]} label={RUN_STATUS[t.lastRun.status][1]} />
                            <span className="text-muted text-sm nowrap">{timeAgo(t.lastRun.startedAt)}</span>
                          </div>
                        ) : <span className="text-muted">Nunca</span>}
                      </td>
                      <td className="actions-col">
                        <div className="row-actions">
                          {can('tasks.run') && (
                            <button className="icon-btn" title="Ejecutar ahora" onClick={() => runNow(t)} disabled={busy === `run-${t.id}`}>
                              {busy === `run-${t.id}` ? <Spinner /> : <Play size={16} />}
                            </button>
                          )}
                          <button className="icon-btn" title="Historial" onClick={() => setHistory(t)}><History size={16} /></button>
                          {can('tasks.edit') && <button className="icon-btn" title="Editar" onClick={() => setEditing(t)}><Pencil size={16} /></button>}
                          {can('tasks.delete') && <button className="icon-btn icon-btn-danger" title="Eliminar" onClick={() => remove(t)}><Trash2 size={16} /></button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {editing && (
        <TaskFormModal
          task={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            feedback.toast(editing === 'new' ? 'Tarea creada' : 'Cambios guardados');
            setEditing(null);
            reload();
          }}
        />
      )}
      {history && <RunsModal task={history} onClose={() => setHistory(null)} />}
    </>
  );
}
