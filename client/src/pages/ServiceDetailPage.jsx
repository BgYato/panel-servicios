import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, Copy, ExternalLink, KeyRound, Pencil, RefreshCw, RotateCw, Trash2 } from 'lucide-react';
import { api } from '../api/client.js';
import LatencyChart from '../components/LatencyChart.jsx';
import { Card, EmptyState, ErrorState, Loading, PageHeader, Spinner, Stat, StatusBadge } from '../components/ui.jsx';
import { useFeedback } from '../context/FeedbackContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useResource } from '../hooks/useResource.js';
import { formatDateTime, formatDuration, formatLatency, formatUptime, timeAgo } from '../lib/format.js';
import ServiceFormModal from './ServiceFormModal.jsx';
import { effectiveStatus } from './ServicesPage.jsx';

export default function ServiceDetailPage() {
  const { can } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const feedback = useFeedback();
  const { busy, run } = useAction(feedback);
  const { data: s, error, loading, reload } = useResource(`/services/${id}`, { interval: 30_000 });
  const [editing, setEditing] = useState(false);

  if (loading && !s) return <Loading />;
  if (error && !s) return <ErrorState error={error} onRetry={reload} />;

  async function checkNow() {
    await run('check', () => api.post(`/services/${s.id}/check`), 'Chequeo realizado');
    reload();
  }

  async function restart() {
    const ok = await feedback.confirm({ title: 'Reiniciar contenedor', message: `Se reiniciará "${s.containerName}".`, confirmLabel: 'Reiniciar' });
    if (ok) await run('restart', () => api.post(`/services/${s.id}/restart`), `Contenedor ${s.containerName} reiniciado`);
  }

  async function remove() {
    const ok = await feedback.confirm({
      title: 'Eliminar servicio',
      message: `Se eliminará "${s.name}" y todo su historial. Esta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (ok && (await run('delete', () => api.del(`/services/${s.id}`), 'Servicio eliminado')) !== undefined) navigate('/services');
  }

  async function regenerate() {
    const ok = await feedback.confirm({
      title: 'Regenerar token',
      message: 'La URL actual dejará de funcionar. Tendrás que actualizarla en el script o cron que reporta.',
      confirmLabel: 'Regenerar',
      danger: true,
    });
    if (ok && (await run('token', () => api.post(`/services/${s.id}/regenerate-token`), 'Token regenerado')) !== undefined) reload();
  }

  const copy = (text) => navigator.clipboard?.writeText(text).then(() => feedback.toast('Copiado al portapapeles'));

  const target = s.type === 'http' ? `${s.method} ${s.url}` : s.type === 'tcp' ? `${s.host}:${s.port}` : 'Heartbeat';

  return (
    <>
      <PageHeader
        back={<Link to="/services" className="back-link"><ChevronLeft size={16} /> Servicios</Link>}
        title={<span className="title-with-badge">{s.name} <StatusBadge status={effectiveStatus(s)} /></span>}
        description={s.description || `${s.groupName} · ${target}`}
        actions={(
          <>
            {s.link && <a className="btn" href={s.link} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Abrir</a>}
            {can('services.check') && (
              <button className="btn" onClick={checkNow} disabled={busy === 'check'}>{busy === 'check' ? <Spinner /> : <RefreshCw size={16} />} Verificar</button>
            )}
            {s.containerName && can('containers.restart') && (
              <button className="btn" onClick={restart} disabled={busy === 'restart'}>{busy === 'restart' ? <Spinner /> : <RotateCw size={16} />} Reiniciar</button>
            )}
            {can('services.edit') && <button className="btn" onClick={() => setEditing(true)}><Pencil size={16} /> Editar</button>}
            {can('services.delete') && <button className="btn btn-danger-ghost" onClick={remove} title="Eliminar"><Trash2 size={16} /></button>}
          </>
        )}
      />

      <div className="stats-grid">
        <Stat label="Uptime 24 h" value={formatUptime(s.stats.day?.uptime)} hint={`${s.stats.day?.total ?? 0} chequeos`} />
        <Stat label="Uptime 7 días" value={formatUptime(s.stats.week?.uptime)} />
        <Stat label="Uptime 30 días" value={formatUptime(s.stats.month?.uptime)} />
        <Stat label="Latencia media 24 h" value={formatLatency(s.stats.day?.avgLatency)} hint={`Última: ${formatLatency(s.lastLatencyMs)}`} />
      </div>

      <Card title="Tiempo de respuesta (24 h)">
        <LatencyChart checks={s.checks} />
      </Card>

      {s.type === 'heartbeat' && s.heartbeatUrl && (
        <Card title="URL de reporte" actions={<button className="btn btn-sm" onClick={regenerate}><KeyRound size={14} /> Regenerar token</button>}>
          <p className="text-muted text-sm">Llama a esta URL (GET o POST) desde tu script o cron cada vez que termine correctamente:</p>
          <div className="code-row">
            <code className="code">{s.heartbeatUrl}</code>
            <button className="icon-btn" onClick={() => copy(s.heartbeatUrl)} title="Copiar"><Copy size={16} /></button>
          </div>
          <p className="text-muted text-sm">Ejemplo en cron:</p>
          <code className="code block">{`0 3 * * * /ruta/backup.sh && curl -fsS -m 10 "${s.heartbeatUrl}" > /dev/null`}</code>
        </Card>
      )}

      <div className="grid-2">
        <Card title="Configuración" padded={false}>
          <dl className="details">
            <dt>Estado actual</dt><dd>{s.lastMessage ?? '—'}</dd>
            <dt>Último chequeo</dt><dd>{formatDateTime(s.lastCheckedAt)}</dd>
            <dt>En este estado desde</dt><dd>{s.statusChangedAt ? `${formatDateTime(s.statusChangedAt)} (${timeAgo(s.statusChangedAt)})` : '—'}</dd>
            <dt>Tipo</dt><dd className="mono">{target}</dd>
            {s.expectedStatus && <><dt>Códigos esperados</dt><dd>{s.expectedStatus}</dd></>}
            {s.keyword && <><dt>Texto esperado</dt><dd className="mono">{s.keyword}</dd></>}
            <dt>Intervalo</dt><dd>cada {s.intervalSeconds}s · alerta tras {s.failureThreshold} fallo(s)</dd>
            {s.type === 'heartbeat' && <><dt>Silencio máximo</dt><dd>{s.maxSilenceSeconds}s · último reporte {timeAgo(s.lastBeatAt)}</dd></>}
            <dt>Contenedor</dt><dd>{s.containerName ? <><span className="mono">{s.containerName}</span>{s.autoRestart && ' · reinicio automático'}</> : '—'}</dd>
            <dt>Identificador</dt><dd className="mono">{s.slug}</dd>
          </dl>
        </Card>

        <Card title="Incidencias" padded={false}>
          {s.incidents.length === 0 ? (
            <EmptyState title="Sin incidencias registradas" />
          ) : (
            <table className="table">
              <thead><tr><th>Inicio</th><th>Duración</th><th>Causa</th></tr></thead>
              <tbody>
                {s.incidents.map((i) => (
                  <tr key={i.id}>
                    <td className="nowrap">{formatDateTime(i.startedAt)}</td>
                    <td className="nowrap">{i.resolvedAt ? formatDuration(i.resolvedAt - i.startedAt) : <StatusBadge status="down" label="En curso" />}</td>
                    <td className="text-muted text-sm">{i.cause}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {editing && (
        <ServiceFormModal
          service={s}
          onClose={() => setEditing(false)}
          onSaved={() => {
            feedback.toast('Cambios guardados');
            setEditing(false);
            reload();
          }}
        />
      )}
    </>
  );
}
