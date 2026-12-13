import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Pencil, Plus, RefreshCw, RotateCw, Search, Server, Trash2 } from 'lucide-react';
import { api } from '../api/client.js';
import { EmptyState, ErrorState, Loading, PageHeader, Spinner, StatusBadge, UptimeBars } from '../components/ui.jsx';
import { useFeedback } from '../context/FeedbackContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useResource } from '../hooks/useResource.js';
import { formatDuration, formatLatency, formatUptime, timeAgo } from '../lib/format.js';
import ServiceFormModal from './ServiceFormModal.jsx';

const TYPE_LABEL = { http: 'HTTP', tcp: 'TCP', heartbeat: 'Heartbeat' };
const FILTERS = [
  ['all', 'Todos'],
  ['up', 'Operativos'],
  ['down', 'Caídos'],
  ['pending', 'Pendientes'],
  ['paused', 'Pausados'],
];

const target = (s) => (s.type === 'http' ? s.url : s.type === 'tcp' ? `${s.host}:${s.port}` : `reporte cada ≤ ${formatDuration(s.maxSilenceSeconds * 1000)}`);
export const effectiveStatus = (s) => (s.enabled ? s.status : 'paused');

export default function ServicesPage() {
  const { can } = useAuth();
  const feedback = useFeedback();
  const { busy, run } = useAction(feedback);
  const { data, error, loading, reload } = useResource('/services', { interval: 15_000 });
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | service

  const services = data ?? [];
  const groups = useMemo(() => [...new Set(services.map((s) => s.groupName))].sort(), [services]);

  const counts = useMemo(() => {
    const c = { all: services.length, up: 0, down: 0, pending: 0, paused: 0 };
    for (const s of services) c[effectiveStatus(s)]++;
    return c;
  }, [services]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const s of services) {
      if (filter !== 'all' && effectiveStatus(s) !== filter) continue;
      if (q && !`${s.name} ${s.slug} ${s.groupName} ${target(s)}`.toLowerCase().includes(q)) continue;
      if (!map.has(s.groupName)) map.set(s.groupName, []);
      map.get(s.groupName).push(s);
    }
    return [...map.entries()];
  }, [services, filter, query]);

  async function remove(s) {
    const ok = await feedback.confirm({
      title: 'Eliminar servicio',
      message: `Se eliminará "${s.name}" junto con todo su historial de chequeos e incidencias. Esta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (ok && (await run(`del-${s.id}`, () => api.del(`/services/${s.id}`), 'Servicio eliminado')) !== undefined) reload();
  }

  async function restart(s) {
    const ok = await feedback.confirm({
      title: 'Reiniciar contenedor',
      message: `Se reiniciará el contenedor "${s.containerName}" vinculado a ${s.name}.`,
      confirmLabel: 'Reiniciar',
    });
    if (ok) await run(`restart-${s.id}`, () => api.post(`/services/${s.id}/restart`), `Contenedor ${s.containerName} reiniciado`);
  }

  async function checkNow(s) {
    await run(`check-${s.id}`, () => api.post(`/services/${s.id}/check`));
    reload();
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="Servicios"
        description="Endpoints, puertos y procesos monitoreados."
        actions={can('services.create') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} /> Nuevo servicio</button>}
      />

      {services.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Server}
            title="Aún no hay servicios"
            description={can('services.create') ? 'Registra tu primer servicio para empezar a monitorearlo.' : 'Un administrador debe registrar los servicios.'}
            action={can('services.create') && <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} /> Nuevo servicio</button>}
          />
        </div>
      ) : (
        <>
          <div className="toolbar">
            <div className="tabs">
              {FILTERS.map(([key, label]) => (
                <button key={key} className={`tab ${filter === key ? 'active' : ''}`} onClick={() => setFilter(key)}>
                  {label} <span className="tab-count">{counts[key]}</span>
                </button>
              ))}
            </div>
            <div className="search">
              <Search size={16} />
              <input className="input" placeholder="Buscar…" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>

          {grouped.length === 0 && <div className="card"><EmptyState title="Sin resultados" description="Ningún servicio coincide con el filtro." /></div>}

          {grouped.map(([group, items]) => (
            <section key={group} className="card table-card">
              <header className="card-header"><h2>{group}</h2><span className="text-muted text-sm">{items.length}</span></header>
              <div className="table-wrap">
                <table className="table table-hover table-fixed">
                  <thead>
                    <tr>
                      <th>Servicio</th>
                      <th className="hide-md col-history">Últimos chequeos</th>
                      <th className="num col-uptime">Uptime 24 h</th>
                      <th className="num hide-sm col-latency">Latencia</th>
                      <th className="hide-sm col-checked">Verificado</th>
                      <th className="actions-col col-actions-5 hide-sm" />
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <div className="cell-main">
                            <StatusBadge status={effectiveStatus(s)} />
                            <div className="min-w-0">
                              <Link to={`/services/${s.id}`} className="link-strong">{s.name}</Link>
                              <div className="text-muted text-sm truncate mono" title={target(s)}>
                                <span className="tag">{TYPE_LABEL[s.type]}</span> {target(s)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="hide-md"><UptimeBars history={s.history} slots={30} /></td>
                        <td className="num">{formatUptime(s.uptime24h)}</td>
                        <td className="num hide-sm">{formatLatency(s.lastLatencyMs)}</td>
                        <td className="hide-sm nowrap text-muted" title={s.lastMessage ?? ''}>{timeAgo(s.lastCheckedAt)}</td>
                        <td className="actions-col hide-sm">
                          <div className="row-actions">
                            {s.link && <a className="icon-btn" href={s.link} target="_blank" rel="noreferrer" title="Abrir"><ExternalLink size={16} /></a>}
                            {can('services.check') && (
                              <button className="icon-btn" title="Verificar ahora" onClick={() => checkNow(s)} disabled={busy === `check-${s.id}`}>
                                {busy === `check-${s.id}` ? <Spinner /> : <RefreshCw size={16} />}
                              </button>
                            )}
                            {s.containerName && can('containers.restart') && (
                              <button className="icon-btn" title={`Reiniciar ${s.containerName}`} onClick={() => restart(s)} disabled={busy === `restart-${s.id}`}>
                                {busy === `restart-${s.id}` ? <Spinner /> : <RotateCw size={16} />}
                              </button>
                            )}
                            {can('services.edit') && <button className="icon-btn" title="Editar" onClick={() => setEditing(s)}><Pencil size={16} /></button>}
                            {can('services.delete') && <button className="icon-btn icon-btn-danger" title="Eliminar" onClick={() => remove(s)}><Trash2 size={16} /></button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </>
      )}

      {editing && (
        <ServiceFormModal
          service={editing === 'new' ? null : editing}
          groups={groups}
          onClose={() => setEditing(null)}
          onSaved={() => {
            feedback.toast(editing === 'new' ? 'Servicio creado' : 'Cambios guardados');
            setEditing(null);
            reload();
          }}
        />
      )}
    </>
  );
}
