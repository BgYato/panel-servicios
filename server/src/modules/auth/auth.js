import { Router } from 'express';
import bcrypt from 'bcryptjs';
import express from 'express';
import { SignJWT, createRemoteJWKSet, jwtVerify } from 'jose';
import * as oidc from 'openid-client';
import { config } from '../../config.js';
import { HttpError, clientIp } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { appSettings } from '../settings/settings.js';
import { db } from '../../db/index.js';
import { permissionsFor, roleName, rolesManifest, rolesRepo } from './permissions.js';

/**
 * El panel ya no tiene usuarios propios: inicia sesión con la cuenta bgyato
 * (auth-bgyato, OpenID Connect). Queda un acceso de emergencia local por si
 * el servicio de cuentas no está disponible.
 */
const log = logger('auth');
const SESSION_COOKIE = 'panel_session';
const FLOW_COOKIE = 'panel_oidc';
const secret = new TextEncoder().encode(config.jwtSecret);

const cookieOptions = (maxAgeMs) => ({
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'lax', // necesario para volver desde el servicio de cuentas
  path: '/',
  ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
});

// ---------------- Cliente OIDC ----------------
let discovered = null;
async function oidcConfig() {
  if (!config.auth.issuer || !config.auth.clientId) throw new HttpError(503, 'El inicio de sesión con la cuenta bgyato no está configurado (AUTH_* en .env)');
  if (!discovered) {
    const insecure = config.auth.issuer.startsWith('http://') ? { execute: [oidc.allowInsecureRequests] } : undefined;
    discovered = oidc.discovery(new URL(config.auth.issuer), config.auth.clientId, config.auth.clientSecret || undefined, undefined, insecure)
      .catch((err) => {
        discovered = null;
        throw new HttpError(502, `No se pudo contactar el servicio de cuentas (${config.auth.issuer}): ${err.cause?.code || err.message}`);
      });
  }
  return discovered;
}

/**
 * Rol en el panel a partir de los roles que envía auth-bgyato para esta app.
 * auth-bgyato ya decidió que la cuenta PUEDE entrar; aquí solo se traduce el rol:
 *   superadmin → admin · admin / operator / viewer → el mismo (gana el de más privilegio)
 *   sin rol → AUTH_DEFAULT_ROLE (viewer) · roles desconocidos → sin acceso
 */
function panelRole(roles = []) {
  if (roles.includes('superadmin')) return 'admin';
  const known = rolesRepo.keys().find((k) => roles.includes(k)); // en el orden de la tabla (base primero)
  if (known) return known;
  if (roles.length === 0 && rolesRepo.get(config.auth.defaultRole)) return config.auth.defaultRole;
  return null;
}

// ---------------- Sesión del panel ----------------
async function issueSession(res, account) {
  const hours = appSettings.sessionHours();
  const token = await new SignJWT({ ...account, authMs: Date.now() })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(account.sub)
    .setIssuedAt()
    .setExpirationTime(`${hours}h`)
    .sign(secret);
  res.cookie(SESSION_COOKIE, token, cookieOptions(hours * 3600_000));
}

/**
 * Solo se aceptan sesiones emitidas por este esquema (cuenta bgyato o emergencia).
 * Las cookies de la versión anterior del panel (usuarios locales) estaban firmadas con el
 * mismo secreto pero no traen usuario ni rol: se rechazan y se borran.
 */
const isValidSession = (p) =>
  ['sso', 'emergency'].includes(p.via) && Boolean(rolesRepo.get(p.role)) && typeof p.username === 'string' && p.username.length > 0;

export async function requireAuth(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next(new HttpError(401, 'No autenticado'));
  try {
    const { payload } = await jwtVerify(token, secret);
    if (!isValidSession(payload)) throw new Error('formato de sesión obsoleto');
    if (isRevoked(payload)) throw new Error('sesión cerrada desde la cuenta bgyato');
    req.account = payload;
    req.user = payload.username;
    req.role = payload.role;
    next();
  } catch {
    res.clearCookie(SESSION_COOKIE, cookieOptions());
    next(new HttpError(401, 'Sesión inválida o expirada'));
  }
}

/**
 * Red de seguridad: cada ruta exige su permiso; un rol sin ningún permiso no puede usar el API.
 */
export function accessGuard(req, _res, next) {
  if (permissionsFor(req.role).length > 0) return next();
  next(new HttpError(403, 'Tu rol no tiene permisos en el panel'));
}

// ---------------- Back-Channel Logout (OIDC) ----------------
/** La Cuenta bgyato avisó que las sesiones de este usuario deben cerrarse. */
function isRevoked(payload) {
  if (payload.via !== 'sso') return false;
  const row = db.prepare('SELECT revoked_at FROM session_revocations WHERE sub = ?').get(payload.sub);
  return Boolean(row) && (payload.authMs ?? payload.iat * 1000) <= row.revoked_at;
}

