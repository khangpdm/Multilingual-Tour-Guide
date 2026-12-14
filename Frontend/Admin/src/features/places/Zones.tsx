import { toast } from 'sonner'
import { DetailDialog } from '../../shared/DetailDialog'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Info, Package, Plus } from 'lucide-react'
import { dateLabel, uid, useAdmin } from '../../admin/store'
import type { OfflineRelease, Zone } from '../../admin/types'
import { listAll } from '../../admin/api'
import { GeofenceConfig } from './GeofenceConfig'
import { ZoneBoundaryMap } from './ZoneBoundaryMap'
import { ZonePoiAudioDialog } from './ZonePoiAudioDialog'
import { Empty, Field, Heading, Notice, Status, usePagination } from '../../shared/ui'
import { boundaryBounds, boundaryError, validBounds, type Vertex } from './zoneGeometry'
import './zones.css'

type ZonePack = OfflineRelease & { latest_built_at: string | null }
const packStatuses = {
  building: 'Đang đóng gói', ready: 'Chờ phát hành', published: 'Đã cập nhật',
  superseded: 'Đã thay thế / thu hồi', failed: 'Thất bại',
}

export function Zones() {
  const { data, can, mode } = useAdmin()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [packs, setPacks] = useState<ZonePack[] | null>(null)
  const [packError, setPackError] = useState('')
  const showPacks = mode === 'live' && can('offline.view')

  useEffect(() => {
    if (!showPacks) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const result = await listAll<ZonePack>('/admin/offline-packs?latest_per_zone=true')
        if (cancelled) return
        setPacks(result)
        setPackError('')
        if (result.some(pack => pack.status === 'building' ||
          (pack.status === 'ready' && !pack.error && pack.latest_built_at &&
            Date.now() - Date.parse(pack.latest_built_at) < 60_000))) {
          timer = setTimeout(load, 5000)
        }
      } catch (error) {
        if (!cancelled) setPackError((error as Error).message)
      }
    }
    void load()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [showPacks, data.zones])

  const packsByZone = new Map(packs?.map(pack => [pack.zone_id, pack]))
  const visibleZones = data.zones.filter(zone => zone.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')))

  const pagination = usePagination(visibleZones)
  const activePoiCounts = new Map<string, number>()
  for (const poi of data.pois) {
    if (poi.status === 'active') activePoiCounts.set(poi.zone_id, (activePoiCounts.get(poi.zone_id) ?? 0) + 1)
  }

  return <>
    <Heading title="Khu vực" detail="Quản lý khu vực tham quan và các gói tải ngoại tuyến.">
      {can('system.manage_constants') && <button className="primary-button" onClick={() => navigate('/zones/new')}>+ Tạo khu vực</button>}
    </Heading>
    <GeofenceConfig />
    <div className="zone-toolbar">
      <span>{visibleZones.length} khu vực</span>
      <input className="select-control" aria-label="Tìm khu vực" placeholder="Tìm theo tên khu vực…" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {showPacks && packError && <Notice>Không tải được thông tin gói offline. {packError}</Notice>}
    {pagination.rows.length > 0 && <section className="panel zone-directory" aria-label="Danh sách khu vực">
      <div className="table-wrap zone-table">
        <table>
          <thead><tr>
            <th scope="col">Khu vực</th>
            <th scope="col">POI công khai</th>
            <th scope="col">Trạng thái</th>
            {showPacks && <th scope="col">Gói offline</th>}
            <th scope="col">Zoom</th>
          </tr></thead>
          <tbody>{pagination.rows.map(zone => {
            const pack = packsByZone.get(zone.zone_id)
            const totalSize = pack?.common_size_bytes == null || pack.languages.some(part => part.size_bytes == null)
              ? null : pack.languages.reduce((sum, part) => sum + (part.size_bytes ?? 0), pack.common_size_bytes)
            return (
              <tr key={zone.zone_id} className="zone-row-clickable" role="link" tabIndex={0} aria-label={`Mở chi tiết khu vực ${zone.name}`} onClick={() => navigate(`/zones/${zone.zone_id}/edit`)} onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); navigate(`/zones/${zone.zone_id}/edit`) }
              }}>
                <th scope="row">{zone.name}</th>
                <td>{zone.poi_count ?? activePoiCounts.get(zone.zone_id) ?? 0}</td>
                <td><Status value={zone.is_active ? 'active' : 'inactive'} /></td>
                {showPacks && <td>{pack ? (
                  <>
                    <strong>v{pack.version} · {pack.outdated ? 'Đã lỗi thời' : packStatuses[pack.status]}</strong>
                    <small>{[totalSize == null ? null : `${(totalSize / 1024 / 1024).toFixed(2)} MB`, pack.latest_built_at ? dateLabel(pack.latest_built_at) : null].filter(Boolean).join(' · ')}</small>
                  </>
                ) : <small>{packError ? 'Chưa khả dụng' : packs ? 'Chưa có gói' : 'Đang tải…'}</small>}</td>}
                <td>{zone.map_region.min_zoom}–{zone.map_region.max_zoom}</td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      {visibleZones.length > 20 && pagination.controls}
    </section>}
    {!visibleZones.length && <Empty text={query.trim() ? 'Không tìm thấy khu vực phù hợp.' : 'Chưa có khu vực.'} />}
  </>
}
export function ZoneEditor({ id }: { id: string }) {
  const { data, can, mutate, busy, mode } = useAdmin()
  const navigate = useNavigate()
  const original = data.zones.find(zone => zone.zone_id === id)
  const [draft, setDraft] = useState<Zone>(original ? structuredClone(original) : { zone_id: uid('zone'), name: '', map_region: { bbox: [106.68, 10.76, 106.72, 10.80], min_zoom: 11, max_zoom: 16 }, is_active: true })
  const [boundaryText, setBoundaryText] = useState(original?.boundary ? JSON.stringify(original.boundary, null, 2) : '')
  const [mapEditing, setMapEditing] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const zonePois = data.pois.filter(poi => poi.zone_id === id)
  const activeLanguages = data.languages.filter(language => language.is_active)
  const readOnly = !can('system.manage_constants') || busy
  let boundary: Vertex[] = []
  let boundaryIssue = ''
  try {
    const parsed: unknown = boundaryText.trim() ? JSON.parse(boundaryText) : null
    if (parsed !== null) {
      if (!Array.isArray(parsed) || !parsed.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) boundaryIssue = 'Ranh giới cần là danh sách các cặp kinh độ và vĩ độ.'
      else { boundary = parsed as Vertex[]; boundaryIssue = boundaryError(boundary) }
    }
  } catch { boundaryIssue = 'Dữ liệu ranh giới chưa đúng định dạng JSON.' }

  function setBoundary(points: Vertex[]) {
    setBoundaryText(points.length ? JSON.stringify(points) : '')
    if (points.length) setDraft(current => ({ ...current, map_region: { ...current.map_region, bbox: boundaryBounds(points) } }))
    setErrors(current => ({ ...current, region: '' }))
  }

  if (id !== 'new' && !original) return <Empty text="Không tìm thấy khu vực." />
  async function save(event: FormEvent) {
    event.preventDefault()
    if (readOnly || mapEditing) return
    const nextErrors: Record<string, string> = {}
    if (!draft.name.trim() || draft.name.length > 100) nextErrors.name = 'Nhập tên khu vực từ 1 đến 100 ký tự.'
    else if (data.zones.some(zone => zone.zone_id !== draft.zone_id && zone.name.toLocaleLowerCase('vi') === draft.name.trim().toLocaleLowerCase('vi'))) nextErrors.name = 'Tên khu vực đã tồn tại. Hãy chọn tên khác.'
    if (!validBounds(draft.map_region.bbox)) nextErrors.region = 'Khung tọa độ chưa hợp lệ. Mỗi chiều tối đa 1°. Hãy vẽ lại vùng hoặc chỉnh trong Thiết lập nâng cao.'
    else if (boundaryIssue) nextErrors.region = boundaryIssue
    else if (boundary.some(([lng, lat]) => lng < draft.map_region.bbox[0] || lng > draft.map_region.bbox[2] || lat < draft.map_region.bbox[1] || lat > draft.map_region.bbox[3])) nextErrors.region = 'Ranh giới nằm ngoài khung tọa độ. Hãy hoàn tất sửa ranh giới để tính lại khung.'
    if (![draft.map_region.min_zoom, draft.map_region.max_zoom].every(value => Number.isInteger(value) && value >= 0 && value <= 22) || draft.map_region.min_zoom > draft.map_region.max_zoom) nextErrors.region = 'Mức zoom phải là số nguyên từ 0 đến 22; zoom nhỏ nhất không vượt zoom lớn nhất. Chỉnh trong Thiết lập nâng cao.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    try {
      const names = Object.fromEntries(Object.entries(draft.names ?? {}).map(([locale, name]) => [locale, name.trim()]).filter(([, name]) => name))
      const body = { name: draft.name.trim(), names, description: draft.description?.trim() || null, cover_image: draft.cover_image || null, map_region: draft.map_region, is_active: draft.is_active, boundary: boundary.length ? boundary : null }
      await mutate({ permission: 'system.manage_constants', path: original ? '/admin/zones/' + id : '/admin/zones', method: original ? 'PUT' : 'POST', body, action: original ? 'zone.update' : 'zone.create', target: draft.zone_id, before: original, after: body, demo: current => ({ ...current, zones: original ? current.zones.map(zone => zone.zone_id === id ? { ...draft, ...body } : zone) : [...current.zones, { ...draft, ...body }] }) })
      toast.success(original ? 'Đã lưu khu vực.' : 'Đã tạo khu vực.')
      navigate('/zones')
    } catch (error) { setErrors(current => ({ ...current, save: (error as Error).message })); toast.error((error as Error).message) }
  }
  return <form className="zone-editor admin-form" onSubmit={save} noValidate>
    <div className="zone-editor-content">
      <section className="zone-editor-info" aria-label="Thông tin khu vực">
        <h3 className="zone-section-title"><span>1</span>Thông tin khu vực</h3>
        <Field label="Tên khu vực *"><input autoFocus required maxLength={100} disabled={readOnly} placeholder="Ví dụ: Trung tâm Quận 1" value={draft.name} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'zone-name-error' : undefined} onChange={event => { setDraft({ ...draft, name: event.target.value }); setErrors(current => ({ ...current, name: '' })) }} /></Field>
        {errors.name ? <p id="zone-name-error" className="admin-error" role="alert">{errors.name}</p> : <p className="zone-field-hint">Dùng tên ngắn gọn, dễ nhận biết.</p>}
        <Field label="Mô tả · Không bắt buộc"><textarea rows={3} maxLength={2000} disabled={readOnly} placeholder="Giới thiệu ngắn về khu vực tham quan…" value={draft.description ?? ''} onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
        <DetailDialog title="Tên đa ngôn ngữ" actionLabel="Chỉnh sửa" closeLabel="Xong" className="zone-editor-option">
          <div className="admin-form">{activeLanguages.map(language => <Field key={language.code} label={language.native_name}><input maxLength={100} disabled={readOnly} placeholder={draft.name || 'Tên khu vực'} value={draft.names?.[language.code] ?? ''} onChange={event => setDraft({ ...draft, names: { ...draft.names, [language.code]: event.target.value } })} /></Field>)}
          {!activeLanguages.length && <Empty text="Chưa có ngôn ngữ đang bật." />}</div>
        </DetailDialog>
        <label className="zone-active-switch"><span><strong>Khu vực đang bật</strong><small>Cho phép quản lý và sử dụng khu vực.</small></span><input type="checkbox" role="switch" checked={draft.is_active} disabled={readOnly} onChange={event => setDraft({ ...draft, is_active: event.target.checked })} /><i aria-hidden="true" /></label>
        {original?.is_active && !draft.is_active && <Notice>Muốn tắt khu vực, hãy chuyển hoặc lưu trữ toàn bộ điểm tham quan đang hoạt động trong khu vực.</Notice>}
        <fieldset disabled={mapEditing}>
          <DetailDialog title="Thiết lập nâng cao" detail="Tọa độ, mức zoom và dữ liệu ranh giới." actionLabel="Mở" size="wide" closeLabel="Xong" className="zone-editor-option">
            <div className="admin-form">
              <div className="form-grid">{['Kinh độ nhỏ nhất', 'Vĩ độ nhỏ nhất', 'Kinh độ lớn nhất', 'Vĩ độ lớn nhất'].map((label, index) => <Field key={label} label={label}><input required disabled={readOnly} type="number" step="any" min={index % 2 ? -90 : -180} max={index % 2 ? 90 : 180} value={Number.isFinite(draft.map_region.bbox[index]) ? draft.map_region.bbox[index] : ''} onChange={event => setDraft({ ...draft, map_region: { ...draft.map_region, bbox: draft.map_region.bbox.map((value, position) => position === index ? event.target.valueAsNumber : value) } })} /></Field>)}
              {(['min_zoom', 'max_zoom'] as const).map(key => <Field key={key} label={key === 'min_zoom' ? 'Zoom nhỏ nhất' : 'Zoom lớn nhất'}><input required disabled={readOnly} type="number" min={0} max={22} step={1} value={Number.isFinite(draft.map_region[key]) ? draft.map_region[key] : ''} onChange={event => setDraft({ ...draft, map_region: { ...draft.map_region, [key]: event.target.valueAsNumber } })} /></Field>)}</div>
              <Field label="Ranh giới JSON · Cặp kinh độ, vĩ độ"><textarea rows={5} disabled={readOnly} value={boundaryText} onChange={event => setBoundaryText(event.target.value)} placeholder="Để trống để dùng khung tọa độ." /></Field>
              {boundaryIssue && <p className="admin-error" role="alert">{boundaryIssue}</p>}
              <Notice>Điểm cuối phải trùng điểm đầu. Khi vẽ hoặc sửa vùng trên bản đồ, khung tọa độ được tính tự động.</Notice>
            </div>
          </DetailDialog>
        </fieldset>
        <div className="zone-editor-tip"><strong>Khoanh vùng vừa đủ</strong><p>Chọn phạm vi bao quanh các điểm tham quan. Bạn có thể điều chỉnh ranh giới sau khi tạo.</p></div>
        {original && <div className="zone-editor-related"><ZonePoiAudioDialog pois={zonePois} languages={activeLanguages} />{original.is_active && mode === 'live' && can('offline.manage') && <button type="button" className="secondary-button" disabled={busy} onClick={() => navigate('/offline-packs?zone=' + encodeURIComponent(original.zone_id))}><Package size={16} aria-hidden="true" />Gói offline của khu vực</button>}</div>}
      </section>
      <div className="zone-editor-map-column">
        <ZoneBoundaryMap bbox={draft.map_region.bbox} boundary={boundary} pois={data.pois} disabled={readOnly} onChange={setBoundary} onEditingChange={setMapEditing} />
        {(errors.region || boundaryIssue) && <p className="admin-error" role="alert">{errors.region || boundaryIssue}</p>}
        {errors.save && <p className="admin-error" role="alert">{errors.save}</p>}
      </div>
    </div>
    <footer className="zone-editor-footer">
      <p><Info size={16} aria-hidden="true" />{mapEditing ? 'Chọn Hoàn tất hoặc Hủy trên bản đồ trước khi lưu.' : 'Kiểm tra tên và ranh giới trước khi lưu khu vực.'}</p>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => navigate('/zones')}>{can('system.manage_constants') ? 'Hủy' : 'Đóng'}</button>
      {can('system.manage_constants') && <button type="submit" className="primary-button" disabled={busy || mapEditing}>{original ? <Check size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}{busy ? 'Đang lưu…' : original ? 'Lưu thay đổi' : 'Tạo khu vực'}</button>}
    </footer>
  </form>
}
