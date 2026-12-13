import { useMemo, useState } from 'react';
import { Check, ChevronDown, Columns3, Copy, Info, LayoutGrid, Lock, Minus, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api/client.js';
import Modal from '../../components/Modal.jsx';
import { ErrorState, Field, Loading, PageHeader, Segmented, Spinner } from '../../components/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFeedback } from '../../context/FeedbackContext.jsx';
import { useAction, useResource } from '../../hooks/useResource.js';
import { slugify } from '../../lib/format.js';

/** Permisos agrupados por área, en el orden del catálogo. */
function groupPermissions(permissions) {
  const groups = new Map();
  for (const p of permissions) {
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group).push(p);
  }
  return [...groups.entries()];
}

function RoleModal({ role, base, catalog, onClose, onSaved }) {
  const editing = Boolean(role);
  const locked = role?.locked;
  const [form, setForm] = useState(() => {
    const src = role ?? base;
    return {
      key: role?.key ?? (base ? `${base.key}-copia` : ''),
      name: role?.name ?? (base ? `${base.name} (copia)` : ''),
      description: src?.description ?? '',
      permissions: new Set(src?.permissions ?? []),
    };
  });
  const [keyTouched, setKeyTouched] = useState(editing);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const groups = useMemo(() => groupPermissions(catalog), [catalog]);

  const toggle = (key) => setForm((f) => {
    const next = new Set(f.permissions);
    if (next.has(key)) next.delete(key); else next.add(key);
    return { ...f, permissions: next };
  });
  const toggleGroup = (perms, on) => setForm((f) => {
    const next = new Set(f.permissions);
    for (const p of perms) { if (on) next.add(p.key); else next.delete(p.key); }
    return { ...f, permissions: next };
  });

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    const body = { name: form.name, description: form.description, permissions: [...form.permissions] };
    try {
      onSaved(editing ? await api.put(`/roles/${role.key}`, body) : await api.post('/roles', { ...body, key: form.key }));
    } catch (err) {
      setErrors({ ...err.fields, _form: Object.keys(err.fields ?? {}).length ? null : err.message });
      setSaving(false);
    }
  }

  return (
    <Modal
      title={editing ? `Editar rol · ${role.name}` : base ? `Duplicar ${base.name}` : 'Nuevo rol'}
      subtitle="Elige qué puede hacer quien tenga este rol. Ver una sección y actuar en ella son permisos distintos."
      size="xl"
      onClose={onClose}
      footer={(
        <>
          <span className="text-muted text-sm ml-auto-left">{locked ? 'Todos los permisos' : `${form.permissions.size} de ${catalog.length} permisos`}</span>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" form="role-form" disabled={saving}>{saving && <Spinner />} Guardar</button>
        </>
      )}
    >
      <form id="role-form" className="form" onSubmit={submit}>
        {errors._form && <div className="alert alert-error">{errors._form}</div>}
        <div className="form-grid">
          <Field label="Nombre" error={errors.name}>
            <input
              className="input"
              value={form.name}
              autoFocus
              onChange={(e) => {
                const name = e.target.value;
                setForm((f) => ({ ...f, name, key: keyTouched ? f.key : slugify(name).replace(/^[^a-z]+/, '') }));
              }}
              placeholder="Soporte"
            />
          </Field>
          <Field label="Clave" error={errors.key} hint={editing ? 'No se puede cambiar: es la que se asigna en la Cuenta bgyato' : 'La que se asigna en la Cuenta bgyato'}>
            <input className="input mono" value={form.key} disabled={editing} onChange={(e) => { setKeyTouched(true); setForm((f) => ({ ...f, key: e.target.value })); }} placeholder="soporte" />
          </Field>
          <Field label="Descripción" error={errors.description} className="span-2">
            <input className="input" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Qué hace quien tiene este rol" />
          </Field>
        </div>

        {locked ? (
          <div className="alert alert-info"><Lock size={16} /> Este rol tiene siempre todos los permisos, incluidos los que se agreguen en el futuro, para que nunca te quedes sin acceso.</div>
        ) : (
          <div className="perm-editor">
            {groups.map(([group, perms]) => {
              const on = perms.filter((p) => form.permissions.has(p.key)).length;
              return (
                <fieldset key={group} className="perm-box">
                  <legend>
                    <label className="perm-group-toggle">
                      <input
                        type="checkbox"
                        checked={on === perms.length}
                        ref={(el) => { if (el) el.indeterminate = on > 0 && on < perms.length; }}
                        onChange={(e) => toggleGroup(perms, e.target.checked)}
                      />
                      {group} <span className="text-muted text-sm">{on}/{perms.length}</span>
                    </label>
                  </legend>
                  {perms.map((p) => (
                    <label key={p.key} className="perm-item">
                      <input type="checkbox" checked={form.permissions.has(p.key)} onChange={() => toggle(p.key)} />
                      <span>
                        <span className="perm-name">{p.name}</span>
                        <span className="text-muted text-sm">{p.description}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              );
            })}
          </div>
        )}
      </form>
    </Modal>
  );
}

/** Tarjeta de un rol: cobertura por área con barra, y detalle desplegable en chips. */
function RoleCard({ role, groups, isMine, onEdit, onDuplicate, onDelete }) {
  const [open, setOpen] = useState(false);
  const own = new Set(role.permissions);
  const total = groups.reduce((n, [, perms]) => n + perms.length, 0);

  return (
    <article className={`rc ${isMine ? 'rc-mine' : ''}`}>
      <header className="rc-head">
        <div className="rc-avatar">{role.name[0].toUpperCase()}</div>
        <div className="rc-title">
          <h3>
            {role.name}
            {role.locked && <Lock size={13} className="text-muted" aria-label="Bloqueado" />}
          </h3>
          <div className="rc-meta">
            <code>{role.key}</code>
            {role.system && <span className="rc-badge">Base</span>}
            {isMine && <span className="rc-badge rc-badge-accent">Tu rol</span>}
          </div>
        </div>
        <div className="rc-actions">
          <button className="icon-btn" title="Duplicar" onClick={onDuplicate}><Copy size={16} /></button>
          <button className="icon-btn" title="Editar" onClick={onEdit}><Pencil size={16} /></button>
          {!role.system && <button className="icon-btn icon-btn-danger" title="Eliminar" onClick={onDelete}><Trash2 size={16} /></button>}
        </div>
      </header>

      <p className="rc-desc">{role.description || <span className="text-muted">Sin descripción</span>}</p>

      <div className="rc-total">
        <span>{role.locked ? 'Todos los permisos' : `${own.size} de ${total} permisos`}</span>
        <div className="rc-bar"><span style={{ width: `${(own.size / total) * 100}%` }} /></div>
      </div>

      <ul className="rc-areas">
        {groups.map(([group, perms]) => {
          const n = perms.filter((p) => own.has(p.key)).length;
          return (
            <li key={group} className={n === 0 ? 'is-none' : n === perms.length ? 'is-full' : ''}>
              <span className="rc-area-name">{group}</span>
              <span className="rc-dots" aria-hidden="true">
                {perms.map((p) => <i key={p.key} className={own.has(p.key) ? 'on' : ''} title={p.name} />)}
              </span>
              <span className="rc-area-count">{n === perms.length ? 'Completo' : n === 0 ? 'Sin acceso' : `${n}/${perms.length}`}</span>
            </li>
          );
        })}
      </ul>

      {own.size > 0 && (
        <>
          <button type="button" className="rc-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? 'Ocultar permisos' : 'Ver permisos'} <ChevronDown size={14} className={open ? 'rot' : ''} />
          </button>
          {open && (
            <div className="rc-detail">
              {groups.map(([group, perms]) => {
                const mine = perms.filter((p) => own.has(p.key));
                if (!mine.length) return null;
                return (
                  <div key={group} className="rc-detail-group">
                    <span className="rc-detail-title">{group}</span>
                    <div className="rc-chips">
                      {mine.map((p) => <span key={p.key} className="rc-chip" title={p.description}><Check size={12} /> {p.name}</span>)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {own.size === 0 && <p className="rc-empty">Este rol no tiene permisos: quien lo tenga no podrá usar el panel.</p>}
    </article>
  );
}

/** Matriz: permisos (filas, agrupados) × roles (columnas). */
function CompareTable({ roles, groups, onEdit }) {
  return (
    <div className="card cmp-card">
      <div className="cmp-scroll">
        <table className="cmp">
          <thead>
            <tr>
              <th className="cmp-perm">Permiso</th>
              {roles.map((r) => (
                <th key={r.key} className="cmp-role">
                  <button type="button" className="cmp-role-btn" onClick={() => onEdit(r)} title={`Editar ${r.name}`}>
                    <span className="rc-avatar rc-avatar-sm">{r.name[0].toUpperCase()}</span>
                    <span>{r.name}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map(([group, perms]) => (
              <FragmentGroup key={group} group={group} perms={perms} roles={roles} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FragmentGroup({ group, perms, roles }) {
  return (
    <>
      <tr className="cmp-group">
        <td>{group}</td>
        {roles.map((r) => {
          const n = perms.filter((p) => r.permissions.includes(p.key)).length;
          return <td key={r.key} className="cmp-count">{n}/{perms.length}</td>;
        })}
      </tr>
      {perms.map((p) => (
        <tr key={p.key}>
          <td className="cmp-perm">
            <span className="cmp-perm-name">{p.name}</span>
            <span className="cmp-perm-desc">{p.description}</span>
          </td>
          {roles.map((r) => (
            <td key={r.key} className="cmp-cell">
              {r.permissions.includes(p.key)
                ? <span className="cmp-yes" aria-label="Sí"><Check size={14} /></span>
                : <span className="cmp-no" aria-label="No"><Minus size={14} /></span>}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export default function RolesPage() {
  const feedback = useFeedback();
  const { session, refresh } = useAuth();
  const { run } = useAction(feedback);
  const { data, error, loading, reload } = useResource('/roles');
  const [editing, setEditing] = useState(null); // { role } | { base } | {}
  const [view, setView] = useState(() => {
    try { return localStorage.getItem('roles.view') || 'cards'; } catch { return 'cards'; }
  });
  const groups = useMemo(() => (data ? groupPermissions(data.permissions) : []), [data]);

  function changeView(v) {
    setView(v);
    try { localStorage.setItem('roles.view', v); } catch { /* sin almacenamiento */ }
  }

  async function remove(role) {
    const ok = await feedback.confirm({
      title: 'Eliminar rol',
      message: `Quien tenga asignado "${role.name}" en la Cuenta bgyato no podrá entrar al panel hasta que se le asigne otro rol.`,
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (ok && (await run('del', () => api.del(`/roles/${role.key}`), 'Rol eliminado')) !== undefined) reload();
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="Roles y permisos"
        description="Qué puede hacer cada rol en el panel. A quién se asigna cada rol se decide en la Cuenta bgyato."
        actions={<button className="btn btn-primary" onClick={() => setEditing({})}><Plus size={16} /> Nuevo rol</button>}
      />

      <div className="roles-toolbar">
        <Segmented
          value={view}
          onChange={changeView}
          options={[{ value: 'cards', label: 'Roles', icon: LayoutGrid }, { value: 'compare', label: 'Comparar', icon: Columns3 }]}
        />
        <p className="roles-hint">
          <Info size={14} />
          <span>Los cambios aplican al instante. Para asignar un rol nuevo, sincroniza en la Cuenta bgyato (<em>Aplicaciones → Roles</em>).</span>
        </p>
      </div>

      {view === 'cards' ? (
        <div className="rc-grid">
          {data.roles.map((r) => (
            <RoleCard
              key={r.key}
              role={r}
              groups={groups}
              isMine={r.key === session.role}
              onEdit={() => setEditing({ role: r })}
              onDuplicate={() => setEditing({ base: r })}
              onDelete={() => remove(r)}
            />
          ))}
        </div>
      ) : (
        <CompareTable roles={data.roles} groups={groups} onEdit={(r) => setEditing({ role: r })} />
      )}

      <p className="roles-foot"><ShieldCheck size={14} /> Los permisos disponibles los define el código del panel; aquí decides cuáles tiene cada rol.</p>

      {editing && (
        <RoleModal
          role={editing.role}
          base={editing.base}
          catalog={data.permissions}
          onClose={() => setEditing(null)}
          onSaved={async (saved) => {
            feedback.toast(editing.role ? 'Rol actualizado' : 'Rol creado');
            setEditing(null);
            reload();
            if (saved.key === session.role) await refresh(); // tus propios permisos cambiaron
          }}
        />
      )}
    </>
  );
}