let remoteJwks = null;
async function verifyLogoutToken(token) {
  const cfg = await oidcConfig();
  remoteJwks ??= createRemoteJWKSet(new URL(cfg.serverMetadata().jwks_uri));
  const { payload, protectedHeader } = await jwtVerify(token, remoteJwks, {
    issuer: cfg.serverMetadata().issuer,
    audience: config.auth.clientId,
    maxTokenAge: '5m',
  });
  if (protectedHeader.typ && protectedHeader.typ !== 'logout+jwt') throw new Error('typ inválido');
  if (!payload.events?.['http://schemas.openid.net/event/backchannel-logout']) throw new Error('falta el evento de logout');
  if ('nonce' in payload) throw new Error('un logout_token no debe llevar nonce');
  if (!payload.sub) throw new Error('falta sub');
  return payload;
}

const accountUrl = () => (config.auth.issuer ? `${config.auth.issuer}/account` : null);

// ---------------- Rutas ----------------
export const authRouter = Router();

/** Manifiesto público de roles y permisos (lo sincroniza auth-bgyato). */
authRouter.get('/roles-manifest', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(rolesManifest({ appName: appSettings.name(), defaultRole: config.auth.defaultRole }));
});

/** Respuestas a prompt=none que solo significan "hace falta pulsar el botón". */
const SILENT_NEEDS_INTERACTION = ['login_required', 'interaction_required', 'consent_required', 'account_selection_required'];

authRouter.get('/info', (_req, res) => {
  res.json({
    appName: appSettings.name(),
    sso: { configured: Boolean(config.auth.issuer && config.auth.clientId), issuer: config.auth.issuer || null },
    emergencyEnabled: Boolean(config.emergency.passwordHash),
  });
});

/**
 * Paso 1: redirige al servicio de cuentas con PKCE + state + nonce.
 * Con ?silent=1 pide prompt=none: si la cuenta bgyato ya tiene sesión vuelve con el código sin mostrar
 * nada; si no, vuelve con login_required y el panel muestra su botón.
 */
authRouter.get('/login', async (req, res) => {
  try {
    const cfg = await oidcConfig();
    const verifier = oidc.randomPKCECodeVerifier();
    const flow = {
      verifier,
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      next: typeof req.query.next === 'string' && req.query.next.startsWith('/') && !req.query.next.startsWith('//') ? req.query.next : '/',
      silent: req.query.silent === '1',
    };
    const flowToken = await new SignJWT(flow).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('10m').sign(secret);
    res.cookie(FLOW_COOKIE, flowToken, cookieOptions(10 * 60_000));
    const url = oidc.buildAuthorizationUrl(cfg, {
      redirect_uri: config.auth.redirectUri,
      scope: 'openid profile email',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      ...(flow.silent ? { prompt: 'none' } : {}),
    });
    res.redirect(url.href);
  } catch (err) {
    log.error(err.message);
    res.redirect(`/login?error=${encodeURIComponent(err.message)}`);
  }
});

/** Paso 2: el servicio de cuentas vuelve aquí con el código. */
authRouter.get('/callback', async (req, res) => {
  const fail = (msg) => {
    res.clearCookie(FLOW_COOKIE, cookieOptions());
    res.redirect(`/login?error=${encodeURIComponent(msg)}`);
  };
  let flow = null;
  try {
    ({ payload: flow } = await jwtVerify(req.cookies?.[FLOW_COOKIE] ?? '', secret));
  } catch { /* se informa abajo */ }
  if (req.query.error) {
    // Inicio silencioso sin sesión en la cuenta bgyato: se muestra el botón, sin error.
    if (flow?.silent && SILENT_NEEDS_INTERACTION.includes(String(req.query.error))) {
      res.clearCookie(FLOW_COOKIE, cookieOptions());
      return res.redirect(`/login?manual=1${flow.next && flow.next !== '/' ? `&next=${encodeURIComponent(flow.next)}` : ''}`);
    }
    return fail(req.query.error_description || req.query.error);
  }
  if (!flow) return fail('La solicitud de inicio de sesión expiró. Inténtalo de nuevo.');
  try {
    const cfg = await oidcConfig();
    // URL tal como la ve el navegador (detrás del túnel o del proxy de Vite)
    const current = new URL(req.originalUrl, config.auth.redirectUri);
    const tokens = await oidc.authorizationCodeGrant(cfg, current, {
      pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce, idTokenExpected: true,
    });
    const claims = tokens.claims();
    const role = panelRole(claims.roles);
    if (!role) {
      audit({ user: claims.preferred_username ?? claims.sub, headers: req.headers, ip: req.ip }, 'auth.denied', null, `roles: ${(claims.roles ?? []).join(', ') || 'ninguno'}`);
      return fail(claims.roles?.length
        ? `Tu cuenta entra al panel con el rol "${claims.roles.join(', ')}", que el panel no tiene. Pide que te asignen uno de: ${rolesRepo.list().map((r) => r.name).join(', ')}.`
        : `Tu cuenta no tiene un rol para el panel de control. Pide que te asignen uno de: ${rolesRepo.list().map((r) => r.name).join(', ')}.`);
    }
    const account = {
      sub: `sso:${claims.sub}`,
      username: claims.preferred_username ?? claims.sub,
      name: claims.name ?? claims.preferred_username ?? '',
      email: claims.email ?? null,
      role,
      via: 'sso',
    };
    res.clearCookie(FLOW_COOKIE, cookieOptions());
    await issueSession(res, account);
    req.user = account.username;
    audit(req, 'auth.login', null, `cuenta bgyato (${(claims.roles ?? []).join(', ')})`);
    res.redirect(flow.next || '/');
  } catch (err) {
    log.error(`Callback OIDC: ${err.error_description || err.message}`);
    fail(err.error_description || err.message);
  }
});

