import { useEffect, useRef, useState } from 'react';
import { PlugZap, Plus, RotateCcw, Save, Send, X } from 'lucide-react';
import { api } from '../../api/client.js';
import { Card, Field, Segmented, Spinner, StatusBadge } from '../../components/ui.jsx';
import { useAction } from '../../hooks/useResource.js';

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

const SAMPLES = {
  alert: { title: 'Orquestador API está caído', level: 'error', badge: 'Servicio caído', actionLabel: 'Ver servicio', actionUrl: 'https://panel.tudominio.com/services/2', text: 'Motivo: ECONNREFUSED\nSe reinició automáticamente el contenedor "central_api".' },
  report: { title: 'Reporte de estado: todo operativo', level: 'success', badge: 'Reporte de estado', actionLabel: 'Abrir el panel', actionUrl: 'https://panel.tudominio.com', text: 'Servicios: 6 operativos, 0 caídos, 0 pendientes\nDisponibilidad media 24 h: 99.98%\n\nContenedores: 11/11 en ejecución' },
  code: { title: 'Código de acceso', level: 'info', badge: 'Seguridad', code: '482915', text: 'Hola Andrés,\n\nUsa este código para terminar de iniciar sesión. Vence en 10 minutos.\n\nSi no fuiste tú, cambia tu contraseña de inmediato.' },
  manual: { title: 'Mantenimiento programado', level: 'warning', actionLabel: 'Ver estado', actionUrl: 'https://bgyato.com', text: 'Hola,\n\nEl sábado a las 22:00 reiniciaremos los servicios durante unos 15 minutos.\n\nGracias por tu paciencia.' },
};

