import { AdminSelect } from '../../shared/AdminSelect'
import { DetailDialog } from '../../shared/DetailDialog'
import { MapPin } from 'lucide-react'
import { AuditEntry } from '../audit/AuditEntry'
import { toast } from 'sonner'
import { useConfirmation } from '../../shared/notifications'
import { useEffect, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, assetUrl } from '../../admin/api'
import { dateLabel, emptyContent, poiName, stamp, uid, useAdmin } from '../../admin/store'
import type { AdministrativeAddress, Poi } from '../../admin/types'
import { ContentFields, PoiContentEditor } from './PoiContent'
import { PoiImages, PoiQr } from './PoiMedia'
import { categories, PoiReview } from './PoiReview'
import { PoiHistory } from './PoiHistory'
import { PoiLocationPicker } from './PoiLocationPicker'
import { VietnamAddressFields } from './VietnamAddressFields'
import { displayAddress, emptyAddress } from './administrativeAddress'
import { useCoordinateAddress } from './useCoordinateAddress'
import './poi-editor.css'
import { locationInZone, validLocation } from './location'
import { Empty, Field, Heading, Notice, Status, usePagination } from '../../shared/ui'

export function Pois() {
  const { data, can } = useAdmin()
  const navigate = useNavigate()
  const location = useLocation()
  const [query, setQuery] = useState('')
  const [zone, setZone] = useState('')
  const [status, setStatus] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState('updated_at_desc')
  const [missing, setMissing] = useState(new URLSearchParams(location.search).get('filter') === 'missing-audio')
  const rows = data.pois.filter(poi => Object.values(poi.content).some(content => content.name.toLowerCase().includes(query.toLowerCase())) && (!zone || poi.zone_id === zone) && (!status || poi.status === status) && (!category || poi.category === category) && (!missing || !poi.content.en?.audio_url)).sort((first, second) => sort === 'name_asc' ? poiName(first).localeCompare(poiName(second)) : sort === 'created_at_desc' ? second.created_at.localeCompare(first.created_at) : second.updated_at.localeCompare(first.updated_at))
  const pagination = usePagination(rows)
  return <>
    <Heading title="Địa điểm (POI)" detail="Nội dung tiếng Anh bắt buộc; thay đổi có hiệu lực ngay sau khi lưu.">{can('poi.create') && <button className="primary-button" onClick={() => navigate('/pois/new')}>+ Tạo POI</button>}</Heading>
    <section className="panel">
      <div className="filter-row poi-filters">
        <input className="select-control" aria-label="Tìm POI" placeholder="Tìm tên địa điểm…" value={query} onChange={event => setQuery(event.target.value)} />
        <AdminSelect className="select-control" aria-label="Khu vực" value={zone} onValueChange={selectedValue => setZone(selectedValue)}><option value="">Tất cả khu vực</option>{data.zones.map(item => <option key={item.zone_id} value={item.zone_id}>{item.name}</option>)}</AdminSelect>
        <AdminSelect className="select-control" aria-label="Trạng thái" value={status} onValueChange={selectedValue => setStatus(selectedValue)}><option value="">Tất cả trạng thái</option><option value="active">Hoạt động</option><option value="archived">Đã lưu trữ</option></AdminSelect>
        <AdminSelect className="select-control" aria-label="Danh mục" value={category} onValueChange={selectedValue => setCategory(selectedValue)}><option value="">Tất cả danh mục</option>{Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect>
        <AdminSelect className="select-control" aria-label="Sắp xếp" value={sort} onValueChange={selectedValue => setSort(selectedValue)}><option value="updated_at_desc">Mới cập nhật</option><option value="name_asc">Tên A–Z</option><option value="created_at_desc">Mới tạo</option></AdminSelect>
        <label className="admin-check"><input type="checkbox" checked={missing} onChange={event => setMissing(event.target.checked)} />Thiếu audio mặc định</label>
      </div>
      <div className="poi-card-grid">
        {pagination.rows.map(poi => {
          const cover = poi.cover_image || poi.images[0]
          const zoneName = data.zones.find(item => item.zone_id === poi.zone_id)?.name
          return (
            <article key={poi.poi_id} className="poi-list-card poi-row-clickable" role="link" tabIndex={0} aria-label={`Mở chi tiết ${poiName(poi)}`} onClick={() => navigate(`/pois/${poi.poi_id}`)} onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); navigate(`/pois/${poi.poi_id}`) }
            }}>
              <div className="poi-list-cover">
                <MapPin size={28} aria-hidden="true" />
                {cover && <img src={assetUrl(cover)} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}
              </div>
              <div className="poi-list-body">
                <div className="poi-list-title"><h2>{poiName(poi)}</h2><Status value={poi.status} /></div>
                <p>{[zoneName, categories[poi.category] || poi.category, `v${poi.content_version}`].filter(Boolean).join(' · ')}</p>
                <div className="poi-list-locales">
                  {data.languages.filter(language => language.is_active).map(language => (
                    <div className="locale-status" key={language.code}>
                      {language.code.toUpperCase()} <Status value={poi.content_status?.[language.code] || (poi.content[language.code]?.audio_url ? 'ready' : 'missing')} />
                    </div>
                  ))}
                </div>
                {!poi.content.en?.audio_url && <small>Chưa có audio mặc định tiếng Anh</small>}
                <div className="poi-list-footer">
                  <small>Cập nhật {dateLabel(poi.updated_at)}</small>
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {pagination.controls}
      {!rows.length && <Empty text="Không có địa điểm phù hợp." />}
    </section>
  </>
}

export function PoiEditor({ id }: { id: string }) {
  const confirmAction = useConfirmation()
  const { data, can, mutate, user, busy, mode } = useAdmin()
  const navigate = useNavigate()
  const original = data.pois.find(poi => poi.poi_id === id)
  const requestedZone = new URLSearchParams(useLocation().search).get('zone')
  const activeZones = data.zones.filter(zone => zone.is_active)
  const initialZone = activeZones.find(zone => zone.zone_id === requestedZone) ?? (activeZones.length === 1 ? activeZones[0] : undefined)
  const [draft, setDraft] = useState<Poi>(() => original ? structuredClone(original) : { poi_id: uid('poi'), zone_id: initialZone?.zone_id ?? '', category: 'heritage', location: { lat: Number.NaN, lng: Number.NaN }, geofence_radius_m: 30, priority: 0, content_version: 1, qr_code: null, status: 'active', images: [], content: { en: emptyContent() }, last_modified_by: user!.user_id, created_at: stamp(), updated_at: stamp() })
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState('Thông tin')
  function updateAddress(address: Omit<AdministrativeAddress, 'detail'>, detail?: string) {
    setDirty(true)
    setDraft(current => {
      const next = { ...address, detail: detail ?? current.administrative_address?.detail ?? current.content.en?.address ?? '' }
      return { ...current, administrative_address: next, content: { ...current.content, en: { ...(current.content.en || emptyContent()), address: displayAddress(next) } } }
    })
  }
  const addressLookup = useCoordinateAddress(address => updateAddress(address, address.detail))
  function chooseLocation(location: Poi['location']) {
    if (!validLocation(location) || (location.lat === draft.location.lat && location.lng === draft.location.lng)) return
    setDraft(current => ({ ...current, location }))
    setDirty(true)
    addressLookup.locate(location)
  }
  useEffect(() => { if (original && !dirty) setDraft(structuredClone(original)) }, [original, dirty])
  useEffect(() => {
    if (original || mode !== 'live') return
    let cancelled = false
    void api<{ radius_m: number }>('/admin/settings/geofence').then(result => { if (!cancelled) setDraft(current => ({ ...current, geofence_radius_m: result.radius_m })) }).catch(error => toast.error((error as Error).message))
    return () => { cancelled = true }
  }, [original, mode])
  const selectedZone = data.zones.find(zone => zone.zone_id === draft.zone_id)
  const zoneOptions = data.zones
    .filter(zone => zone.is_active || zone.zone_id === selectedZone?.zone_id)
    .map(zone => ({ value: zone.zone_id, label: zone.is_active ? zone.name : `${zone.name} (đã tắt)`, disabled: !zone.is_active }))
  const editable = can(original ? 'poi.edit' : 'poi.create') && original?.status !== 'archived'
  if (id !== 'new' && !original) return <Empty text="Không tìm thấy POI." />
  if (id === 'new' && !can('poi.create')) return <Empty text="Bạn không có quyền tạo POI." />
  async function save(event: FormEvent) {
    event.preventDefault()
    try {
      if (addressLookup.loading) throw new Error('Vui lòng chờ xác định địa chỉ hoặc chọn địa chỉ thủ công trước khi lưu.')
      const content = draft.content.en
      if (!selectedZone?.is_active) throw new Error('Vui lòng chọn một khu vực đang hoạt động.')
      if (!validLocation(draft.location)) throw new Error('Vui lòng chọn vị trí hợp lệ trên bản đồ.')
      if (!locationInZone(draft.location, selectedZone)) throw new Error('Vị trí nằm ngoài khu vực đã chọn. Hãy chọn lại trên bản đồ hoặc đổi khu vực.')
      if (!original && (!content?.name.trim() || !content.text.trim())) throw new Error('Cần tên và kịch bản tiếng Anh.')
      const body = { administrative_address: draft.administrative_address ?? undefined, category: draft.category, zone_id: draft.zone_id, location: draft.location, priority: draft.priority || 0, ...(!original ? { content: { en: { name: content.name.trim(), address: content.address || null, description: content.description || null, introduction: content.introduction || null, text: content.text.trim() } } } : {}) }
      const result = await mutate<{ poi: Poi }>({ permission: original ? 'poi.edit' : 'poi.create', path: original ? `/admin/pois/${id}` : '/admin/pois', method: original ? 'PUT' : 'POST', version: draft.content_version, body, action: original ? 'poi.update' : 'poi.create', target: draft.poi_id, demo: current => ({ ...current, pois: original ? current.pois.map(poi => poi.poi_id === id ? { ...draft, content_version: poi.content_version + 1, updated_at: stamp() } : poi) : [...current.pois, { ...draft, qr_code: crypto.randomUUID().replaceAll('-', '') }] }) })
      addressLookup.cancel()
      setDirty(false)
      toast.success('Đã lưu POI. Nội dung có hiệu lực ngay; kiểm tra trạng thái audio tiếng Anh.')
      if (!original) navigate(`/pois/${result?.poi.poi_id || draft.poi_id}`, { replace: true })
    } catch (error) { toast.error((error as Error).message) }
  }
  async function changeStatus() {
    if (!original) return
    const restoring = original.status === 'archived'
    if (!await confirmAction(restoring ? 'Khôi phục POI và giữ nguyên mã QR?' : 'Lưu trữ POI? QR sẽ ngừng có hiệu lực cho đến khi khôi phục.')) return
    try {
      await mutate({ permission: restoring ? 'content.restore' : 'poi.delete', path: `/admin/pois/${id}${restoring ? '/restore' : ''}`, method: restoring ? 'POST' : 'DELETE', version: original.content_version, action: restoring ? 'poi.restore' : 'poi.archive', target: id, demo: current => ({ ...current, pois: current.pois.map(poi => poi.poi_id === id ? { ...poi, status: restoring ? 'active' : 'archived', content_version: poi.content_version + 1 } : poi) }) })
      toast.success('Đã cập nhật trạng thái.')
    } catch (error) { toast.error((error as Error).message) }
  }
  return <>
    {original && can(original.status === 'archived' ? 'content.restore' : 'poi.delete') && <div className="admin-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void changeStatus()}>{original.status === 'archived' ? 'Khôi phục' : 'Lưu trữ'}</button>
    </div>}
    {original && <div className="poi-detail-summary">
      {original.cover_image && <img src={assetUrl(original.cover_image)} alt="Ảnh đại diện" onError={event => { event.currentTarget.hidden = true }} />}
      <Notice><Status value={original.status} /> · Phiên bản {original.content_version}{dirty && draft.content_version !== original.content_version && ' · Có phiên bản mới trên máy chủ. Hãy so sánh trước khi lưu.'}</Notice>
    </div>}
    {original && dirty && draft.content_version !== original.content_version && <div className="admin-form"><DetailDialog title="Khác biệt giữa hai bản" actionLabel="So sánh" size="wide"><pre>{JSON.stringify({ local: draft, server: original }, null, 2)}</pre></DetailDialog><button className="secondary-button" onClick={async () => { if (await confirmAction('Bỏ thay đổi chưa lưu và dùng bản mới?')) { addressLookup.cancel(); setDirty(false) } }}>Dùng bản mới</button></div>}
    <section className="panel poi-editor-panel">
      <div className="tabs" role="group" aria-label="Nội dung địa điểm">{(original ? ['Thông tin', 'Nội dung & audio', 'Hình ảnh', 'QR', 'Kiểm tra & xem trước', 'Lịch sử phiên bản', 'Nhật ký'] : ['Thông tin']).map(name => <button type="button" key={name} aria-pressed={tab === name} className={tab === name ? 'tab-active' : ''} onClick={() => setTab(name)}>{name}</button>)}</div>
      {tab === 'Thông tin' && <form className="admin-form poi-editor-form" onSubmit={save} onChange={() => setDirty(true)}>
        {!original && <div className="editor-intro"><span className="editor-intro-icon"><MapPin size={22} /></span><div><h3>Thêm một điểm đến mới</h3><p>Chọn khu vực, ghim vị trí và bổ sung nội dung tiếng Anh để khách bắt đầu khám phá.</p></div></div>}
        <fieldset disabled={!editable || busy}>
          <div className="poi-editor-grid">
            <section className="editor-section">
              <div className="editor-section-heading"><span>01</span><div><h3>Thông tin địa điểm</h3><p>Phân loại và xác định khu vực quản lý.</p></div></div>
              {!original && <Field label="Tên địa điểm · tiếng Anh *"><input required maxLength={200} autoFocus placeholder="Ví dụ: Saigon Central Post Office" value={draft.content.en.name} onChange={event => setDraft(current => ({ ...current, content: { ...current.content, en: { ...current.content.en, name: event.target.value } } }))} /></Field>}
              <div className="field"><span id="poi-zone-label">Khu vực *</span>
                <AdminSelect value={draft.zone_id || null} placeholder={activeZones.length ? 'Chọn khu vực' : 'Chưa có khu vực đang hoạt động'} aria-labelledby="poi-zone-label" required disabled={!editable || busy || !activeZones.length}
                  onValueChange={zoneId => { if (zoneId) { setDirty(true); setDraft(current => ({ ...current, zone_id: zoneId })) } }}>
                  {zoneOptions.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
                </AdminSelect>
                {!activeZones.length && <small>Hãy tạo hoặc bật một khu vực trước khi lưu địa điểm.</small>}
              </div>
              <Field label="Danh mục"><AdminSelect value={draft.category} onValueChange={category => { setDraft(current => ({ ...current, category })); setDirty(true) }}>{Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect></Field>
              <div className="poi-radius-note"><strong>{draft.geofence_radius_m} m</strong><span>Bán kính nhận diện chung<small>Được quản trị viên cấu hình cho toàn hệ thống.</small></span></div>
              <DetailDialog title="Độ ưu tiên địa điểm" actionLabel="Thiết lập nâng cao" keepMounted closeLabel="Xong"><Field label="Độ ưu tiên"><input required type="number" min={0} max={10000} value={draft.priority ?? 0} onChange={event => setDraft({ ...draft, priority: event.target.valueAsNumber })} /></Field><small>Dùng khi nhiều địa điểm nằm gần nhau. Giữ 0 nếu không cần ưu tiên riêng.</small></DetailDialog>
            </section>
            <section className="editor-section poi-position-section">
              <div className="editor-section-heading"><span>02</span><div><h3>Vị trí & địa chỉ</h3><p>Ghim trong đường viền khu vực. Địa chỉ sẽ được gợi ý theo tọa độ.</p></div></div>
              <PoiLocationPicker value={draft.location} zone={selectedZone} disabled={!editable || busy || !selectedZone?.is_active} onChange={chooseLocation} />
              <VietnamAddressFields value={draft.administrative_address ?? emptyAddress(draft.content.en?.address ?? '')} status={addressLookup.status} loading={addressLookup.loading} onChange={address => { addressLookup.cancel(); updateAddress(address, address.detail) }} />
              <button type="button" className="secondary-button" disabled={addressLookup.loading || !validLocation(draft.location)} onClick={() => addressLookup.locate(draft.location)}>Lấy lại địa chỉ theo vị trí</button>
            </section>
          </div>
          {!original && <section className="editor-section poi-content-section"><div className="editor-section-heading"><span>03</span><div><h3>Nội dung tiếng Anh</h3><p>Tên và kịch bản là bắt buộc. Có thể bổ sung ảnh và các ngôn ngữ khác sau khi tạo.</p></div></div>
            <ContentFields hideAddress hideName value={draft.content.en} onChange={content => { setDraft(current => ({ ...current, content: { ...current.content, en: content } })); setDirty(true) }} />
          </section>}
        </fieldset>
        <footer className="editor-save-bar"><div><strong>{original ? dirty ? 'Có thay đổi chưa lưu' : 'Thông tin địa điểm' : 'Sẵn sàng đưa điểm đến lên bản đồ?'}</strong><small>{original ? `Cập nhật: ${dateLabel(original.updated_at)}` : 'Địa điểm hoạt động ngay sau khi tạo. Audio tiếng Anh được xếp hàng tự động.'}</small></div>
          <button type="button" className="secondary-button" disabled={busy} onClick={async () => { if (!dirty || await confirmAction('Bỏ thay đổi chưa lưu và đóng biểu mẫu?')) navigate('/pois') }}>Đóng</button>
          {editable && <button className="primary-button" disabled={busy || !selectedZone?.is_active || addressLookup.loading}>{busy ? 'Đang lưu…' : original ? 'Lưu thông tin' : 'Tạo địa điểm'}</button>}
        </footer>
      </form>}
      {tab === 'Nội dung & audio' && original && <PoiContentEditor key={original.poi_id} poi={original} />}
      {tab === 'Hình ảnh' && original && <PoiImages poi={original} />}
      {tab === 'QR' && original && <PoiQr poi={original} />}
      {tab === 'Kiểm tra & xem trước' && original && <PoiReview poi={original} />}
      {tab === 'Lịch sử phiên bản' && original && <PoiHistory poi={original} />}
      {tab === 'Nhật ký' && (can('audit.view') ? <>{data.audit.filter(log => log.target_id === id).map(log => <AuditEntry key={log.log_id} log={log} />)}{!data.audit.some(log => log.target_id === id) && <Empty text="Chưa có nhật ký cho địa điểm này." />}</> : <Empty text="Bạn không có quyền xem nhật ký." />)}
    </section>
  </>
}
