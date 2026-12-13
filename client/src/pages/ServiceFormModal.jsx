import { useState } from 'react';
import { Globe, HeartPulse, Network } from 'lucide-react';
import { api } from '../api/client.js';
import Modal from '../components/Modal.jsx';
import { Field, Segmented, Spinner, Toggle } from '../components/ui.jsx';
import { useResource } from '../hooks/useResource.js';
import { slugify } from '../lib/format.js';

const EMPTY = {
  name: '', slug: '', type: 'http', groupName: '', description: '', link: '',
  url: '', method: 'GET', expectedStatus: '', keyword: '',
  host: '', port: '',
  maxSilenceSeconds: 3600,
  intervalSeconds: 60, timeoutMs: 5000, failureThreshold: 2,
  containerName: '', autoRestart: false, enabled: true,
};

const TYPES = [
  { value: 'http', label: 'HTTP', icon: Globe },
  { value: 'tcp', label: 'TCP', icon: Network },
  { value: 'heartbeat', label: 'Heartbeat', icon: HeartPulse },
];

const TYPE_HELP = {
  http: 'El panel hace una petición a la URL y valida el código de respuesta.',
  tcp: 'El panel comprueba que el puerto acepte conexiones (bases de datos, SSH, etc.).',
  heartbeat: 'El servicio avisa al panel periódicamente. Útil para crons, backups o procesos sin puerto.',
};

