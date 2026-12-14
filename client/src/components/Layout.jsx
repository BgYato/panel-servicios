import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Bell, Boxes, CalendarClock, ChevronDown, LayoutDashboard, LogOut, Mail, Menu,
  Activity, ScrollText, Server, Settings, Smartphone,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

// Los roles son dinámicos (tabla roles): la visibilidad la deciden los permisos
const ALL = { includes: () => true };

/** Estructura del menú. `perm` (si existe) es el permiso necesario para ver la entrada. */
const SECTIONS = [
  {
    items: [{ to: '/', label: 'Resumen', icon: LayoutDashboard, end: true, roles: ALL, perm: 'overview.view' }],
  },
  {
    title: 'Monitoreo',
    items: [
      { to: '/services', label: 'Servicios', icon: Server, roles: ALL, perm: 'services.view' },
      { to: '/ourdevices', label: 'OurDevices', icon: Smartphone, roles: ALL, perm: 'overview.view' },
      { to: '/containers', label: 'Contenedores', icon: Boxes, roles: ALL, perm: 'containers.view' },
    ],
  },
  {
    title: 'Automatización',
    items: [
      { to: '/tasks', label: 'Tareas programadas', icon: CalendarClock, roles: ALL, perm: 'tasks.view' },
      { to: '/notifications', label: 'Notificaciones', icon: Bell, roles: ALL, perm: 'notifications.view' },
      { to: '/mail', label: 'Correo', icon: Mail, roles: ALL, perm: 'mail.view' },
    ],
  },
  {
    title: 'Sistema',
    items: [
      { to: '/activity', label: 'Actividad', icon: ScrollText, roles: ALL, perm: 'activity.view' },
      {
        to: '/settings',
        label: 'Configuración',
        icon: Settings,
        roles: ALL,
        children: [
          { to: '/settings/general', label: 'General', roles: ALL, perm: 'settings.general' },
          { to: '/settings/email', label: 'Correo y SMTP', roles: ALL, perm: 'settings.email' },
          { to: '/settings/templates', label: 'Plantillas', roles: ALL, perm: 'settings.templates' },
          { to: '/settings/roles', label: 'Roles y permisos', roles: ALL, perm: 'roles.manage' },
        ],
      },
    ],
  },
];

export function visibleSections(role, can = () => true) {
  return SECTIONS
    .map((s) => ({
      ...s,
      items: s.items
        .filter((i) => i.roles.includes(role) && (!i.perm || can(i.perm)))
        .map((i) => (i.children ? { ...i, children: i.children.filter((c) => c.roles.includes(role) && (!c.perm || can(c.perm))) } : i))
        .filter((i) => !i.children || i.children.length > 0),
    }))
    .filter((s) => s.items.length);
}

function NavGroup({ item, onNavigate }) {
  const location = useLocation();
  const inside = location.pathname.startsWith(item.to);
  const [open, setOpen] = useState(inside);
  useEffect(() => { if (inside) setOpen(true); }, [inside]);
  const Icon = item.icon;

  return (
    <div className={`nav-group ${open ? 'open' : ''}`}>
      <button type="button" className={`nav-link ${inside ? 'active-parent' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Icon size={18} />
        <span>{item.label}</span>
        <ChevronDown size={16} className="nav-chevron" />
      </button>
      {open && (
        <div className="nav-children">
          {item.children.map((c) => (
            <NavLink key={c.to} to={c.to} className="nav-sublink" onClick={onNavigate}>{c.label}</NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { session, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const sections = visibleSections(session.role, can);
  const all = sections.flatMap((s) => s.items.flatMap((i) => [i, ...(i.children ?? [])]));
  const current = all
    .filter((n) => (n.end ? location.pathname === n.to : location.pathname.startsWith(n.to)))
    .sort((a, b) => b.to.length - a.to.length)[0];
  const close = () => setOpen(false);

  return (
    <div className={`shell ${open ? 'nav-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo"><Activity size={19} strokeWidth={2.4} /></div>
          <div className="min-w-0">
            <div className="brand-name">{session.appName}</div>
            <div className="brand-sub">Centro de control</div>
          </div>
        </div>
        <nav className="nav">
          {sections.map((section, i) => (
            <div key={section.title ?? i} className="nav-section">
              {section.title && <div className="nav-title">{section.title}</div>}
              {section.items.map((item) => (item.children ? (
                <NavGroup key={item.to} item={item} onNavigate={close} />
              ) : (
                <NavLink key={item.to} to={item.to} end={item.end} className="nav-link" onClick={close}>
                  <item.icon size={18} />
                  <span>{item.label}</span>
                </NavLink>
              )))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="user">
            {(() => {
              const inner = (
                <>
                  <div className="avatar">{(session.name || session.username || '?').slice(0, 1).toUpperCase()}</div>
                  <div className="user-meta">
                    <span className="user-name">{session.name || session.username || 'Usuario'}</span>
                    <span className="user-role">{session.via === 'emergency' ? 'Acceso de emergencia' : session.roleName}</span>
                  </div>
                </>
              );
              // La cuenta (perfil, contraseña, 2FA) se gestiona en bgyato-auth
              return session.accountUrl
                ? <a href={session.accountUrl} className="user-link" title="Mi cuenta bgyato" target="_blank" rel="noreferrer">{inner}</a>
                : <div className="user-link">{inner}</div>;
            })()}
            <button className="icon-btn" onClick={logout} title="Cerrar sesión" aria-label="Cerrar sesión">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <div className="sidebar-scrim" onClick={close} />

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Abrir menú"><Menu size={20} /></button>
          <span className="topbar-title">{current?.label}</span>
          <span className="topbar-tz text-muted text-sm">Zona horaria: {session.timezone}</span>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
