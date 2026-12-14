import { Link } from 'react-router-dom';
import { Activity, Boxes, CalendarClock, CircleCheck, Server, Smartphone, TriangleAlert } from 'lucide-react';
import { Card, EmptyState, ErrorState, Loading, PageHeader, Stat, StatusBadge } from '../components/ui.jsx';
import { useResource } from '../hooks/useResource.js';
import { formatDateTime, formatDuration, formatUptime, timeAgo } from '../lib/format.js';

const RUN_STATUS = { success: ['up', 'Correcta'], failed: ['down', 'Fallida'], running: ['pending', 'En curso'] };

export default function OverviewPage() {
  const { data, error, loading, reload } = useResource('/overview', { interval: 15_000 });

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  const { services: s, docker, tasks, incidents, ourdevices } = data;
  const monitored = s ? s.total - s.paused : 0;

  return (
    <>
      <PageHeader title="Resumen" description="Estado general de tus servicios, contenedores y tareas." />

      <div className="stats-grid">
        {s && <Stat
          label="Servicios operativos"
          value={<>{s.up}<span className="stat-total">/{monitored}</span></>}
          hint={s.down ? `${s.down} caído(s)` : s.pending ? `${s.pending} pendiente(s)` : 'Todo en orden'}
          tone={s.down ? 'danger' : 'success'}
          icon={Server}
        />}
        {s && <Stat label="Disponibilidad 24 h" value={formatUptime(s.uptime24h)} hint="Promedio de servicios activos" icon={Activity} />}
        {docker && <Stat
          label="Contenedores"
          value={docker.available ? <>{docker.running}<span className="stat-total">/{docker.total}</span></> : '—'}
          hint={docker.available ? `${docker.total - docker.running} detenido(s)` : 'Docker no disponible'}
          tone={docker.available && docker.unhealthy.length ? 'warning' : undefined}
          icon={Boxes}
        />}
        {tasks && <Stat label="Tareas activas" value={tasks.enabled} hint={`${tasks.total} en total`} icon={CalendarClock} />}
      </div>

      {!s ? null : s.downList.length > 0 ? (
        <div className="alert alert-error alert-block">
          <TriangleAlert size={18} />
          <div>
            <strong>{s.downList.length} servicio(s) caído(s)</strong>
            <ul className="plain-list">
              {s.downList.map((d) => (
                <li key={d.id}>
                  <Link to={`/services/${d.id}`}>{d.name}</Link> — {d.message} · desde {timeAgo(d.since)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : monitored > 0 && (
        <div className="alert alert-success"><CircleCheck size={18} /> Todos los servicios monitoreados responden correctamente.</div>
      )}

      <div className="grid-2">
        {s && <Card title="Incidencias recientes" actions={<Link to="/services" className="link">Ver servicios</Link>} padded={false}>
          {incidents.length === 0 ? (
            <EmptyState title="Sin incidencias" description="Aquí aparecerán las caídas detectadas." />
          ) : (
            <table className="table">
              <thead><tr><th>Servicio</th><th>Inicio</th><th>Duración</th><th>Estado</th></tr></thead>
              <tbody>
                {incidents.map((i) => (
                  <tr key={i.id}>
                    <td><Link to={`/services/${i.serviceId}`} className="link-strong">{i.serviceName}</Link><div className="text-muted text-sm truncate">{i.cause}</div></td>
                    <td className="nowrap">{formatDateTime(i.startedAt)}</td>
                    <td className="nowrap">{formatDuration((i.resolvedAt ?? Date.now()) - i.startedAt)}</td>
                    <td>{i.resolvedAt ? <StatusBadge status="up" label="Resuelta" /> : <StatusBadge status="down" label="Abierta" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>}

        <div className="stack">
          {ourdevices && <OurDevicesCard stats={ourdevices} />}

          {tasks && <><Card title="Próximas tareas" actions={<Link to="/tasks" className="link">Ver tareas</Link>} padded={false}>
            {tasks.upcoming.length === 0 ? (
              <EmptyState title="Sin tareas programadas" />
            ) : (
              <ul className="list">
                {tasks.upcoming.map((t) => (
                  <li key={t.id}>
                    <span>{t.name}</span>
                    <span className="text-muted text-sm" title={formatDateTime(t.nextRunAt)}>{timeAgo(t.nextRunAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Últimas ejecuciones" padded={false}>
            {tasks.recentRuns.length === 0 ? (
              <EmptyState title="Aún no hay ejecuciones" />
            ) : (
              <ul className="list">
                {tasks.recentRuns.map((r) => (
                  <li key={r.id}>
                    <span>
                      {r.taskName}
                      <span className="text-muted text-sm"> · {timeAgo(r.startedAt)}{r.trigger === 'manual' ? ' · manual' : ''}</span>
                    </span>
                    <StatusBadge status={RUN_STATUS[r.status][0]} label={RUN_STATUS[r.status][1]} />
                  </li>
                ))}
              </ul>
            )}
          </Card></>}

          {docker?.available && (docker.stopped.length > 0 || docker.unhealthy.length > 0) && (
            <Card title="Contenedores que requieren atención" actions={<Link to="/containers" className="link">Gestionar</Link>}>
              {docker.unhealthy.length > 0 && <p><strong>No saludables:</strong> {docker.unhealthy.join(', ')}</p>}
              {docker.stopped.length > 0 && <p className="text-muted"><strong>Detenidos:</strong> {docker.stopped.join(', ')}</p>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function OurDevicesCard({ stats }) {
  if (!stats.available) {
    return (
      <Card title="OurDevices">
        <div className="alert alert-error"><TriangleAlert size={18} /> Sin datos: {stats.error}</div>
      </Card>
    );
  }
  const d = stats.devices ?? {};
  const types = Object.entries(d.byType ?? {});
  return (
    <Card title="OurDevices" actions={<Smartphone size={18} className="text-muted" />} padded={false}>
      <ul className="list">
        <li><span>Dispositivos en línea</span><strong>{d.online ?? 0}<span className="text-muted"> / {d.total ?? 0}</span></strong></li>
        <li><span>En segundo plano (móvil)</span><span>{d.background ?? 0}</span></li>
        <li><span>Reportaron en la última hora</span><span>{d.reportedLastHour ?? 0}</span></li>
        <li><span>Reportaron en 24 h</span><span>{d.reportedLast24h ?? 0}</span></li>
        <li>
          <span>Batería baja (sin cargar)</span>
          {d.lowBattery ? <StatusBadge status="pending" label={String(d.lowBattery)} /> : <span>0</span>}
        </li>
        <li>
          <span>Último reporte</span>
          <span className="text-muted text-sm" title={formatDateTime(stats.lastReportAt)}>{stats.lastReportAt ? timeAgo(stats.lastReportAt) : 'Nunca'}</span>
        </li>
        <li><span>Usuarios</span><span>{stats.users ?? 0}</span></li>
        {types.length > 0 && (
          <li><span>Por tipo</span><span className="text-muted text-sm">{types.map(([name, n]) => `${name}: ${n}`).join(' · ')}</span></li>
        )}
      </ul>
    </Card>
  );
}