export default function ServiceFormModal({ service, groups = [], onClose, onSaved }) {
  const editing = Boolean(service);
  const [form, setForm] = useState(() => {
    if (!service) return EMPTY;
    const init = { ...EMPTY };
    for (const key of Object.keys(EMPTY)) init[key] = service[key] ?? EMPTY[key];
    return init;
  });
  const [slugTouched, setSlugTouched] = useState(editing);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const { data: docker } = useResource('/docker');

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e?.target ? e.target.value : e }));

  function setName(e) {
    const name = e.target.value;
    setForm((f) => ({ ...f, name, slug: slugTouched ? f.slug : slugify(name) }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const saved = editing ? await api.put(`/services/${service.id}`, form) : await api.post('/services', form);
      onSaved(saved);
    } catch (err) {
      setErrors({ ...err.fields, _form: Object.keys(err.fields ?? {}).length ? null : err.message });
      setSaving(false);
    }
  }

  const containers = docker?.containers ?? [];

  return (
    <Modal
      title={editing ? `Editar ${service.name}` : 'Nuevo servicio'}
      subtitle="Define qué se monitorea y cómo reaccionar ante una caída."
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" form="service-form" className="btn btn-primary" disabled={saving}>
            {saving && <Spinner />} {editing ? 'Guardar cambios' : 'Crear servicio'}
          </button>
        </>
      )}
    >
      <form id="service-form" onSubmit={submit} className="form">
        {errors._form && <div className="alert alert-error">{errors._form}</div>}

        <fieldset>
          <legend>General</legend>
          <div className="form-grid">
            <Field label="Nombre" error={errors.name}>
              <input className="input" value={form.name} onChange={setName} placeholder="Mi API" autoFocus />
            </Field>
            <Field label="Identificador" error={errors.slug} hint="Se usa en la URL de heartbeat">
              <input className="input mono" value={form.slug} onChange={(e) => { setSlugTouched(true); set('slug')(e); }} placeholder="mi-api" />
            </Field>
            <Field label="Grupo" error={errors.groupName} hint="Para organizar el listado">
              <input className="input" value={form.groupName} onChange={set('groupName')} placeholder="General" list="groups" />
              <datalist id="groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
            </Field>
            <Field label="Enlace (opcional)" error={errors.link} hint="Se abre desde el panel">
              <input className="input" value={form.link ?? ''} onChange={set('link')} placeholder="https://app.midominio.com" />
            </Field>
            <Field label="Descripción (opcional)" error={errors.description} className="span-2">
              <input className="input" value={form.description} onChange={set('description')} />
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend>Tipo de chequeo</legend>
          <Segmented value={form.type} onChange={set('type')} options={TYPES} />
          <p className="field-hint">{TYPE_HELP[form.type]}</p>

          {form.type === 'http' && (
            <div className="form-grid">
              <Field label="URL" error={errors.url} className="span-2" hint="Desde Docker, usa host.docker.internal o el nombre del contenedor">
                <input className="input mono" value={form.url ?? ''} onChange={set('url')} placeholder="http://mi-api:8080/health" />
              </Field>
              <Field label="Método" error={errors.method}>
                <select className="input" value={form.method} onChange={set('method')}>
                  <option>GET</option><option>HEAD</option><option>POST</option>
                </select>
              </Field>
              <Field label="Códigos esperados" error={errors.expectedStatus} hint="Vacío = cualquier 2xx">
                <input className="input" value={form.expectedStatus ?? ''} onChange={set('expectedStatus')} placeholder="200,301" />
              </Field>
              <Field label="Texto esperado en la respuesta (opcional)" error={errors.keyword} className="span-2">
                <input className="input" value={form.keyword ?? ''} onChange={set('keyword')} placeholder='"status":"ok"' />
              </Field>
            </div>
          )}

          {form.type === 'tcp' && (
            <div className="form-grid">
              <Field label="Host" error={errors.host}>
                <input className="input mono" value={form.host ?? ''} onChange={set('host')} placeholder="host.docker.internal" />
              </Field>
              <Field label="Puerto" error={errors.port}>
                <input className="input" type="number" value={form.port ?? ''} onChange={set('port')} placeholder="5432" />
              </Field>
            </div>
          )}

          {form.type === 'heartbeat' && (
            <div className="form-grid">
              <Field label="Silencio máximo (segundos)" error={errors.maxSilenceSeconds} hint="Si no reporta en este tiempo, se marca caído">
                <input className="input" type="number" value={form.maxSilenceSeconds} onChange={set('maxSilenceSeconds')} />
              </Field>
              <p className="field-hint">La URL de reporte se mostrará en el detalle del servicio tras guardarlo.</p>
            </div>
          )}
        </fieldset>

        <fieldset>
          <legend>Comportamiento</legend>
          <div className="form-grid form-grid-3">
            <Field label="Intervalo (s)" error={errors.intervalSeconds}>
              <input className="input" type="number" value={form.intervalSeconds} onChange={set('intervalSeconds')} />
            </Field>
            {form.type !== 'heartbeat' && (
              <Field label="Timeout (ms)" error={errors.timeoutMs}>
                <input className="input" type="number" value={form.timeoutMs} onChange={set('timeoutMs')} />
              </Field>
            )}
            <Field label="Fallos antes de alertar" error={errors.failureThreshold} hint="Evita falsas alarmas">
              <input className="input" type="number" value={form.failureThreshold} onChange={set('failureThreshold')} />
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend>Contenedor Docker</legend>
          <div className="form-grid">
            <Field label="Contenedor vinculado (opcional)" error={errors.containerName} hint="Permite reiniciarlo desde el servicio">
              {containers.length > 0 ? (
                <select className="input" value={form.containerName ?? ''} onChange={set('containerName')}>
                  <option value="">— Ninguno —</option>
                  {containers.map((c) => <option key={c.id} value={c.name}>{c.name}{c.project ? ` (${c.project})` : ''}</option>)}
                  {form.containerName && !containers.some((c) => c.name === form.containerName) && <option value={form.containerName}>{form.containerName}</option>}
                </select>
              ) : (
                <input className="input mono" value={form.containerName ?? ''} onChange={set('containerName')} placeholder="mi-api" />
              )}
            </Field>
            <div className="field">
              <Toggle
                checked={form.autoRestart}
                onChange={set('autoRestart')}
                label="Reinicio automático"
                description="Reinicia el contenedor cuando el servicio se cae"
              />
            </div>
          </div>
        </fieldset>

        <Toggle checked={form.enabled} onChange={set('enabled')} label="Monitoreo activo" description="Desactívalo para pausar sin borrar el historial" />
      </form>
    </Modal>
  );
}
