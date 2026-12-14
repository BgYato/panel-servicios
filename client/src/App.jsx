import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';
import { useAuth } from './context/AuthContext.jsx';
import ActivityPage from './pages/ActivityPage.jsx';
import ContainersPage from './pages/ContainersPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import MailPage from './pages/MailPage.jsx';
import NotificationsPage from './pages/NotificationsPage.jsx';
import OurDevicesPage from './pages/OurDevicesPage.jsx';
import OverviewPage from './pages/OverviewPage.jsx';
import ServiceDetailPage from './pages/ServiceDetailPage.jsx';
import ServicesPage from './pages/ServicesPage.jsx';
import TasksPage from './pages/TasksPage.jsx';
import RolesPage from './pages/settings/RolesPage.jsx';
import { EmailSettingsPage, GeneralSettingsPage, TemplatesSettingsPage } from './pages/settings/SettingsPage.jsx';
import { visibleSections } from './components/Layout.jsx';

function LogoutButton() {
  const { logout } = useAuth();
  return <button className="btn btn-block" onClick={logout}>Cerrar sesión</button>;
}

/** Restringe rutas por permiso (el backend también lo valida). */
function Requires({ perm, children }) {
  const { can } = useAuth();
  return can(perm) ? children : <Navigate to="/login" replace />;
}

export default function App() {
  const { session, can } = useAuth();

  if (session === undefined) return <div className="fullscreen"><Loading /></div>;
  if (!session) return <LoginPage />;

  // Primera sección que el rol puede ver (por si no tiene acceso al Resumen)
  const first = visibleSections(session.role, can).flatMap((s) => s.items.flatMap((i) => i.children ?? [i]))[0]?.to ?? null;
  if (!first) {
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="login-brand">
            <h1>Sin permisos</h1>
            <p className="text-muted">Tu rol <strong>{session.roleName}</strong> no tiene permisos en el panel. Pide a un administrador que te los asigne.</p>
          </div>
          <LogoutButton />
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="login" element={<Navigate to="/" replace />} />
      <Route element={<Layout />}>
        <Route index element={can('overview.view') ? <OverviewPage /> : <Navigate to={first} replace />} />
        <Route path="services" element={<Requires perm="services.view"><ServicesPage /></Requires>} />
        <Route path="services/:id" element={<Requires perm="services.view"><ServiceDetailPage /></Requires>} />
        <Route path="ourdevices" element={<Requires perm="overview.view"><OurDevicesPage /></Requires>} />
        <Route path="containers" element={<Requires perm="containers.view"><ContainersPage /></Requires>} />
        <Route path="tasks" element={<Requires perm="tasks.view"><TasksPage /></Requires>} />
        <Route path="notifications" element={<Requires perm="notifications.view"><NotificationsPage /></Requires>} />
        <Route path="mail" element={<Requires perm="mail.view"><MailPage /></Requires>} />
        <Route path="activity" element={<Requires perm="activity.view"><ActivityPage /></Requires>} />
        <Route path="settings" element={<Navigate to={first.startsWith('/settings') ? first : '/settings/general'} replace />} />
        <Route path="settings/general" element={<Requires perm="settings.general"><GeneralSettingsPage /></Requires>} />
        <Route path="settings/email" element={<Requires perm="settings.email"><EmailSettingsPage /></Requires>} />
        <Route path="settings/templates" element={<Requires perm="settings.templates"><TemplatesSettingsPage /></Requires>} />
        <Route path="settings/roles" element={<Requires perm="roles.manage"><RolesPage /></Requires>} />
        <Route path="*" element={<Navigate to={first} replace />} />
      </Route>
    </Routes>
  );
}
