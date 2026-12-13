import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Mail, PlugZap, Send, Users } from 'lucide-react';
import { api } from '../api/client.js';
import Modal from '../components/Modal.jsx';
import { Card, EmptyState, ErrorState, Field, Loading, PageHeader, Spinner, StatusBadge } from '../components/ui.jsx';
import { useFeedback } from '../context/FeedbackContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useResource } from '../hooks/useResource.js';
import { formatDateTime } from '../lib/format.js';

const LEVELS = [
  ['info', 'Informativo'],
  ['success', 'Éxito'],
  ['warning', 'Advertencia'],
  ['error', 'Alerta'],
];
const KIND = { manual: 'Manual', alert: 'Alerta', report: 'Reporte', test: 'Prueba' };
const EMPTY = { to: '', cc: '', subject: '', body: '', level: 'info', actionLabel: '', actionUrl: '' };

function SmtpCard({ status, onVerify, busy }) {
  if (!status.configured) {
    return (
      <Card title="Servidor de correo">
        <div className="alert alert-warning">El correo no está configurado.</div>
        <p className="text-muted text-sm">Agrega estas variables a tu <code>.env</code> y reinicia el panel:</p>
        <pre className="code block text-sm">{`SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_USER=panel@tudominio.com
SMTP_PASS=contraseña-del-buzón
SMTP_FROM="Panel <panel@tudominio.com>"`}</pre>
      </Card>
    );
  }
  return (
    <Card
      title="Servidor de correo"
      actions={onVerify && (
        <button className="btn btn-sm" onClick={onVerify} disabled={busy}>
          {busy ? <Spinner /> : <PlugZap size={14} />} Probar conexión
        </button>
      )}
      padded={false}
    >
      <dl className="details details-compact">
        <dt>Estado</dt><dd><StatusBadge status="up" label="Configurado" /></dd>
        <dt>Servidor</dt><dd className="mono">{status.host}:{status.port} {status.secure ? '(SSL)' : '(STARTTLS)'}</dd>
        <dt>Usuario</dt><dd className="mono">{status.user}</dd>
        <dt>Remitente</dt><dd>{status.from}</dd>
        {status.replyTo && <><dt>Responder a</dt><dd>{status.replyTo}</dd></>}
      </dl>
    </Card>
  );
}

