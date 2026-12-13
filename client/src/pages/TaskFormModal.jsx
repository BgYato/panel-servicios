import { useState } from 'react';
import { FileBarChart, Globe, RotateCw } from 'lucide-react';
import { api } from '../api/client.js';
import Modal from '../components/Modal.jsx';
import { Field, Spinner, Toggle } from '../components/ui.jsx';
import { useResource } from '../hooks/useResource.js';
import { CRON_PRESETS, describeCron } from '../lib/format.js';

export const TASK_TYPES = {
  docker_restart: { label: 'Reiniciar contenedores', icon: RotateCw, description: 'Reinicia uno o varios contenedores (p. ej. limpieza semanal de memoria).' },
  http_request: { label: 'Llamar a un endpoint', icon: Globe, description: 'Hace una petición HTTP: disparar jobs, webhooks o mantenimientos de tus apps.' },
  status_report: { label: 'Reporte de estado', icon: FileBarChart, description: 'Envía un resumen de servicios, contenedores y tareas a tus canales.' },
};

const DEFAULT_PARAMS = {
  docker_restart: { containers: [] },
  http_request: { url: '', method: 'POST', expectedStatus: '' },
  status_report: { channelIds: [], onlyIfIssues: false },
};

export default function TaskFormModal({ task, onClose, onSaved }) {
  const editing = Boolean(task);
  const [form, setForm] = useState(() => task
    ? { name: task.name, type: task.type, schedule: task.schedule, enabled: task.enabled, params: { ...DEFAULT_PARAMS[task.type], ...task.params } }
    : { name: '', type: 'status_report', schedule: '0 8 * * *', enabled: true, params: DEFAULT_PARAMS.status_report });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const { data: docker } = useResource(form.type === 'docker_restart' ? '/docker' : null);
  const { data: channels } = useResource(form.type === 'status_report' ? '/notifications' : null);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setParam = (key, value) => setForm((f) => ({ ...f, params: { ...f.params, [key]: value } }));
  const toggleIn = (key, value) => {
    const list = form.params[key] ?? [];
    setParam(key, list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  function setType(type) {
    setForm((f) => ({ ...f, type, params: task?.type === type ? { ...DEFAULT_PARAMS[type], ...task.params } : DEFAULT_PARAMS[type] }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const saved = editing ? await api.put(`/tasks/${task.id}`, form) : await api.post('/tasks', form);
      onSaved(saved);
    } catch (err) {
      setErrors({ ...err.fields, _form: Object.keys(err.fields ?? {}).length ? null : err.message });
      setSaving(false);
    }
  }

  const cronText = describeCron(form.schedule);
  const presetValue = CRON_PRESETS.some((p) => p.value === form.schedule) ? form.schedule : 'custom';

  return (
    <Modal
      title={editing ? `Editar tarea` : 'Nueva tarea programada'}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" form="task-form" className="btn btn-primary" disabled={saving}>
            {saving && <Spinner />} {editing ? 'Guardar cambios' : 'Crear tarea'}
          </button>
        </>
      )}
    >
      <form id="task-form" className="form" onSubmit={submit}>
        {errors._form && <div className="alert alert-error">{errors._form}</div>}

        <fieldset>
          <legend>Tipo de tarea</legend>
          <div className="choice-grid">
            {Object.entries(TASK_TYPES).map(([key, t]) => (
              <button type="button" key={key} className={`choice ${form.type === key ? 'active' : ''}`} onClick={() => setType(key)}>
                <t.icon size={20} />
                <strong>{t.label}</strong>
                <span className="text-muted text-sm">{t.description}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>Programación</legend>
          <div className="form-grid">
            <Field label="Nombre" error={errors.name} className="span-2">
              <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Reporte diario" autoFocus />
            </Field>
            <Field label="Frecuencia">
              <select className="input" value={presetValue} onChange={(e) => e.target.value !== 'custom' && set('schedule', e.target.value)}>
                {CRON_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                <option value="custom">Personalizada…</option>
              </select>
            </Field>
            <Field label="Expresión cron" error={errors.schedule} hint={cronText ?? 'min hora día-mes mes día-semana'}>
              <input className="input mono" value={form.schedule} onChange={(e) => set('schedule', e.target.value)} />
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend>Parámetros</legend>

          {form.type === 'docker_restart' && (
            <Field as="div" error={errors['params.containers']} label="Contenedores a reiniciar">
              {docker?.available === false && <p className="field-hint">Docker no está disponible ahora; escribe los nombres separados por comas.</p>}
              {docker?.available ? (
                <div className="check-list">
                  {docker.containers.map((c) => (
                    <label key={c.id} className="check">
                      <input type="checkbox" checked={form.params.containers.includes(c.name)} onChange={() => toggleIn('containers', c.name)} />
                      <span className="mono">{c.name}</span>
                      {c.project && <span className="text-muted text-sm">{c.project}</span>}
                    </label>
                  ))}
                </div>
              ) : (
                <input
                  className="input mono"
                  value={form.params.containers.join(', ')}
                  onChange={(e) => setParam('containers', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
                  placeholder="mi-api, mi-worker"
                />
              )}
            </Field>
          )}

          {form.type === 'http_request' && (
            <div className="form-grid">
              <Field label="URL" error={errors['params.url']} className="span-2">
                <input className="input mono" value={form.params.url} onChange={(e) => setParam('url', e.target.value)} placeholder="http://mi-api:8080/jobs/limpieza" />
              </Field>
              <Field label="Método">
                <select className="input" value={form.params.method} onChange={(e) => setParam('method', e.target.value)}>
                  {['GET', 'POST', 'PUT', 'DELETE'].map((m) => <option key={m}>{m}</option>)}
                </select>
              </Field>
              <Field label="Código esperado" error={errors['params.expectedStatus']} hint="Vacío = cualquier 2xx">
                <input className="input" type="number" value={form.params.expectedStatus ?? ''} onChange={(e) => setParam('expectedStatus', e.target.value)} />
              </Field>
            </div>
          )}

          {form.type === 'status_report' && (
            <>
              <Field as="div" label="Enviar a" hint="Si no seleccionas ninguno, se envía a todos los canales activos">
                {channels?.length ? (
                  <div className="check-list">
                    {channels.map((c) => (
                      <label key={c.id} className="check">
                        <input type="checkbox" checked={form.params.channelIds.includes(c.id)} onChange={() => toggleIn('channelIds', c.id)} />
                        <span>{c.name}</span>
                        <span className="text-muted text-sm">{c.type}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="alert alert-warning">No hay canales de notificación. Crea uno en la sección Notificaciones.</p>
                )}
              </Field>
              <Toggle
                checked={form.params.onlyIfIssues}
                onChange={(v) => setParam('onlyIfIssues', v)}
                label="Solo si hay incidencias"
                description="No envía nada cuando todo está operativo"
              />
            </>
          )}
        </fieldset>

        <Toggle checked={form.enabled} onChange={(v) => set('enabled', v)} label="Tarea activa" />
      </form>
    </Modal>
  );
}
