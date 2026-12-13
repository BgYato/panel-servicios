import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { validate } from '../../lib/http.js';
import { audit } from '../audit/audit.js';
import { emailListSchema, isConfigured } from '../email/email.js';
import { BUILTIN_LAYOUT, TEMPLATE_VARIABLES } from '../email/template.js';
import { appSettings, DEFAULT_TEMPLATE, settings, templateSchema } from './settings.js';
import { requireAny, requirePermission } from '../auth/permissions.js';


const generalSchema = z.object({
  appName: z.string().trim().min(1, 'Requerido').max(40),
  publicUrl: z.string().trim().url('URL inválida'),
  retentionDays: z.coerce.number().int().min(1).max(365),
  backupKeep: z.coerce.number().int().min(1).max(90),
  autoRestartCooldownMin: z.coerce.number().int().min(1).max(1440),
});

function snapshot() {
  return {
    general: {
      appName: appSettings.name(),
      publicUrl: appSettings.publicUrl(),
      retentionDays: appSettings.retentionDays(),
      backupKeep: appSettings.backupKeep(),
      autoRestartCooldownMin: appSettings.autoRestartCooldownMin(),
    },
    email: {
      defaultRecipients: appSettings.defaultRecipients(),
      template: appSettings.emailTemplate(),
      defaultTemplate: DEFAULT_TEMPLATE,
      builtinHtml: BUILTIN_LAYOUT,
      variables: TEMPLATE_VARIABLES,
    },
    system: {
      timezone: config.timezone,
      environment: config.isProd ? 'producción' : 'desarrollo',
      dockerHost: config.dockerHost,
      dbFile: config.dbFile,
      node: process.version,
    },
  };
}

export const settingsRouter = Router();

settingsRouter.get('/', requireAny('settings.general', 'settings.email', 'settings.templates'), (_req, res) => res.json(snapshot()));

settingsRouter.put('/general', requirePermission('settings.general'), (req, res) => {
  const d = validate(generalSchema, req.body);
  settings.set('app.name', d.appName);
  settings.set('app.publicUrl', d.publicUrl.replace(/\/$/, ''));
  settings.set('monitor.retentionDays', d.retentionDays);
  settings.set('backup.keep', d.backupKeep);
  settings.set('docker.autoRestartCooldownMin', d.autoRestartCooldownMin);
  audit(req, 'settings.general');
  res.json(snapshot());
});

settingsRouter.put('/email/recipients', requirePermission('settings.email'), (req, res) => {
  const { defaultRecipients } = validate(z.object({ defaultRecipients: emailListSchema }), req.body);
  settings.set('email.defaultRecipients', defaultRecipients);
  audit(req, 'email.settings', null, defaultRecipients.join(', ') || '(vacío)');
  res.json(snapshot());
});

settingsRouter.put('/email/template', requirePermission('settings.templates'), (req, res) => {
  const template = validate(templateSchema, req.body);
  settings.set('email.template', template);
  audit(req, 'settings.email_template');
  res.json(snapshot());
});

settingsRouter.delete('/email/template', requirePermission('settings.templates'), (req, res) => {
  settings.reset('email.template');
  audit(req, 'settings.email_template', null, 'restablecida');
  res.json(snapshot());
});