export default function MailPage() {
  const { can } = useAuth();
  const feedback = useFeedback();
  const { busy, run } = useAction(feedback);
  const { data: status, error, loading, reload } = useResource('/email');
  const log = useResource('/email/log', { interval: 30_000 });
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [preview, setPreview] = useState(null);
  const [sending, setSending] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function send(e) {
    e.preventDefault();
    setErrors({});
    setSending(true);
    try {
      const r = await api.post('/email/send', form);
      feedback.toast(`Correo enviado a ${r.recipients.join(', ')}`);
      setForm(EMPTY);
    } catch (err) {
      setErrors(err.fields ?? {});
      feedback.toast(err.message, 'error');
    } finally {
      setSending(false);
      log.reload();
    }
  }

  async function showPreview() {
    const r = await run('preview', () => api.post('/email/preview', form));
    if (r) setPreview(r.html);
  }

  if (loading && !status) return <Loading />;
  if (error && !status) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader title="Correo" description="Envío de correos desde tu dominio: mensajes manuales, alertas y reportes." />

      <div className="grid-2">
        {can('mail.send') ? (
          <Card title="Redactar correo">
            <form className="form" onSubmit={send}>
              <Field label="Para" error={errors.to} hint="Separados por coma">
                <div className="input-group">
                  <input className="input" value={form.to} onChange={set('to')} placeholder="persona@dominio.com" />
                  {status.defaultRecipients.length > 0 && (
                    <button type="button" className="btn" title="Usar destinatarios predeterminados"
                      onClick={() => setForm((f) => ({ ...f, to: status.defaultRecipients.join(', ') }))}>
                      <Users size={16} />
                    </button>
                  )}
                </div>
              </Field>
              <Field label="CC (opcional)" error={errors.cc}>
                <input className="input" value={form.cc} onChange={set('cc')} />
              </Field>
              <div className="form-grid">
                <Field label="Asunto" error={errors.subject} className="span-2-sm">
                  <input className="input" value={form.subject} onChange={set('subject')} />
                </Field>
                <Field label="Estilo">
                  <select className="input" value={form.level} onChange={set('level')}>
                    {LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Mensaje" error={errors.body} hint="Texto plano. Deja una línea en blanco para separar párrafos; los enlaces se detectan solos.">
                <textarea className="input" rows={10} value={form.body} onChange={set('body')} />
              </Field>
              <div className="form-grid">
                <Field label="Botón (opcional)" error={errors.actionLabel} hint="Texto del botón">
                  <input className="input" value={form.actionLabel} onChange={set('actionLabel')} placeholder="Ver detalles" />
                </Field>
                <Field label="Enlace del botón" error={errors.actionUrl}>
                  <input className="input" value={form.actionUrl} onChange={set('actionUrl')} placeholder="https://…" />
                </Field>
              </div>
              <div className="form-actions">
                <button type="button" className="btn" onClick={showPreview} disabled={busy === 'preview'}>
                  {busy === 'preview' ? <Spinner /> : <Eye size={16} />} Vista previa
                </button>
                <button className="btn btn-primary" disabled={sending || !status.configured}>
                  {sending ? <Spinner /> : <Send size={16} />} Enviar
                </button>
              </div>
            </form>
          </Card>
        ) : (
          <Card title="Redactar correo">
            <p className="text-muted">Tu rol no permite enviar correos desde el panel. Puedes consultar el historial de envíos.</p>
          </Card>
        )}

        <div className="stack">
          <SmtpCard
            status={status}
            busy={busy === 'verify'}
            onVerify={can('settings.email') ? () => run('verify', () => api.post('/email/verify'), 'Conexión SMTP correcta') : null}
          />
          <Card title="Destinatarios predeterminados" actions={can('settings.email') && <Link to="/settings/email" className="link">Gestionar</Link>}>
            {status.defaultRecipients.length ? (
              <ul className="chips">{status.defaultRecipients.map((r) => <li key={r} className="chip"><span className="chip-avatar">{r[0].toUpperCase()}</span><span className="chip-text">{r}</span></li>)}</ul>
            ) : <p className="text-muted text-sm">Aún no hay destinatarios. Agrégalos en Configuración → Correo.</p>}
          </Card>
        </div>
      </div>

      <section className="card table-card">
        <header className="card-header"><h2>Historial de envíos</h2></header>
        {!log.data ? <Loading /> : log.data.length === 0 ? (
          <EmptyState icon={Mail} title="Aún no se han enviado correos" />
        ) : (
          <div className="table-wrap">
            <table className="table table-fixed">
              <thead>
                <tr><th className="col-next">Fecha</th><th className="col-uptime">Tipo</th><th>Asunto</th><th className="hide-md">Destinatarios</th><th className="col-checked">Estado</th></tr>
              </thead>
              <tbody>
                {log.data.map((l) => (
                  <tr key={l.id}>
                    <td className="text-sm nowrap">{formatDateTime(l.sentAt)}</td>
                    <td className="text-sm">{KIND[l.kind]}</td>
                    <td>
                      <div className="truncate" title={l.subject}>{l.subject}</div>
                      {l.error && <div className="text-sm field-error truncate" title={l.error}>{l.error}</div>}
                    </td>
                    <td className="hide-md text-sm truncate" title={l.recipients}>{l.recipients}</td>
                    <td>{l.status === 'sent' ? <StatusBadge status="up" label="Enviado" /> : <StatusBadge status="down" label="Fallido" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {preview && (
        <Modal title="Vista previa" size="lg" onClose={() => setPreview(null)}>
          <iframe className="email-preview" title="Vista previa del correo" srcDoc={preview} sandbox="" />
        </Modal>
      )}
    </>
  );
}
