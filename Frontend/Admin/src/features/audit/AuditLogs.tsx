import { ListSearch } from '../../shared/ListSearch'
import { matchesSearch } from '../../shared/search'
import { AdminSelect } from '../../shared/AdminSelect'
import { AuditEntry, targetLabel } from './AuditEntry'
import { auditActions, auditFieldLabel } from './presentation'
import { toast } from 'sonner'
import { useState, type FormEvent } from 'react'
import { dateLabel, poiName, useAdmin } from '../../admin/store'
import type { Audit } from '../../admin/types'
import { api } from '../../admin/api'
import { downloadApi, downloadCsv, Empty, Field, Heading, saveBlob, usePagination } from '../../shared/ui'
import './audit-filters.css'

export function AuditLogs() {
  const { data, mode, can } = useAdmin()
  const [textQuery, setTextQuery] = useState('')
  const [actor, setActor] = useState('')
  const [action, setAction] = useState('')
  const [target, setTarget] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [format, setFormat] = useState('csv')
  const [remote, setRemote] = useState<Audit[] | null>(null)

  const [pending, setPending] = useState(false)
  const knownLogs = [...data.audit, ...(remote ?? [])]
  const actorOptions = new Map(knownLogs.map(log => [log.actor_user_id, log.actor_email || 'Tài khoản không còn hoạt động']))
  for (const account of data.accounts) actorOptions.set(account.user_id, account.full_name ? `${account.full_name} (${account.email})` : account.email)
  const actionOptions = new Map(Object.entries(auditActions))
  for (const log of knownLogs) if (!actionOptions.has(log.action)) actionOptions.set(log.action, auditFieldLabel(log.action, []))
  const targetOptions = new Map(knownLogs.map(log => [log.target_id, `${targetLabel(log, { ...data, audit: knownLogs })} · ${dateLabel(log.timestamp)}`]))
  for (const poi of data.pois) targetOptions.set(poi.poi_id, `Địa điểm · ${poiName(poi)}`)
  for (const zone of data.zones) targetOptions.set(zone.zone_id, `Khu vực · ${zone.name}`)
  for (const tour of data.tours) targetOptions.set(tour.tour_id, `Tour · ${tour.name}`)
  for (const account of data.accounts) targetOptions.set(account.user_id, `Tài khoản · ${account.full_name || account.email}`)
  for (const role of data.roles) targetOptions.set(role.role_id, `Vai trò · ${role.name}`)
  for (const language of data.languages) targetOptions.set(language.code, `Ngôn ngữ · ${language.native_name}`)
  targetOptions.set('geofence_radius_m', 'Bán kính nhận diện chung')
  const options = (items: Map<string, string>) => [...items].filter(([value]) => value).sort((a, b) => a[1].localeCompare(b[1], 'vi'))
  function params() { const query = new URLSearchParams(); if (actor) query.set('actor', actor); if (action) query.set('action', action); if (target) query.set('target_id', target); if (from) query.set('from', new Date(`${from}T00:00:00+07:00`).toISOString()); if (to) query.set('to', new Date(`${to}T23:59:59.999+07:00`).toISOString()); return query }
  const rows = (mode === 'live' ? remote ?? data.audit : data.audit.filter(log => (!actor || log.actor_user_id === actor) && (!action || log.action === action) && (!target || log.target_id === target) && (!from || new Date(log.timestamp) >= new Date(`${from}T00:00:00+07:00`)) && (!to || new Date(log.timestamp) <= new Date(`${to}T23:59:59.999+07:00`)))).slice().sort((first, second) => second.timestamp.localeCompare(first.timestamp))
  const pagination = usePagination(rows.filter(log => matchesSearch(textQuery, actorOptions.get(log.actor_user_id), actionOptions.get(log.action), targetLabel(log, { ...data, audit: knownLogs }), log.actor_email)))
  async function search(event: FormEvent) {
    event.preventDefault(); if (from && to && from > to) { toast.error('Ngày bắt đầu phải trước ngày kết thúc.'); return }
    setPending(true)
    try { if (mode === 'live') { const items: Audit[] = []; const query = params(); query.set('page_size', '100'); for (let page = 1; ; page++) { query.set('page', String(page)); const result = await api<{ items: Audit[]; total: number }>(`/admin/audit-logs?${query}`); items.push(...result.items); if (items.length >= result.total || !result.items.length) break } setRemote(items) } } catch (error) { toast.error((error as Error).message) } finally { setPending(false) }
  }
  async function exportLogs() {
    if (from && to && from > to) { toast.error('Khoảng ngày không hợp lệ.'); return }
    setPending(true)
    try {
      if (rows.length > 100000) throw new Error('Tối đa 100.000 dòng. Hãy thu hẹp khoảng thời gian.')
      if (mode === 'live') { const query = params(); query.set('format', format); await downloadApi(`/admin/audit-logs/export?${query}`, `audit-logs.${format}`) }
      else if (format === 'json') saveBlob(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }), 'demo-audit-logs.json')
      else downloadCsv('demo-audit-logs.csv', [['timestamp', 'actor_user_id', 'action', 'target_id', 'before', 'after'], ...rows.map(log => [log.timestamp, log.actor_user_id, log.action, log.target_id, JSON.stringify(log.before), JSON.stringify(log.after)])])
    } catch (error) { toast.error((error as Error).message) } finally { setPending(false) }
  }
  return <>
    <Heading title="Nhật ký thao tác" detail="Theo dõi ai đã làm gì và khi nào. Thời gian hiển thị theo giờ Việt Nam.">
      {can('audit.export') && <>
        <AdminSelect className="select-control" aria-label="Định dạng xuất" value={format} onValueChange={setFormat}><option value="csv">CSV</option><option value="json">JSON</option></AdminSelect>
        <button className="secondary-button" disabled={pending} onClick={() => void exportLogs()}>Xuất nhật ký</button>
      </>}
    </Heading>
    <section className="panel">
      <form onSubmit={search}>
        <fieldset className="audit-filters" disabled={pending}>
          <Field label="Người thực hiện">
            <AdminSelect aria-label="Người thực hiện" value={actor} onValueChange={setActor}>
              <option value="">Tất cả người thực hiện</option>
              {options(actorOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </AdminSelect>
          </Field>
          <Field label="Thao tác">
            <AdminSelect aria-label="Thao tác" value={action} onValueChange={setAction}>
              <option value="">Tất cả thao tác</option>
              {options(actionOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </AdminSelect>
          </Field>
          <Field label="Đối tượng liên quan">
            <AdminSelect aria-label="Đối tượng liên quan" value={target} onValueChange={setTarget}>
              <option value="">Tất cả đối tượng</option>
              {options(targetOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </AdminSelect>
          </Field>
          <Field label="Từ ngày"><input type="date" value={from} onChange={event => setFrom(event.target.value)} /></Field>
          <Field label="Đến ngày"><input type="date" min={from} value={to} onChange={event => setTo(event.target.value)} /></Field>
          <div className="audit-filter-actions">
            <button className="primary-button" disabled={pending}>{pending ? 'Đang lọc…' : 'Lọc nhật ký'}</button>
            <button type="button" className="secondary-button" onClick={() => { setActor(''); setAction(''); setTarget(''); setFrom(''); setTo(''); setTextQuery(''); setRemote(null) }}>Bỏ bộ lọc</button>
          </div>
        </fieldset>
        <p className="audit-filter-help">Chọn điều kiện rồi bấm Lọc nhật ký. Danh sách đối tượng gồm dữ liệu hiện có và đối tượng trong nhật ký đã tải.</p>
      </form>
      <div className="filter-row"><ListSearch value={textQuery} onChange={setTextQuery} placeholder="Tìm tên người, thao tác hoặc đối tượng trong kết quả…" /></div>
      {pagination.rows.map(log => <AuditEntry key={log.log_id} log={log} />)}
      {!pagination.rows.length && <Empty text="Không có nhật ký phù hợp. Hãy thử bỏ bớt điều kiện lọc." />}
      {pagination.controls}
    </section>
  </>
}
