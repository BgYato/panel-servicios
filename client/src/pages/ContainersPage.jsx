import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boxes, FileText, Hammer, Play, RefreshCw, RotateCw, Search, Square, Trash2 } from 'lucide-react';
import { api } from '../api/client.js';
import Modal from '../components/Modal.jsx';
import { Card, EmptyState, ErrorState, Loading, PageHeader, Spinner, StatusBadge } from '../components/ui.jsx';
import { useFeedback } from '../context/FeedbackContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useResource } from '../hooks/useResource.js';

const STATE = {
  running: ['up', 'En ejecución'],
  exited: ['down', 'Detenido'],
  dead: ['down', 'Muerto'],
  created: ['pending', 'Creado'],
  paused: ['paused', 'Pausado'],
  restarting: ['pending', 'Reiniciando'],
};

function LogsModal({ name, onClose }) {
  const [tail, setTail] = useState(200);
  const [logs, setLogs] = useState(null);
  const [error, setError] = useState(null);
  const ref = useRef(null);

  const load = useCallback(async () => {
    try {
      const { logs: text } = await api.get(`/docker/containers/${encodeURIComponent(name)}/logs?tail=${tail}`);
      setLogs(text);
      setError(null);
      requestAnimationFrame(() => ref.current && (ref.current.scrollTop = ref.current.scrollHeight));
    } catch (err) {
      setError(err);
    }
  }, [name, tail]);

  useEffect(() => { load(); }, [load]);

  return (
    <Modal
      title={`Logs · ${name}`}
      size="xl"
      onClose={onClose}
      footer={(
        <>
          <select className="input input-sm w-auto" value={tail} onChange={(e) => setTail(Number(e.target.value))}>
            {[100, 200, 500, 1000, 2000].map((n) => <option key={n} value={n}>Últimas {n} líneas</option>)}
          </select>
          <button className="btn" onClick={load}><RefreshCw size={16} /> Actualizar</button>
        </>
      )}
    >
      {error ? <ErrorState error={error} onRetry={load} /> : logs == null ? <Loading /> : (
        <pre ref={ref} className="logs">{logs || 'Sin salida.'}</pre>
      )}
    </Modal>
  );
}

