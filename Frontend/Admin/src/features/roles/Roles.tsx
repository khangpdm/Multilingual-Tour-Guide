import { ListSearch } from '../../shared/ListSearch'
import { matchesSearch } from '../../shared/search'
import { AdminSelect } from '../../shared/AdminSelect'
import { Search, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { useConfirmation } from '../../shared/notifications'
import { useState, type FormEvent } from 'react'
import { useAdmin } from '../../admin/store'
import { permissionGroupLabels, permissionGroups, permissionLabels, type Permission, type Role } from '../../admin/types'
import { CrudDialog, Empty, Field, Heading } from '../../shared/ui'
import './roles.css'

export function Roles() {
  const confirmAction = useConfirmation()
  const { data, user, can, level, mutate, busy, capabilities, mode } = useAdmin()
  const [draft, setDraft] = useState<Role | null>(null)
  const [creating, setCreating] = useState(false)

  const [roleQuery, setRoleQuery] = useState('')
  const roles = data.roles.filter(role => role.role_id !== 'local_admin')
  const visibleRoles = roles.filter(role => matchesSearch(roleQuery, role.name, role.role_id))
  const [selectedId, setSelectedId] = useState('')
  const [search, setSearch] = useState('')
  const [module, setModule] = useState('')
  const selected = roles.find(role => role.role_id === selectedId) ?? roles[0]
  const edited = !creating && draft?.role_id === selected?.role_id ? draft : null

  async function selectRole(role: Role) {
    if (edited && !await confirmAction('Bỏ thay đổi quyền chưa lưu?')) return
    setSelectedId(role.role_id)
    setDraft(null)
  }

  async function openCreate() {
    if (edited && !await confirmAction('Bỏ thay đổi quyền chưa lưu?')) return
    setCreating(true)
    setDraft({ role_id: '', name: '', level: 1, permissions: [], is_system: false })
  }

  const groupKeys = Object.keys(permissionGroups) as (keyof typeof permissionGroups)[]
  const groups = groupKeys.map(group => {
    const visiblePermissions = permissionGroups[group].filter(permission =>
      mode === 'demo' || !capabilities.permission_catalog || capabilities.permission_catalog.includes(permission))
    return [group, visiblePermissions] as const
  }).filter(([, values]) => values.length > 0)
  const allowed = (role: Role) => role.role_id !== user?.role_id &&
    !['super_admin', 'user', ...(mode === 'live' ? ['admin', 'poi_manager'] : [])].includes(role.role_id) &&
    can('role.assign_permission') && (user?.role_id === 'super_admin' || role.level < level)
  async function save(event: FormEvent) {
    event.preventDefault(); if (!draft) return
    try {
      const original = data.roles.find(role => role.role_id === draft.role_id)
      if (creating && (original || !/^[a-z][a-z0-9_]{2,31}$/.test(draft.role_id) || draft.level > level)) throw new Error('Role ID phải duy nhất, 3–32 ký tự; cấp không vượt cấp của bạn.')
      const grant = draft.permissions.filter(permission => !original?.permissions.includes(permission))
      const revoke = original?.permissions.filter(permission => !draft.permissions.includes(permission)) || []
      if (grant.some(permission => !can(permission))) throw new Error('Không thể cấp quyền mà bạn không có.')
      if (!creating && (!original || !allowed(original))) throw new Error('Không được sửa quyền của vai trò này.')
      const body = creating ? { role_id: draft.role_id, name: draft.name, level: draft.level, permission_ids: draft.permissions } : { grant, revoke }
      await mutate({ permission: creating ? 'role.create' : 'role.assign_permission', path: creating ? '/admin/roles' : `/admin/roles/${draft.role_id}/permissions`, body, action: creating ? 'role.create' : 'role.assign_permission', target: draft.role_id, before: original?.permissions, after: draft.permissions, demo: current => ({ ...current, roles: creating ? [...current.roles, draft] : current.roles.map(role => role.role_id === draft.role_id ? draft : role) }) })
      setSelectedId(draft.role_id)
      setDraft(null)
      setCreating(false)
      toast.success('Đã lưu vai trò và quyền.')
    } catch (error) { toast.error((error as Error).message) }
  }

  const normalize = (value: string) => value.toLocaleLowerCase('vi').normalize('NFD')
    .replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd')
  const term = normalize(search.trim())
  const visibleGroups = groups
    .filter(([group]) => !module || group === module)
    .map(([group, permissions]) => [group, permissions.filter(permission =>
      normalize(`${permission} ${permissionLabels[permission]} ${permissionGroupLabels[group]} ${group}`).includes(term))] as const)
    .filter(([, permissions]) => permissions.length > 0)
  const total = groups.reduce((count, [, permissions]) => count + permissions.length, 0)
  const assigned = selected?.role_id === 'super_admin' ? total : groups.reduce((count, [, permissions]) =>
    count + permissions.filter(permission => selected?.permissions.includes(permission)).length, 0)

  function togglePermission(role: Role, permission: Permission, checked: boolean) {
    const permissions = checked ? [...role.permissions, permission] : role.permissions.filter(value => value !== permission)
    const unchanged = !creating && selected && permissions.length === selected.permissions.length &&
      permissions.every(value => selected.permissions.includes(value))
    setDraft(unchanged ? null : { ...role, permissions })
  }

  function permissionList(role: Role, list: typeof groups, editable: boolean) {
    return list.map(([group, permissions]) => (
      <fieldset key={group} className="roles-permission-group">
        <legend>{permissionGroupLabels[group]} · {permissions.length}</legend>
        {permissions.map(permission => {
          const checked = role.role_id === 'super_admin' || role.permissions.includes(permission)
          const changed = !creating && checked !== selected?.permissions.includes(permission) && role.role_id !== 'super_admin'
          return (
            <label className="roles-permission-row" key={permission}>
              <input
                type="checkbox"
                checked={checked}
                disabled={busy || !editable || (!checked && !can(permission))}
                onChange={event => togglePermission(role, permission, event.target.checked)}
              />
              <span>
                <strong>{permission}</strong>
                <small>{permissionLabels[permission]}</small>
                {changed && <small className="roles-unsaved">Chưa lưu thay đổi</small>}
              </span>
            </label>
          )
        })}
      </fieldset>
    ))
  }

  return (
    <div className="roles-page">
      <div className="roles-intro">
        <Heading title="Vai trò & quyền hạn" detail="Super Admin có toàn bộ quyền được backend hỗ trợ." eyebrow={<><ShieldCheck size={18} aria-hidden="true" /> Quản trị truy cập</>}>
          {can('role.create') && <button type="button" className="primary-button" disabled={busy} onClick={openCreate}>+ Tạo vai trò</button>}
        </Heading>
      </div>
      <div className="roles-layout">
        <aside className="panel roles-sidebar" aria-labelledby="roles-list-title">
          <h2 id="roles-list-title">Vai trò · {roles.length}</h2>
          <ListSearch value={roleQuery} onChange={setRoleQuery} placeholder="Tìm vai trò…" />
          {!visibleRoles.length && <Empty text="Không tìm thấy vai trò." />}
          <div className="roles-options">
            {visibleRoles.map(role => (
              <button
                key={role.role_id}
                type="button"
                disabled={busy}
                aria-pressed={role.role_id === selected?.role_id}
                onClick={() => { if (role.role_id !== selected?.role_id) selectRole(role) }}
              >
                {role.name}
              </button>
            ))}
          </div>
        </aside>
        <section className="panel roles-details" aria-label="Quyền theo vai trò">
          {selected ? (
            <form onSubmit={event => {
              if (creating) event.preventDefault()
              else void save(event)
            }}>
              <h2>Quyền của {selected.name}</h2>
              <p className="roles-summary">{assigned} quyền được gán · {total} quyền trong danh mục{!allowed(selected) && ' · Chỉ xem'}</p>
              <div className="roles-filters">
                <label className="field">
                  <span><Search size={16} aria-hidden="true" /> Tìm quyền</span>
                  <input type="search" placeholder="Tên, mô tả hoặc module…" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
                </label>
                <Field label="Module">
                  <AdminSelect value={module} onValueChange={selectedValue => setModule(selectedValue)}>
                    <option value="">Tất cả module</option>
                    {groups.map(([group]) => <option key={group} value={group}>{permissionGroupLabels[group]}</option>)}
                  </AdminSelect>
                </Field>
              </div>
              <div className="roles-groups">
                {visibleGroups.length ? permissionList(edited ?? selected, visibleGroups, !creating && allowed(selected)) : <Empty text="Không tìm thấy quyền phù hợp." />}
              </div>
              {edited && allowed(selected) && (
                <div className="roles-actions">
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(null)}>Hủy thay đổi</button>
                  <button type="submit" className="primary-button" disabled={busy}>Lưu quyền</button>
                </div>
              )}
            </form>
          ) : <Empty text="Chưa có vai trò." />}
        </section>
      </div>
      {creating && draft && (
        <CrudDialog title="Tạo vai trò" onClose={() => { if (!busy) { setDraft(null); setCreating(false) } }}>
          <form className="admin-form" onSubmit={save}>
            <Field label="Mã vai trò"><input required pattern="[a-z][a-z0-9_]{2,31}" value={draft.role_id} onChange={event => setDraft({ ...draft, role_id: event.target.value })} /></Field>
            <Field label="Tên vai trò"><input required value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="Cấp"><AdminSelect value={draft.level} onValueChange={selectedValue => setDraft({ ...draft, level: Number(selectedValue) })}>{[1, 2].filter(value => user?.role_id === 'super_admin' || value < level).map(value => <option key={value}>{value}</option>)}</AdminSelect></Field>
            <div className="roles-groups">{permissionList(draft, groups, true)}</div>
            <button type="submit" className="primary-button" disabled={busy}>Lưu quyền</button>
          </form>
        </CrudDialog>
      )}
    </div>
  )
}
