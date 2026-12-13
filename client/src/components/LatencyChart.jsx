import { useMemo, useState } from 'react';
import { formatLatency, formatTime } from '../lib/format.js';

const W = 800;
const H = 180;
const PAD = { top: 12, right: 12, bottom: 24, left: 44 };

/** Gráfica SVG de latencia (últimas 24 h) con franjas rojas en los chequeos fallidos. */
export default function LatencyChart({ checks }) {
  const [hover, setHover] = useState(null);

  const model = useMemo(() => {
    if (!checks.length) return null;
    const t0 = checks[0].t;
    const t1 = Math.max(checks.at(-1).t, t0 + 60_000);
    const values = checks.map((c) => c.latency).filter((v) => v != null);
    const max = Math.max(50, ...values) * 1.15;
    const x = (t) => PAD.left + ((t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (v) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);

    // Segmentos continuos (se cortan cuando no hay latencia)
    const paths = [];
    let current = '';
    for (const c of checks) {
      if (c.latency == null) {
        if (current) paths.push(current);
        current = '';
      } else {
        current += `${current ? 'L' : 'M'}${x(c.t).toFixed(1)},${y(c.latency).toFixed(1)}`;
      }
    }
    if (current) paths.push(current);

    const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
    const timeTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => t0 + (t1 - t0) * f);
    return { x, y, paths, ticks, timeTicks, hasLatency: values.length > 0 };
  }, [checks]);

  if (!model) return <div className="chart-empty text-muted">Sin datos en las últimas 24 h</div>;

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = null;
    for (const c of checks) if (!best || Math.abs(model.x(c.t) - px) < Math.abs(model.x(best.t) - px)) best = c;
    setHover(best);
  };

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {model.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={model.y(v)} y2={model.y(v)} className="chart-grid" />
            <text x={PAD.left - 6} y={model.y(v) + 4} textAnchor="end" className="chart-label">{v}</text>
          </g>
        ))}
        {model.timeTicks.map((t) => (
          <text key={t} x={model.x(t)} y={H - 6} textAnchor="middle" className="chart-label">{formatTime(t)}</text>
        ))}
        {checks.filter((c) => c.status === 'down').map((c) => (
          <line key={c.t} x1={model.x(c.t)} x2={model.x(c.t)} y1={PAD.top} y2={H - PAD.bottom} className="chart-down" />
        ))}
        {model.paths.map((d, i) => <path key={i} d={d} className="chart-line" />)}
        {hover && (
          <line x1={model.x(hover.t)} x2={model.x(hover.t)} y1={PAD.top} y2={H - PAD.bottom} className="chart-cursor" />
        )}
      </svg>
      {hover && (
        <div className="chart-tooltip">
          <strong>{formatTime(hover.t)}</strong> · {hover.status === 'up' ? 'OK' : hover.status === 'down' ? 'Fallo' : 'Pendiente'}
          {hover.latency != null && ` · ${formatLatency(hover.latency)}`}
        </div>
      )}
      {!model.hasLatency && <div className="chart-note text-muted text-sm">Este tipo de servicio no mide latencia.</div>}
    </div>
  );
}
