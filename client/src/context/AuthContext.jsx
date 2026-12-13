import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized } from '../api/client.js';

const AuthContext = createContext(null);

/** La sesión del panel se obtiene con la cuenta bgyato (redirección OIDC) o el acceso de emergencia. */
export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined); // undefined = comprobando

  useEffect(() => {
    api.get('/auth/me').then(setSession).catch(() => setSession(null));
    onUnauthorized(() => setSession(null));
  }, []);

  const refresh = useCallback(async () => setSession(await api.get('/auth/me')), []);

  const logout = useCallback(async () => {
    const r = await api.post('/auth/logout').catch(() => null);
    setSession(null);
    window.location.assign(r?.redirect ?? '/login');
  }, []);

  /** ¿La sesión tiene este permiso? (la lista viene del servidor: /api/auth/me) */
  const can = useCallback((permission) => Boolean(session?.permissions?.includes(permission)), [session]);

  const value = useMemo(() => ({ session, setSession, logout, refresh, can, isAdmin: session?.role === 'admin' }), [session, logout, refresh, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
