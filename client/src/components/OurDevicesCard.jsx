import { Smartphone, TriangleAlert } from 'lucide-react';
import { Card, StatusBadge } from './ui.jsx';
import { formatDateTime, timeAgo } from '../lib/format.js';

export default function OurDevicesCard({ stats }) {
  if (!stats) {
    return (
      <Card title="OurDevices">
        <p className="text-muted">La integración de estadísticas no está configurada.</p>
      </Card>
    );
  }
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
