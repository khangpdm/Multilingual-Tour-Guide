import { AdminSelect } from '../../shared/AdminSelect'
import { Lock, LockOpen, Mail, MoreHorizontal, Pencil, Plus, Search, ShieldCheck, UserX } from 'lucide-react'
import { Menu } from '@base-ui/react/menu'
import { toast } from 'sonner'
import { useState, type FormEvent } from 'react'
import { dateLabel, stamp, uid, useAdmin } from '../../admin/store'
import type { Account } from '../../admin/types'
import { CrudDialog, Empty, Field, Heading, Notice, Status, usePagination } from '../../shared/ui'
import './accounts.css'

type Delivery = { delivery: 'sent' | 'failed' }
type Invitation = Delivery & { username: string; activation_path: string }

export function Accounts() {
  const { data, user, can, level, mutate, mode, busy } = useAdmin()
  const [draft, setDraft] = useState<Account | null>(null)
  const [creating, setCreating] = useState(false)
  const [invitation, setInvitation] = useState<Invitation | null>(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [status, setStatus] = useState('')

  const [reissuing, setReissuing] = useState<Account | null>(null)
  const [accountAction, setAccountAction] = useState<{ account: Account; action: 'lock' | 'unlock' | 'send-password-reset' } | null>(null)
  const [deactivating, setDeactivating] = useState<Account | null>(null)
  const roleLevel = (roleId: string) => data.roles.find(role => role.role_id === roleId)?.level ?? ({ super_admin: 3, admin: 2, poi_manager: 1 } as Record<string, number>)[roleId] ?? Infinity
  const choices = data.roles.filter(role => (mode === 'demo' || ['poi_manager', 'admin', 'super_admin'].includes(role.role_id)) && role.level > 0 && (user?.role_id === 'super_admin' || role.level < level))
  const roleNames = new Map(data.roles.map(role => [role.role_id, role.name]))
  const roleCounts = new Map<string, number>()
  for (const account of data.accounts) {
    roleCounts.set(account.role_id, (roleCounts.get(account.role_id) ?? 0) + 1)
  }
  const summaryRoles = new Set([
    ...data.roles.filter(role => role.level > 0 && role.role_id !== 'local_admin').map(role => role.role_id),
    ...[...roleCounts.keys()].filter(id => id !== 'local_admin'),
  ])
  const search = query.trim().toLowerCase()
  const filteredAccounts = data.accounts.filter(account =>
    `${account.email} ${account.username || ''} ${account.full_name || ''}`.toLowerCase().includes(search) &&
    (!roleFilter || account.role_id === roleFilter) && (!status || account.status === status))
  const pagination = usePagination(filteredAccounts)

  function open(account?: Account) { setCreating(!account); setDraft(account ? { ...account } : { user_id: uid('user'), email: '', full_name: '', role_id: choices.find(role => role.role_id !== 'super_admin')?.role_id || choices[0]?.role_id || '', status: 'pending_activation', created_at: stamp(), invite_expires_at: new Date(Date.now() + 7 * 86400000).toISOString() }) }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!draft) return
    try {
      if (roleLevel(draft.role_id) > level || draft.role_id === 'user') throw new Error('Không được gán vai trò này.')
      const original = data.accounts.find(account => account.user_id === draft.user_id)
      if (!creating && original && (roleLevel(original.role_id) > level || (mode === 'live' && original.user_id === user?.user_id && original.role_id !== draft.role_id))) throw new Error('Không được đổi vai trò của chính mình hoặc người cấp cao hơn.')
      if (creating && data.accounts.some(account => account.email.toLowerCase() === draft.email.trim().toLowerCase())) throw new Error('Email đã tồn tại.')
      const body = creating ? { email: draft.email.trim(), role_id: draft.role_id, full_name: draft.full_name } : { full_name: draft.full_name, ...(original?.role_id !== draft.role_id ? { role_id: draft.role_id } : {}) }
      const result = await mutate<Invitation>({ permission: creating ? 'user.create' : 'user.edit', path: creating ? '/admin/users/invite' : `/admin/users/${draft.user_id}`, method: creating ? 'POST' : 'PUT', body, action: creating ? 'user.invite' : 'user.update', target: draft.user_id, before: original ? { role_id: original.role_id } : null, after: { role_id: draft.role_id, status: draft.status }, demo: current => ({ ...current, accounts: creating ? [...current.accounts, { ...draft, email: draft.email.trim() }] : current.accounts.map(account => account.user_id === draft.user_id ? draft : account) }) }); setDraft(null); if (creating && result?.activation_path) setInvitation(result); if (result?.delivery === 'failed') toast.warning('Đã lưu tài khoản. Gửi email thất bại, bạn có thể cấp lại link.')
      else toast.success(creating ? mode === 'demo' ? 'Đã lưu lời mời demo.' : 'Đã tạo tài khoản và gửi email thiết lập mật khẩu.' : 'Đã cập nhật tài khoản.')
    } catch (error) { toast.error((error as Error).message) }
  }
  async function reissueInvitation() {
    if (!reissuing) return
    const userId = reissuing.user_id
    try {
      const result = await mutate<Invitation>({
        permission: 'user.create',
        path: `/admin/users/${encodeURIComponent(userId)}/reissue-invitation`,
        method: 'POST',
        action: 'user.reissue_invitation',
        target: userId,
        demo: current => current,
      })
      if (!result?.activation_path) return
      setReissuing(null)
      setInvitation(result)
      if (result.delivery === 'failed') toast.warning('Đã cấp link mới. Gửi email thất bại, bạn có thể thử lại.')
      else toast.success('Đã cấp link mới và gửi email.')
    } catch (error) {
      toast.error((error as Error).message)
    }
  }
  async function confirmAccountAction() {
    if (!accountAction) return
    const { account, action } = accountAction
    const reset = action === 'send-password-reset'
    try {
      const result = await mutate<Delivery>({
        permission: reset ? 'user.edit' : 'user.deactivate',
        path: `/admin/users/${encodeURIComponent(account.user_id)}/${action}`,
        method: reset ? 'POST' : 'PUT',
        action: reset ? 'user.request_password_reset' : `user.${action}`,
        target: account.user_id,
        demo: current => current,
      })
      setAccountAction(null)
      if (result?.delivery === 'failed') toast.warning('Đã ghi nhận yêu cầu. Gửi email thất bại, bạn có thể thử lại.')
      else toast.success(reset ? 'Đã gửi link đặt lại mật khẩu.' : action === 'lock' ? 'Đã khóa tài khoản.' : 'Đã mở khóa tài khoản.')
    } catch (error) {
      toast.error((error as Error).message)
    }
  }
  async function deactivate() {
    if (!deactivating) return
    try {
      if (deactivating.user_id === user?.user_id || roleLevel(deactivating.role_id) > level || (deactivating.role_id === 'super_admin' && data.accounts.filter(account => account.role_id === 'super_admin' && account.status === 'active').length <= 1)) throw new Error('Không thể vô hiệu hóa bản thân, người cấp cao hơn hoặc Super Admin hoạt động cuối cùng.')
      await mutate({ permission: 'user.deactivate', path: `/admin/users/${deactivating.user_id}/deactivate`, method: 'PUT', action: 'user.deactivate', target: deactivating.user_id, before: { status: deactivating.status }, after: { status: 'deactivated' }, demo: current => ({ ...current, accounts: current.accounts.map(account => account.user_id === deactivating.user_id ? { ...account, status: 'deactivated' } : account) }) }); setDeactivating(null); toast.success('Đã vô hiệu hóa tài khoản.')
    } catch (error) { toast.error((error as Error).message) }
  }
  const actionLabel = accountAction?.action === 'lock' ? 'Khóa tài khoản' : accountAction?.action === 'unlock' ? 'Mở khóa tài khoản' : 'Gửi link đặt lại mật khẩu'
  return (
    <div className="accounts-page">
      <div className="accounts-intro">
        <Heading title="Tài khoản quản trị" detail="Quản lý tài khoản, vai trò và trạng thái truy cập.">
          {can('user.create') && (
            <button type="button" className="primary-button" onClick={() => open()}><Plus size={16} aria-hidden="true" /> Thêm tài khoản</button>
          )}
        </Heading>
      </div>

      {!!summaryRoles.size && (
        <section className="accounts-role-summary" aria-label="Số tài khoản theo vai trò">
          {[...summaryRoles].map(roleId => (
            <div className="accounts-role-card" key={roleId} data-role={roleId}>
              <span className="accounts-role-icon"><ShieldCheck size={20} aria-hidden="true" /></span>
              <h2>{roleNames.get(roleId) ?? roleId}</h2>
              <strong>{roleCounts.get(roleId) ?? 0}</strong>
            </div>
          ))}
        </section>
      )}

      <section className="panel accounts-directory">
        <header className="accounts-directory-header">
          <h2>Danh sách tài khoản</h2>
          <p>{filteredAccounts.length === data.accounts.length ? data.accounts.length : `${filteredAccounts.length} / ${data.accounts.length}`} tài khoản</p>
          <div className="accounts-filters">
            <label className="accounts-search">
              <Search size={17} aria-hidden="true" />
              <input type="search" aria-label="Tìm tài khoản" placeholder="Tên đăng nhập, email hoặc họ tên…" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <AdminSelect className="select-control" aria-label="Vai trò" value={roleFilter} onValueChange={selectedValue => setRoleFilter(selectedValue)}>
              <option value="">Tất cả vai trò</option>
              {[...roleCounts.keys()].map(roleId => <option key={roleId} value={roleId}>{roleNames.get(roleId) ?? roleId}</option>)}
            </AdminSelect>
            <AdminSelect className="select-control" aria-label="Trạng thái" value={status} onValueChange={selectedValue => setStatus(selectedValue)}>
              <option value="">Tất cả trạng thái</option>
              <option value="pending_activation">Chờ kích hoạt</option>
              <option value="active">Hoạt động</option>
              <option value="locked">Đã khóa</option>
              <option value="deactivated">Vô hiệu hóa</option>
            </AdminSelect>
          </div>
        </header>

        {pagination.rows.length ? (
          <div className="table-wrap accounts-table">
            <table>
              <thead><tr>{['Tài khoản', 'Liên hệ', 'Vai trò', 'Hoạt động gần nhất', 'Trạng thái', 'Hành động'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>
                {pagination.rows.map(account => {
                  const pending = account.status === 'pending_activation'
                  const displayStatus = pending && account.account_status === 'active' ? 'active' : account.status
                  const identity = account.full_name || account.username || account.email
                  const canManage = user?.role_id === 'super_admin' || roleLevel(account.role_id) < level
                  const isSelf = account.user_id === user?.user_id
                  const liveSuperAdmin = mode === 'live' && user?.role_id === 'super_admin' && (account.status === 'active' || account.status === 'locked')
                  const lockAction = account.status === 'locked' ? 'unlock' : 'lock'
                  const canReissue = mode === 'live' && pending && can('user.create') && canManage
                  const canLock = liveSuperAdmin && !isSelf && can('user.deactivate')
                  const canReset = liveSuperAdmin && can('user.edit')
                  const canDeactivate = can('user.deactivate') && !isSelf && account.status !== 'deactivated' && canManage
                  return (
                    <tr key={account.user_id}>
                      <td data-label="Tài khoản"><div className="accounts-identity">
                        <span className="accounts-avatar" aria-hidden="true">{identity.trim().charAt(0).toLocaleUpperCase('vi') || '?'}</span>
                        <div><strong>{identity}</strong><small title={`${account.username ? `@${account.username} · ` : ''}${account.user_id}`}>{account.username ? `@${account.username} · ` : ''}{account.user_id}</small></div>
                      </div></td>
                      <td data-label="Liên hệ">{account.email}{pending && account.invite_expires_at && <small className="accounts-cell-note">Hạn mời {dateLabel(account.invite_expires_at)}</small>}</td>
                      <td data-label="Vai trò"><span className="accounts-role-badge" data-role={account.role_id}>{roleNames.get(account.role_id) ?? account.role_id}</span></td>
                      <td data-label="Hoạt động gần nhất"><span>{account.last_login_at ? dateLabel(account.last_login_at) : 'Chưa đăng nhập'}</span><small className="accounts-cell-note">Tạo {dateLabel(account.created_at)}</small></td>
                      <td data-label="Trạng thái"><Status value={displayStatus} />{pending && displayStatus === 'active' && <small className="accounts-cell-note">Chưa đặt mật khẩu lần đầu</small>}</td>
                      <td data-label="Hành động"><div className="account-row-actions">
                        {can('user.edit') && (isSelf || canManage) && <button type="button" className="secondary-button" disabled={busy} onClick={() => open(account)}><Pencil size={14} aria-hidden="true" /> Sửa</button>}
                        {(canReissue || canLock || canReset || canDeactivate) && <Menu.Root>
                          <Menu.Trigger className="secondary-button" disabled={busy} aria-label={`Thêm thao tác cho ${identity}`}><MoreHorizontal size={16} aria-hidden="true" /> Thêm</Menu.Trigger>
                          <Menu.Portal><Menu.Positioner className="account-menu-positioner" align="end" sideOffset={6}>
                            <Menu.Popup className="account-menu">
                              {canReissue && <Menu.Item className="account-menu-item" disabled={busy} onClick={() => setReissuing(account)}><Mail size={16} aria-hidden="true" />Cấp lại link kích hoạt</Menu.Item>}
                              {canReset && <Menu.Item className="account-menu-item" disabled={busy} onClick={() => setAccountAction({ account, action: 'send-password-reset' })}><Mail size={16} aria-hidden="true" />Gửi link đặt lại mật khẩu</Menu.Item>}
                              {canLock && <Menu.Item className="account-menu-item" data-danger={lockAction === 'lock' || undefined} disabled={busy} onClick={() => setAccountAction({ account, action: lockAction })}>{lockAction === 'lock' ? <Lock size={16} aria-hidden="true" /> : <LockOpen size={16} aria-hidden="true" />}{lockAction === 'lock' ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}</Menu.Item>}
                              {canDeactivate && <Menu.Item className="account-menu-item" data-danger disabled={busy} onClick={() => setDeactivating(account)}><UserX size={16} aria-hidden="true" />Vô hiệu hóa</Menu.Item>}
                            </Menu.Popup>
                          </Menu.Positioner></Menu.Portal>
                        </Menu.Root>}
                      </div></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty text={data.accounts.length ? 'Không tìm thấy tài khoản phù hợp.' : 'Chưa có tài khoản.'} />}
        {pagination.controls}
      </section>
      {invitation && <CrudDialog title="Lời mời đã tạo" onClose={() => setInvitation(null)}><Notice>{invitation.delivery === 'sent' ? 'Đã gửi email thiết lập mật khẩu.' : 'Gửi email thất bại. Bạn có thể cấp lại link để thử gửi lại.'} Liên kết dùng một lần. Chỉ chia sẻ riêng cho người được mời.</Notice><Field label="Tên đăng nhập"><input readOnly value={invitation.username} /></Field><Field label="Liên kết kích hoạt"><input readOnly value={new URL(invitation.activation_path, window.location.origin).href} onFocus={event => event.currentTarget.select()} /></Field></CrudDialog>}
      {draft && <CrudDialog title={creating ? 'Tạo tài khoản' : 'Sửa tài khoản'} onClose={() => { if (!busy) setDraft(null) }}><form className="admin-form" onSubmit={save}><Field label="Email (không thể đổi sau khi mời)"><input type="email" required disabled={!creating} value={draft.email} onChange={event => setDraft({ ...draft, email: event.target.value })} /></Field><Field label="Họ tên"><input value={draft.full_name || ''} onChange={event => setDraft({ ...draft, full_name: event.target.value })} /></Field><Field label="Vai trò"><AdminSelect disabled={mode === 'live' && draft.user_id === user?.user_id} value={draft.role_id} onValueChange={selectedValue => setDraft({ ...draft, role_id: selectedValue })}>{!choices.some(role => role.role_id === draft.role_id) && <option value={draft.role_id}>{draft.role_id}</option>}{choices.map(role => <option key={role.role_id} value={role.role_id}>{role.name} · Cấp {role.level}</option>)}</AdminSelect></Field><Status value={draft.status} />{creating && <Notice>Người được mời sẽ nhận link qua email để tự thiết lập mật khẩu.</Notice>}<button className="primary-button" disabled={busy}>{creating ? 'Tạo tài khoản' : 'Lưu thay đổi'}</button></form></CrudDialog>}
      {accountAction && <CrudDialog title={actionLabel} onClose={() => { if (!busy) setAccountAction(null) }}><p>Tài khoản: {accountAction.account.email}</p>{accountAction.action === 'lock' && <Notice>Phiên đăng nhập hiện tại sẽ bị thu hồi.</Notice>}<button type="button" className="primary-button" disabled={busy} onClick={() => void confirmAccountAction()}>Xác nhận</button></CrudDialog>}
      {reissuing && <CrudDialog title="Cấp lại link kích hoạt" onClose={() => { if (!busy) setReissuing(null) }}><p>Link cũ của {reissuing.email} sẽ hết hiệu lực ngay khi cấp link mới.</p><button className="primary-button" disabled={busy} onClick={() => void reissueInvitation()}>Xác nhận cấp lại</button></CrudDialog>}
      {deactivating && <CrudDialog title="Vô hiệu hóa tài khoản" onClose={() => { if (!busy) setDeactivating(null) }}><p>{deactivating.email} sẽ bị từ chối truy cập ngay, kể cả token chưa hết hạn.</p><button className="danger-button" disabled={busy} onClick={() => void deactivate()}>Xác nhận vô hiệu hóa</button></CrudDialog>}
    </div>
  )
}
