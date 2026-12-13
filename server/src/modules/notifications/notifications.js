import { Router } from 'express';
import { requirePermission } from '../auth/permissions.js';
import { z } from 'zod';
import { db, camelize } from '../../db/index.js';
import { HttpError, notFound, parseId, validate } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { bool, name } from '../../lib/validation.js';
import { audit } from '../audit/audit.js';
import { emailListSchema, sendEmail } from '../email/email.js';

const log = logger('notify');
const BOOL_FIELDS = ['onDown', 'onRecovery', 'onTaskFailure', 'enabled'];
const SECRET_KEYS = ['botToken', 'webhookUrl', 'secret'];
const MASK = '••••';

const EVENT_FLAG = {
  service_down: 'onDown',
  service_recovered: 'onRecovery',
  task_failed: 'onTaskFailure',
};

// ---------------- Esquemas ----------------
const common = {
  name,
  enabled: bool(true),
  onDown: bool(true),
  onRecovery: bool(true),
  onTaskFailure: bool(true),
};

const channelSchema = z.discriminatedUnion('type', [
  z.object({
    ...common,
    type: z.literal('telegram'),
    config: z.object({
      botToken: z.string().trim().min(10, 'Token inválido'),
      chatId: z.string().trim().min(1, 'Requerido'),
    }),
  }),
  z.object({
    ...common,
    type: z.literal('discord'),
    config: z.object({ webhookUrl: z.string().trim().min(10, 'URL inválida') }),
  }),
  z.object({
    ...common,
    type: z.literal('webhook'),
    config: z.object({
      url: z.string().trim().url('URL inválida'),
      secret: z.string().trim().optional(),
    }),
  }),
  z.object({
    ...common,
    type: z.literal('email'),
    // Vacío = destinatarios predeterminados de la sección Correo
    config: z.object({ recipients: emailListSchema.default([]) }),
  }),
]);

// ---------------- Repositorio ----------------
function fromRow(row) {
  const ch = camelize(row, BOOL_FIELDS);
  if (ch) ch.config = JSON.parse(ch.config);
  return ch;
}

const maskConfig = (cfg) =>
  Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, SECRET_KEYS.includes(k) && v ? `${MASK}${String(v).slice(-4)}` : v]));

const publicChannel = (ch) => ({ ...ch, config: maskConfig(ch.config) });

export const channelsRepo = {
  list: () => db.prepare('SELECT * FROM notification_channels ORDER BY name').all().map(fromRow),
  get: (id) => fromRow(db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(id)),
};

function save(id, data) {
  const now = Date.now();
  const values = [data.name, data.type, JSON.stringify(data.config), +data.onDown, +data.onRecovery, +data.onTaskFailure, +data.enabled];
  if (id) {
    db.prepare(`UPDATE notification_channels SET name=?, type=?, config=?, on_down=?, on_recovery=?, on_task_failure=?, enabled=?, updated_at=? WHERE id=?`)
      .run(...values, now, id);
    return id;
  }
  const r = db.prepare(`INSERT INTO notification_channels (name, type, config, on_down, on_recovery, on_task_failure, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...values, now, now);
  return Number(r.lastInsertRowid);
}

// ---------------- Envío ----------------
const LEVEL = {
  info: { emoji: 'ℹ️', color: 0x3b82f6 },
  success: { emoji: '✅', color: 0x22c55e },
  error: { emoji: '🔴', color: 0xef4444 },
  warning: { emoji: '⚠️', color: 0xf59e0b },
};

async function deliver(channel, { title, text, level = 'info', event = 'message', action = null, badge }) {
  const { emoji, color } = LEVEL[level] ?? LEVEL.info;
  const signal = AbortSignal.timeout(10_000);
  const post = (url, body, headers = {}) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal });

  const c = channel.config;
  if (channel.type === 'email') {
    const kind = event === 'status_report' ? 'report' : event === 'test' ? 'test' : 'alert';
    await sendEmail({ to: c.recipients, subject: `[${level === 'error' ? 'ALERTA' : 'Panel'}] ${title}`, title, text, level, kind, action, badge });
    return;
  }

  let res;
  if (channel.type === 'telegram') {
    res = await post(`https://api.telegram.org/bot${c.botToken}/sendMessage`, {
      chat_id: c.chatId,
      text: `${emoji} ${title}\n\n${text}`,
      disable_web_page_preview: true,
    });
  } else if (channel.type === 'discord') {
    res = await post(c.webhookUrl, { embeds: [{ title: `${emoji} ${title}`, description: text.slice(0, 4000), color, timestamp: new Date().toISOString() }] });
  } else {
    res = await post(c.url, { event, level, title, text, at: new Date().toISOString() }, c.secret ? { 'X-Panel-Secret': c.secret } : {});
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
  }
}