export default function ContainersPage() {
  const { can } = useAuth();
  const feedback = useFeedback();
  const { busy, run } = useAction(feedback);
  const { data, error, loading, reload } = useResource('/docker', { interval: 10_000 });
  const [query, setQuery] = useState('');
  const [logsFor, setLogsFor] = useState(null);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const c of data?.containers ?? []) {
      if (q && !`${c.name} ${c.image} ${c.project ?? ''}`.toLowerCase().includes(q)) continue;
      const key = c.project ?? 'Sin proyecto compose';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(c);
    }
    return [...map.entries()];
  }, [data, query]);

  async function action(c, act) {
    const labels = { start: 'Iniciar', stop: 'Detener', restart: 'Reiniciar' };
    if (act !== 'start') {
      const ok = await feedback.confirm({
        title: `${labels[act]} contenedor`,
        message: `¿${labels[act]} "${c.name}"?${act === 'stop' ? ' Los servicios que dependan de él dejarán de responder.' : ''}`,
        confirmLabel: labels[act],
        danger: act === 'stop',
      });
      if (!ok) return;
    }
    const done = { start: 'iniciado', stop: 'detenido', restart: 'reiniciado' }[act];
    await run(`${c.name}-${act}`, () => api.post(`/docker/containers/${encodeURIComponent(c.name)}/${act}`), `${c.name} ${done}`);
    reload();
  }

  async function removeContainer(c) {
    const ok = await feedback.confirm({
      title: 'Eliminar contenedor',
      message: `Se eliminará "${c.name}" (${c.image}). Sus volúmenes con nombre se conservan, pero el contenedor no se puede recuperar.`,
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    await run(`${c.name}-remove`, () => api.del(`/docker/containers/${encodeURIComponent(c.name)}`), `${c.name} eliminado`);
    reload();
  }

  async function rebuildContainer(c) {
    const ok = await feedback.confirm({
      title: 'Reconstruir contenedor',
      message: `Se hará pull de "${c.image}", se detendrá y recreará "${c.name}" con la nueva imagen. El contenedor quedará inactivo unos segundos.`,
      confirmLabel: 'Reconstruir',
      danger: false,
    });
    if (!ok) return;
    await run(
      `${c.name}-rebuild`,
      () => api.post(`/docker/containers/${encodeURIComponent(c.name)}/rebuild`),
      `${c.name} reconstruido`,
    );
    reload();
  }

  async function restartProject(projectName, items) {
    const targets = items.filter((c) => !c.isSelf);
    const ok = await feedback.confirm({
      title: `Reiniciar proyecto "${projectName}"`,
      message: `Se reiniciarán los ${targets.length} contenedores de este proyecto (${targets.map((c) => c.name).join(', ')}).`,
      confirmLabel: 'Reiniciar todos',
      danger: false,
    });
    if (!ok) return;

    await run(`project-${projectName}-restart`, async () => {
      for (const c of targets) {
        await api.post(`/docker/containers/${encodeURIComponent(c.name)}/restart`).catch((err) => {
          console.warn(`Error al reiniciar ${c.name}:`, err);
        });
      }
    }, `Proyecto ${projectName} reiniciado`);
    reload();
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  if (!data.available) {
    return (
      <>
        <PageHeader title="Contenedores" description="Gestión de contenedores Docker del servidor." />
        <Card>
          <EmptyState
            icon={Boxes}
            title="Docker no está disponible"
            description={`No se pudo conectar a ${data.host} (${data.error}). En producción, el panel se conecta a través del servicio docker-proxy definido en docker-compose.yml.`}
            action={<button className="btn" onClick={reload}><RefreshCw size={16} /> Reintentar</button>}
          />
        </Card>
      </>
    );
  }

  const running = data.containers.filter((c) => c.state === 'running').length;

  return (
    <>
      <PageHeader
        title="Contenedores"
        description={`Docker ${data.version} · ${running} de ${data.containers.length} en ejecución`}
        actions={(
          <div className="search">
            <Search size={16} />
            <input className="input" placeholder="Buscar contenedor…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
      />

      {groups.length === 0 && <Card><EmptyState title="No hay contenedores" /></Card>}

      {groups.map(([project, items]) => {
        const isProjectBusy = busy === `project-${project}-restart`;
        return (
          <section key={project} className="card table-card">
            <header className="card-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h2>{project}</h2>
                <span className="text-muted text-sm">{items.length}</span>
              </div>
              {can('containers.restart') && (
                <button
                  className="btn btn-sm"
                  title={`Reiniciar los contenedores de ${project}`}
                  onClick={() => restartProject(project, items)}
                  disabled={isProjectBusy}
                >
                  {isProjectBusy ? <Spinner /> : <RotateCw size={14} />}
                  <span>Reiniciar todo</span>
                </button>
              )}
            </header>
            <div className="table-wrap">
              <table className="table table-hover table-fixed">
                <thead>
                  <tr><th>Contenedor</th><th className="hide-md col-image">Imagen</th><th className="hide-sm col-state">Estado</th><th className="hide-md col-ports">Puertos</th><th className="actions-col col-actions-4" /></tr>
                </thead>
              <tbody>
                {items.map((c) => {
                  const [tone, label] = STATE[c.state] ?? ['pending', c.state];
                  const isBusy = (a) => busy === `${c.name}-${a}`;
                  return (
                    <tr key={c.id}>
                      <td>
                        <div className="cell-main">
                          <StatusBadge status={c.health === 'unhealthy' ? 'down' : tone} label={c.health === 'unhealthy' ? 'No saludable' : label} />
                          <div className="min-w-0">
                            <span className="link-strong">{c.name}</span>
                            {c.isSelf && <span className="tag tag-accent">este panel</span>}
                            <div className="text-muted text-sm mono">{c.id}</div>
                          </div>
                        </div>
                      </td>
                      <td className="hide-md mono text-sm nowrap" title={c.image}>{c.image}</td>
                      <td className="hide-sm text-muted text-sm nowrap" title={c.status}>{c.status}</td>
                      <td className="hide-md text-sm mono">{c.ports.join(', ') || '—'}</td>
                      <td className="actions-col">
                        <div className="row-actions">
                          {can('containers.logs') && <button className="icon-btn" title="Ver logs" onClick={() => setLogsFor(c.name)}><FileText size={16} /></button>}
                          {can('containers.rebuild') && data.allowRebuild && !c.isSelf && (
                            <button
                              className="icon-btn"
                              title="Reconstruir (pull + recrear)"
                              onClick={() => rebuildContainer(c)}
                              disabled={isBusy('rebuild')}
                            >
                              {isBusy('rebuild') ? <Spinner /> : <Hammer size={16} />}
                            </button>
                          )}
                          {c.state === 'running' ? (
                            <>
                              {can('containers.restart') && (
                                <button className="icon-btn" title="Reiniciar" onClick={() => action(c, 'restart')} disabled={isBusy('restart')}>
                                  {isBusy('restart') ? <Spinner /> : <RotateCw size={16} />}
                                </button>
                              )}
                              {can('containers.stop') && !c.isSelf && (
                                <button className="icon-btn icon-btn-danger" title="Detener" onClick={() => action(c, 'stop')} disabled={isBusy('stop')}>
                                  {isBusy('stop') ? <Spinner /> : <Square size={16} />}
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              {can('containers.start') && (
                                <button className="icon-btn" title="Iniciar" onClick={() => action(c, 'start')} disabled={isBusy('start')}>
                                  {isBusy('start') ? <Spinner /> : <Play size={16} />}
                                </button>
                              )}
                              {can('containers.remove') && data.allowRemove && !c.isSelf && (
                                <button className="icon-btn icon-btn-danger" title="Eliminar contenedor" onClick={() => removeContainer(c)} disabled={isBusy('remove')}>
                                  {isBusy('remove') ? <Spinner /> : <Trash2 size={16} />}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      );
    })}

      {logsFor && <LogsModal name={logsFor} onClose={() => setLogsFor(null)} />}
    </>
  );
}