/** Lista de destinatarios: se agregan de a uno y se guardan al instante. */
export function RecipientsEditor({ recipients, onChange, feedback }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const { busy, run } = useAction(feedback);

  async function save(next, message) {
    const r = await run('save', () => api.put('/settings/email/recipients', { defaultRecipients: next }), message);
    if (r) onChange(r);
  }

  function add(e) {
    e?.preventDefault();
    const email = value.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL_RE.test(email)) return setError('Correo inválido');
    if (recipients.includes(email)) return setError('Ya está en la lista');
    setError('');
    setValue('');
    save([...recipients, email], `${email} agregado`);
  }

  return (
    <Card title="Destinatarios predeterminados">
      <p className="text-muted text-sm">
        Reciben los reportes y alertas de los canales de correo sin destinatarios propios, y se ofrecen al redactar un correo.
      </p>
      <form className="input-group" onSubmit={add} noValidate>
        <input
          className={`input ${error ? 'input-error' : ''}`}
          type="email"
          placeholder="persona@dominio.com"
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(''); }}
        />
        <button className="btn" disabled={busy === 'save' || !value.trim()}>{busy === 'save' ? <Spinner /> : <Plus size={16} />} Agregar</button>
      </form>
      {error && <span className="field-error">{error}</span>}
      {recipients.length === 0 ? (
        <p className="text-muted text-sm">Aún no hay destinatarios.</p>
      ) : (
        <ul className="chips">
          {recipients.map((r) => (
            <li key={r} className="chip">
              <span className="chip-avatar">{r[0].toUpperCase()}</span>
              <span className="chip-text">{r}</span>
              <button className="chip-remove" aria-label={`Quitar ${r}`} onClick={() => save(recipients.filter((x) => x !== r), `${r} eliminado`)}>
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Editor de la plantilla con vista previa en vivo (sin guardar hasta confirmar). */
export function TemplateEditor({ template, defaultTemplate, builtinHtml, variables, onSaved, feedback }) {
  const [form, setForm] = useState(template);
  const [errors, setErrors] = useState({});
  const [sample, setSample] = useState('alert');
  const [html, setHtml] = useState('');
  const [saving, setSaving] = useState(false);
  const timer = useRef(null);
  const editorRef = useRef(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(template);

  useEffect(() => setForm(template), [template]);

  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const r = await api.post('/email/preview', { ...SAMPLES[sample], template: { ...form, logoUrl: form.logoUrl || null } });
        setHtml(r.html);
      } catch { /* la vista previa es best-effort */ }
    }, 350);
    return () => clearTimeout(timer.current);
  }, [form, sample]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));

  function insertVariable(token) {
    const el = editorRef.current;
    if (!el) return navigator.clipboard?.writeText(token);
    const { selectionStart: a, selectionEnd: b, value } = el;
    const next = value.slice(0, a) + token + value.slice(b);
    setForm((f) => ({ ...f, customHtml: next }));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + token.length, a + token.length); });
  }

  function onEditorKey(e) {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    insertVariable('  ');
  }

  function switchMode(mode) {
    setForm((f) => ({ ...f, mode, customHtml: mode === 'custom' && !f.customHtml ? builtinHtml : f.customHtml }));
  }

  async function loadBuiltin() {
    const ok = !form.customHtml || await feedback.confirm({ title: 'Reemplazar HTML', message: 'Se reemplazará tu HTML por el diseño predefinido.', confirmLabel: 'Reemplazar' });
    if (ok) setForm((f) => ({ ...f, customHtml: builtinHtml }));
  }

  async function save() {
    setSaving(true);
    setErrors({});
    try {
      onSaved(await api.put('/settings/email/template', form));
      feedback.toast('Plantilla guardada');
    } catch (err) {
      setErrors(err.fields ?? {});
      feedback.toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    const ok = await feedback.confirm({ title: 'Restablecer plantilla', message: 'Se volverá al diseño predefinido con los valores de fábrica.', confirmLabel: 'Restablecer' });
    if (!ok) return;
    onSaved(await api.del('/settings/email/template'));
    feedback.toast('Plantilla restablecida');
  }

  const custom = form.mode === 'custom';

  return (
    <div className="stack">
      <div className="toolbar">
        <Segmented
          value={form.mode}
          onChange={switchMode}
          options={[{ value: 'builtin', label: 'Diseño predefinido' }, { value: 'custom', label: 'HTML personalizado' }]}
        />
        <div className="page-actions">
          {dirty && <span className="text-muted text-sm">Cambios sin guardar</span>}
          <button className="btn" onClick={reset}><RotateCcw size={16} /> Restablecer</button>
          <button className="btn btn-primary" onClick={save} disabled={!dirty || saving}>{saving ? <Spinner /> : <Save size={16} />} Guardar</button>
        </div>
      </div>

      <div className="template-editor">
        <div className="stack">
          <Card title="Identidad visual">
            <div className="form">
              <div className="form-grid">
                <Field label="Marca / encabezado" error={errors.brand} hint="Se muestra si no hay logo">
                  <input className="input" value={form.brand} onChange={set('brand')} placeholder={defaultTemplate.brand} />
                </Field>
                <Field label="Color de acento" error={errors.accentColor}>
                  <div className="input-group">
                    <input type="color" className="color-input" value={/^#[0-9a-f]{6}$/i.test(form.accentColor) ? form.accentColor : '#4f46e5'} onChange={set('accentColor')} />
                    <input className="input mono" value={form.accentColor} onChange={set('accentColor')} />
                  </div>
                </Field>
              </div>
              <Field label="URL del logo (opcional)" error={errors.logoUrl} hint="Imagen pública https; se muestra a 36 px de alto">
                <input className="input" value={form.logoUrl ?? ''} onChange={set('logoUrl')} placeholder="https://bgyato.com/logo.png" />
              </Field>
              <div className="form-grid">
                <Field label="Firma" error={errors.signature}>
                  <textarea className="input" rows={3} value={form.signature} onChange={set('signature')} placeholder={'Andrés\nbgyato.com'} />
                </Field>
                <Field label="Pie de página" error={errors.footer}>
                  <textarea className="input" rows={3} value={form.footer} onChange={set('footer')} placeholder="Recibes este correo porque…" />
                </Field>
              </div>
            </div>
          </Card>

          {custom && (
            <Card
              title="HTML de la plantilla"
              actions={<button className="btn btn-sm" onClick={loadBuiltin}><RotateCcw size={14} /> Partir del predefinido</button>}
            >
              {errors.customHtml && <div className="alert alert-error">{errors.customHtml}</div>}
              <textarea
                ref={editorRef}
                className="input code-editor"
                spellCheck={false}
                value={form.customHtml}
                onChange={set('customHtml')}
                onKeyDown={onEditorKey}
              />
              <div className="vars">
                <span className="text-muted text-sm">Variables (clic para insertar):</span>
                <div className="vars-list">
                  {variables.map(([token, label]) => (
                    <button key={token} type="button" className="var-chip" title={label} onClick={() => insertVariable(token)}>{token}</button>
                  ))}
                </div>
                <p className="field-hint">
                  <code>{'{{x}}'}</code> inserta texto escapado; <code>{'{{{x}}}'}</code> inserta HTML generado por el panel. Usa estilos en línea y tablas: los clientes de correo ignoran CSS externo y scripts.
                </p>
              </div>
            </Card>
          )}
        </div>

        <div className="template-preview">
          <div className="toolbar">
            <span className="text-muted text-sm">Vista previa</span>
            <Segmented
              value={sample}
              onChange={setSample}
              options={[
                { value: 'alert', label: 'Alerta' },
                { value: 'report', label: 'Reporte' },
                { value: 'code', label: 'Código' },
                { value: 'manual', label: 'Manual' },
              ]}
            />
          </div>
          <iframe className="email-preview" title="Vista previa de la plantilla" srcDoc={html} sandbox="" />
        </div>
      </div>
    </div>
  );
}

export function SmtpStatus({ feedback, account }) {
  const [status, setStatus] = useState(null);
  const [to, setTo] = useState(account.email ?? '');
  const { busy, run } = useAction(feedback);

  useEffect(() => { api.get('/email').then(setStatus).catch(() => {}); }, []);
  if (!status) return null;

  return (
    <Card
      title="Servidor SMTP"
      actions={status.configured && (
        <button className="btn btn-sm" onClick={() => run('verify', () => api.post('/email/verify'), 'Conexión SMTP correcta')} disabled={busy === 'verify'}>
          {busy === 'verify' ? <Spinner /> : <PlugZap size={14} />} Probar conexión
        </button>
      )}
    >
      {!status.configured ? (
        <div className="alert alert-warning">
          No configurado. Las credenciales SMTP se definen en el archivo <code>.env</code> del servidor (variables <code>SMTP_*</code>) por seguridad.
        </div>
      ) : (
        <>
          <dl className="kv">
            <dt>Estado</dt><dd><StatusBadge status="up" label="Configurado" /></dd>
            <dt>Servidor</dt><dd className="mono">{status.host}:{status.port} {status.secure ? '(SSL)' : '(STARTTLS)'}</dd>
            <dt>Remitente</dt><dd>{status.from}</dd>
          </dl>
          <form className="input-group" onSubmit={(e) => { e.preventDefault(); run('test', () => api.post('/email/test', { to }), `Correo de prueba enviado a ${to || 'tu correo'}`); }}>
            <input className="input" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Enviar prueba a…" />
            <button className="btn" disabled={busy === 'test'}>{busy === 'test' ? <Spinner /> : <Send size={16} />} Enviar prueba</button>
          </form>
        </>
      )}
    </Card>
  );
}
