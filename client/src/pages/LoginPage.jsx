import { useEffect, useState } from 'react';
import { Activity, ChevronDown, CircleAlert, Fingerprint, LifeBuoy } from 'lucide-react';
import { api } from '../api/client.js';
import { Field, Spinner } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/** El panel inicia sesión con la cuenta bgyato; el acceso de emergencia es solo para cuando esta no responde. */
export default function LoginPage() {
  const { refresh } = useAuth();
  const params = new URLSearchParams(window.location.search);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(params.get('error') ?? '');
  const [redirecting, setRedirecting] = useState(false);
  const [showEmergency, setShowEmergency] = useState(false);
  const [form, setForm] = useState({ username: '', password: '' });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.get('/auth/info').then(setInfo).catch(() => setInfo({ appName: 'Panel de control', sso: { configured: false }, emergencyEnabled: false }));
  }, []);

  function sso() {
    setRedirecting(true);
    const next = window.location.pathname === '/login' ? '/' : window.location.pathname + window.location.search;
    window.location.assign(`/api/auth/login?next=${encodeURIComponent(next)}`);
  }

  async function emergency(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.post('/auth/emergency', form);
      await refresh();
      window.history.replaceState(null, '', '/');
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-logo brand-logo-lg"><Activity size={26} strokeWidth={2.4} /></div>
          <h1>{info?.appName ?? 'Panel de control'}</h1>
          <p className="text-muted">Inicia sesión con tu cuenta bgyato</p>
        </div>

        {error && <div className="alert alert-error"><CircleAlert size={16} /><span>{error}</span></div>}
        {params.has('logged_out') && !error && <div className="alert alert-success">Cerraste sesión correctamente.</div>}

        {info && !info.sso.configured && (
          <div className="alert alert-warning">El inicio de sesión con la cuenta bgyato no está configurado (variables <code>AUTH_*</code> del panel).</div>
        )}

        <button className="btn btn-primary btn-block btn-lg" onClick={sso} disabled={redirecting || !info?.sso.configured}>
          {redirecting ? <Spinner /> : <Fingerprint size={18} />} Continuar con cuenta bgyato
        </button>

        {info?.emergencyEnabled && (
          <div className="emergency">
            <button type="button" className="link-btn" onClick={() => setShowEmergency((v) => !v)} aria-expanded={showEmergency}>
              <LifeBuoy size={14} /> Acceso de emergencia <ChevronDown size={14} className={showEmergency ? 'rot' : ''} />
            </button>
            {showEmergency && (
              <form className="form" onSubmit={emergency}>
                <p className="text-muted text-sm">Úsalo solo si el servicio de cuentas no responde. Queda registrado en la actividad.</p>
                <Field label="Usuario">
                  <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="username" />
                </Field>
                <Field label="Contraseña">
                  <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />
                </Field>
                <button className="btn btn-block" disabled={loading}>{loading && <Spinner />} Entrar</button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