/** Envía un evento a todos los canales suscritos a ese tipo de evento. Nunca lanza. */
export async function notifyEvent(event, message) {
  const flag = EVENT_FLAG[event];
  const channels = channelsRepo.list().filter((c) => c.enabled && (!flag || c[flag]));
  await Promise.all(channels.map((c) =>
    deliver(c, { ...message, event }).catch((err) => log.error(`Canal "${c.name}": ${err.message}`)),
  ));
}

/** Envía un mensaje a canales concretos (vacío = todos los activos). Lanza si todos fallan. */
export async function sendToChannels(channelIds, message) {
  const all = channelsRepo.list().filter((c) => c.enabled);
  const targets = channelIds?.length ? all.filter((c) => channelIds.includes(c.id)) : all;
  if (!targets.length) throw new Error('No hay canales de notificación activos');
  const results = await Promise.allSettled(targets.map((c) => deliver(c, message)));
  const failures = results
    .map((r, i) => (r.status === 'rejected' ? `${targets[i].name}: ${r.reason.message}` : null))
    .filter(Boolean);
  if (failures.length === targets.length) throw new Error(failures.join('\n'));
  return { sent: targets.length - failures.length, failures };
}

// ---------------- Rutas ----------------
export const notificationsRouter = Router();

notificationsRouter.get('/', requirePermission('notifications.view'), (_req, res) => {
  res.json(channelsRepo.list().map(publicChannel));
});

notificationsRouter.post('/', requirePermission('notifications.create'), (req, res) => {
  const data = validate(channelSchema, req.body);
  const id = save(null, data);
  audit(req, 'channel.create', data.name);
  res.status(201).json(publicChannel(channelsRepo.get(id)));
});

notificationsRouter.put('/:id', requirePermission('notifications.edit'), (req, res) => {
  const id = parseId(req.params.id);
  const existing = channelsRepo.get(id);
  if (!existing) throw notFound('Canal');
  // Los secretos llegan enmascarados si el usuario no los cambió: conservar los originales
  const body = { ...req.body, config: { ...req.body?.config } };
  if (body.type === existing.type) {
    for (const key of SECRET_KEYS) {
      if (typeof body.config[key] === 'string' && body.config[key].startsWith(MASK)) body.config[key] = existing.config[key];
    }
  }
  const data = validate(channelSchema, body);
  save(id, data);
  audit(req, 'channel.update', data.name);
  res.json(publicChannel(channelsRepo.get(id)));
});

notificationsRouter.delete('/:id', requirePermission('notifications.delete'), (req, res) => {
  const id = parseId(req.params.id);
  const ch = channelsRepo.get(id);
  if (!ch) throw notFound('Canal');
  db.prepare('DELETE FROM notification_channels WHERE id = ?').run(id);
  audit(req, 'channel.delete', ch.name);
  res.status(204).end();
});

notificationsRouter.post('/:id/test', requirePermission('notifications.test'), async (req, res) => {
  const ch = channelsRepo.get(parseId(req.params.id));
  if (!ch) throw notFound('Canal');
  try {
    await deliver(ch, { title: 'Prueba de notificación', text: 'Si ves este mensaje, el canal está bien configurado.', level: 'info', event: 'test' });
  } catch (err) {
    throw new HttpError(502, `No se pudo enviar: ${err.message}`);
  }
  res.json({ ok: true });
});
