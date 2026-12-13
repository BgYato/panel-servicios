import { useState } from 'react';
import { Bell, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { api } from '../api/client.js';
import Modal from '../components/Modal.jsx';
import { EmptyState, ErrorState, Field, Loading, PageHeader, Segmented, Spinner, StatusBadge, Toggle } from '../components/ui.jsx';
import { useFeedback } from '../context/FeedbackContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useResource } from '../hooks/useResource.js';

const TYPES = {
  telegram: { label: 'Telegram', fields: [['botToken', 'Token del bot', 'Lo da @BotFather'], ['chatId', 'Chat ID', 'Tu ID o el del grupo (p. ej. con @userinfobot)']] },
  discord: { label: 'Discord', fields: [['webhookUrl', 'URL del webhook', 'Ajustes del canal → Integraciones → Webhooks']] },
  email: { label: 'Correo', fields: [['recipients', 'Destinatarios', 'Separados por coma. Vacío = destinatarios predeterminados de la sección Correo']] },
  webhook: { label: 'Webhook', fields: [['url', 'URL', 'Recibe un POST JSON con { event, level, title, text, at }'], ['secret', 'Secreto (opcional)', 'Se envía en el header X-Panel-Secret']] },
};

const EVENTS = [
  ['onDown', 'Servicio caído'],
  ['onRecovery', 'Servicio recuperado'],
  ['onTaskFailure', 'Tarea fallida'],
];

function ChannelFormModal({ channel, onClose, onSaved }) {
  const editing = Boolean(channel);
  const [form, setForm] = useState(channel ?? {
    name: '', type: 'telegram', config: {}, enabled: true, onDown: true, onRecovery: true, onTaskFailure: true,
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setConfig = (key, value) => setForm((f) => ({ ...f, config: { ...f.config, [key]: value } }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      onSaved(editing ? await api.put(`/notifications/${channel.id}`, form) : await api.post('/notifications', form));
    } catch (err) {
      setErrors({ ...err.fields, _form: Object.keys(err.fields ?? {}).length ? null : err.message });
      setSaving(false);
    }
  }

  return (
    <Modal
      title={editing ? 'Editar canal' : 'Nuevo canal de notificación'}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" form="channel-form" className="btn btn-primary" disabled={saving}>{saving && <Spinner />} Guardar</button>
        </>
      )}
    >
      <form id="channel-form" className="form" onSubmit={submit}>
        {errors._form && <div className="alert alert-error">{errors._form}</div>}
        <Field label="Nombre" error={errors.name}>
          <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Mi Telegram" autoFocus />
        </Field>
        <Field as="div" label="Tipo">
          <Segmented
            value={form.type}
            onChange={(type) => setForm((f) => ({ ...f, type, config: type === channel?.type ? channel.config : {} }))}
            options={Object.entries(TYPES).map(([value, t]) => ({ value, label: t.label }))}
          />
        </Field>
        {TYPES[form.type].fields.map(([key, label, hint]) => (
          <Field key={key} label={label} hint={hint} error={errors[`config.${key}`]}>
            <input
              className="input mono"
              value={Array.isArray(form.config[key]) ? form.config[key].join(', ') : form.config[key] ?? ''}
              onChange={(e) => setConfig(key, e.target.value)}
            />
          </Field>
        ))}
        <fieldset>
          <legend>Eventos</legend>
          <div className="stack-sm">
            {EVENTS.map(([key, label]) => <Toggle key={key} checked={form[key]} onChange={(v) => set(key, v)} label={label} />)}
          </div>
          <p className="field-hint">Los reportes de estado se configuran desde Tareas programadas.</p>
        </fieldset>
        <Toggle checked={form.enabled} onChange={(v) => set('enabled', v)} label="Canal activo" />
      </form>
    </Modal>
  );
}

export default function NotificationsPage() {
  const { can } = useAuth();
  const feedback = useFeedback();
  const { busy, run } = useAction(feedback);
  const { data, error, loading, reload } = useResource('/notifications');
  const [editing, setEditing] = useState(null);

  async function remove(c) {
    const ok = await feedback.confirm({ title: 'Eliminar canal', message: `Se eliminará "${c.name}".`, confirmLabel: 'Eliminar', danger: true });
    if (ok && (await run(`del-${c.id}`, () => api.del(`/notifications/${c.id}`), 'Canal eliminado')) !== undefined) reload();
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="Notificaciones"
        description="Canales donde recibir alertas de caídas, recuperaciones y tareas fallidas."
        actions={can('notifications.create') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} /> Nuevo canal</button>}
      />

      {data.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Bell}
            title="Sin canales configurados"
            description="Conecta Telegram, Discord, correo o un webhook para enterarte cuando algo falle."
            action={can('notifications.create') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} /> Nuevo canal</button>}
          />
        </div>
      ) : (
        <section className="card table-card">
          <div className="table-wrap">
            <table className="table table-hover table-fixed">
              <thead><tr><th>Canal</th><th className="hide-sm">Eventos</th><th className="col-checked">Estado</th><th className="actions-col col-actions-3" /></tr></thead>
              <tbody>
                {data.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span className="link-strong">{c.name}</span>
                      <div className="text-muted text-sm truncate">
                        {TYPES[c.type].label}
                        {c.type === 'email' && ` · ${c.config.recipients?.length ? c.config.recipients.join(', ') : 'destinatarios predeterminados'}`}
                      </div>
                    </td>
                    <td className="hide-sm text-sm">{EVENTS.filter(([k]) => c[k]).map(([, l]) => l).join(' · ') || '—'}</td>
                    <td>{c.enabled ? <StatusBadge status="up" label="Activo" /> : <StatusBadge status="paused" label="Inactivo" />}</td>
                    <td className="actions-col">
                      <div className="row-actions">
                        {can('notifications.test') && <button className="icon-btn" title="Enviar prueba" disabled={busy === `test-${c.id}`}
                          onClick={() => run(`test-${c.id}`, () => api.post(`/notifications/${c.id}/test`), 'Mensaje de prueba enviado')}>
                          {busy === `test-${c.id}` ? <Spinner /> : <Send size={16} />}
                        </button>}
                        {can('notifications.edit') && <button className="icon-btn" title="Editar" onClick={() => setEditing(c)}><Pencil size={16} /></button>}
                        {can('notifications.delete') && <button className="icon-btn icon-btn-danger" title="Eliminar" onClick={() => remove(c)}><Trash2 size={16} /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {editing && (
        <ChannelFormModal
          channel={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            feedback.toast('Canal guardado');
            setEditing(null);
            reload();
          }}
        />
      )}
    </>
  );
}
