import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Card, ErrorState, Field, Loading, PageHeader, Spinner } from '../../components/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFeedback } from '../../context/FeedbackContext.jsx';
import { useResource } from '../../hooks/useResource.js';
import { RecipientsEditor, SmtpStatus, TemplateEditor } from './EmailSettings.jsx';

/** Carga /settings y resuelve estados de carga/error de forma uniforme. */
function SettingsShell({ title, description, children }) {
  const { data, error, loading, reload, setData } = useResource('/settings');
  let body;
  if (loading && !data) body = <Loading />;
  else if (error && !data) body = <ErrorState error={error} onRetry={reload} />;
  else body = children({ data, setData });
  return (
    <>
      <PageHeader title={title} description={description} />
      {body}
    </>
  );
}

/** Formulario genérico que guarda una sección de ajustes. */
function useSectionForm(initial, endpoint, onSaved, feedback) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(initial), [initial]);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  async function save(e) {
    e?.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      onSaved(await api.put(endpoint, form));
      feedback.toast('Configuración guardada');
    } catch (err) {
      setErrors(err.fields ?? {});
      feedback.toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v?.target ? v.target.value : v }));
  return { form, set, errors, saving, dirty, save };
}

function GeneralForm({ data, setData }) {
  const feedback = useFeedback();
  const { refresh } = useAuth();
  const { form, set, errors, saving, dirty, save } = useSectionForm(data.general, '/settings/general', (s) => { setData(s); refresh(); }, feedback);
  return (
    <div className="settings-grid">
      <Card title="Aplicación">
        <form className="form form-narrow" onSubmit={save}>
          <Field label="Nombre del panel" error={errors.appName} hint="Aparece en el menú, el login y los correos">
            <input className="input" value={form.appName} onChange={set('appName')} />
          </Field>
          <Field label="URL pública" error={errors.publicUrl} hint="Se usa en notificaciones, reportes y URLs de heartbeat">
            <input className="input mono" value={form.publicUrl} onChange={set('publicUrl')} placeholder="https://panel.tudominio.com" />
          </Field>
          <div className="form-grid form-grid-3">
            <Field label="Historial (días)" error={errors.retentionDays} hint="Chequeos guardados">
              <input className="input" type="number" value={form.retentionDays} onChange={set('retentionDays')} />
            </Field>
            <Field label="Respaldos" error={errors.backupKeep} hint="Copias diarias de la BD">
              <input className="input" type="number" value={form.backupKeep} onChange={set('backupKeep')} />
            </Field>
            <Field label="Espera reinicio (min)" error={errors.autoRestartCooldownMin} hint="Entre reinicios automáticos">
              <input className="input" type="number" value={form.autoRestartCooldownMin} onChange={set('autoRestartCooldownMin')} />
            </Field>
          </div>
          <div><button className="btn btn-primary" disabled={!dirty || saving}>{saving && <Spinner />} Guardar cambios</button></div>
        </form>
      </Card>
      <Card title="Sistema" padded={false}>
        <dl className="details details-compact">
          <dt>Entorno</dt><dd>{data.system.environment}</dd>
          <dt>Zona horaria</dt><dd>{data.system.timezone} <span className="text-muted text-sm">(variable TZ)</span></dd>
          <dt>Node.js</dt><dd className="mono">{data.system.node}</dd>
          <dt>Docker</dt><dd className="mono">{data.system.dockerHost}</dd>
          <dt>Base de datos</dt><dd className="mono text-sm">{data.system.dbFile}</dd>
        </dl>
      </Card>
    </div>
  );
}

export function GeneralSettingsPage() {
  return <SettingsShell title="General" description="Identidad del panel y parámetros de funcionamiento.">{(p) => <GeneralForm {...p} />}</SettingsShell>;
}

export function EmailSettingsPage() {
  const feedback = useFeedback();
  const { session } = useAuth();
  return (
    <SettingsShell title="Correo y SMTP" description="Servidor de envío y destinatarios predeterminados de reportes y alertas.">
      {({ data, setData }) => (
        <div className="settings-grid">
          <RecipientsEditor recipients={data.email.defaultRecipients} onChange={setData} feedback={feedback} />
          <SmtpStatus feedback={feedback} account={session} />
        </div>
      )}
    </SettingsShell>
  );
}

export function TemplatesSettingsPage() {
  const feedback = useFeedback();
  return (
    <SettingsShell title="Plantillas de correo" description="Diseño de todos los correos que envía el panel: alertas, reportes, códigos y mensajes manuales.">
      {({ data, setData }) => (
        <TemplateEditor
          template={data.email.template}
          defaultTemplate={data.email.defaultTemplate}
          builtinHtml={data.email.builtinHtml}
          variables={data.email.variables}
          onSaved={setData}
          feedback={feedback}
        />
      )}
    </SettingsShell>
  );
}