// ---- Acceso de emergencia (solo si EMERGENCY_PASSWORD_HASH está definido) ----
const attempts = new Map();
authRouter.post('/emergency', async (req, res) => {
  if (!config.emergency.passwordHash) throw new HttpError(404, 'El acceso de emergencia está deshabilitado');
  const ip = clientIp(req);
  const entry = attempts.get(ip);
  if (entry && entry.resetAt > Date.now() && entry.count >= 5) throw new HttpError(429, 'Demasiados intentos. Espera 15 minutos.');
  const { username = '', password = '' } = req.body ?? {};
  const ok = username === config.emergency.user && await bcrypt.compare(String(password), config.emergency.passwordHash);
  if (!ok) {
    if (!entry || entry.resetAt < Date.now()) attempts.set(ip, { count: 1, resetAt: Date.now() + 15 * 60_000 });
    else entry.count++;
    audit(req, 'auth.emergency_failed', String(username).slice(0, 80));
    throw new HttpError(401, 'Credenciales de emergencia incorrectas');
  }
  attempts.delete(ip);
  const account = { sub: 'local:emergency', username: config.emergency.user, name: 'Acceso de emergencia', email: null, role: 'admin', via: 'emergency' };
  await issueSession(res, account);
  req.user = account.username;
  audit(req, 'auth.emergency_login');
  res.json({ ok: true });
});

/** Cierra la sesión del panel y, si vino por SSO, también la de la cuenta bgyato. */
authRouter.post('/logout', async (req, res) => {
  let via = null;
  try {
    via = (await jwtVerify(req.cookies?.[SESSION_COOKIE] ?? '', secret)).payload.via;
  } catch { /* sin sesión */ }
  res.clearCookie(SESSION_COOKIE, cookieOptions());
  if (via === 'sso' && config.auth.issuer) {
    const url = new URL(`${config.auth.issuer}/oauth/logout`);
    url.searchParams.set('client_id', config.auth.clientId);
    url.searchParams.set('post_logout_redirect_uri', config.auth.postLogoutRedirectUri);
    return res.json({ redirect: url.href });
  }
  res.json({ redirect: '/login?logged_out=1' });
});

/**
 * Endpoint que la Cuenta bgyato llama servidor a servidor (registrar en la app como
 * "URL de cierre de sesión por canal trasero"). Cierra al instante las sesiones del usuario.
 */
authRouter.post('/backchannel-logout', express.urlencoded({ extended: false }), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const payload = await verifyLogoutToken(String(req.body?.logout_token ?? ''));
    const sub = `sso:${payload.sub}`;
    db.prepare(`INSERT INTO session_revocations (sub, revoked_at) VALUES (?, ?)
      ON CONFLICT(sub) DO UPDATE SET revoked_at = excluded.revoked_at`).run(sub, Date.now());
    audit({ user: 'cuenta bgyato', headers: req.headers, ip: req.ip }, 'auth.backchannel_logout', sub);
    log.info(`Sesiones de ${sub} cerradas por la Cuenta bgyato`);
    res.status(200).end();
  } catch (err) {
    log.warn(`logout_token rechazado: ${err.message}`);
    res.status(400).json({ error: 'invalid_request', error_description: err.message });
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    user: req.account.username,
    username: req.account.username,
    name: req.account.name,
    email: req.account.email,
    role: req.account.role,
    roleName: roleName(req.account.role),
    permissions: permissionsFor(req.account.role),
    via: req.account.via,
    appName: appSettings.name(),
    timezone: config.timezone,
    publicUrl: appSettings.publicUrl(),
    accountUrl: req.account.via === 'sso' ? accountUrl() : null,
  });
});
