import { AdminSelect } from '../../shared/AdminSelect'
import { useEffect, useState, type FormEvent } from 'react'
import { DetailDialog } from '../../shared/DetailDialog'
import { useNavigate } from 'react-router-dom'
import { MapPin, Plus, Route, X } from 'lucide-react'
import { toast } from 'sonner'
import { useConfirmation } from '../../shared/notifications'
import { dateLabel, poiName, stamp, uid, useAdmin } from '../../admin/store'
import type { Itinerary, Poi, Tour } from '../../admin/types'
import { CrudDialog, Empty, Field, Heading, usePagination } from '../../shared/ui'
import { TourMap } from './TourMap'
import '../places/poi-editor.css'
import './tours.css'

function differs(a: Itinerary, b: Itinerary) {
  const notesDiffer = (left = {}, right = {}) => {
    const normalized = (values: Record<string, string>) => JSON.stringify(Object.entries(values).filter(([, value]) => value.trim()).sort())
    return normalized(left) !== normalized(right)
  }
  return a.name !== b.name || a.zone_id !== b.zone_id || a.poi_ids.length !== b.poi_ids.length
    || a.poi_ids.some((id, i) => id !== b.poi_ids[i])
    || (a.description ?? '') !== (b.description ?? '') || (a.duration_minutes ?? null) !== (b.duration_minutes ?? null)
    || notesDiffer(a.names, b.names) || notesDiffer(a.stop_notes, b.stop_notes)
}

function tourStatus(tour: Tour) {
  if (!tour.published) return tour.published_version ? 'Đã thu hồi' : 'Bản nháp'
  return differs(tour, tour.published) ? 'Có thay đổi nháp' : 'Đã phát hành'
}

function stopName(poi: Poi | undefined) {
  return poi?.content?.vi?.name || (poi?.content ? poiName(poi) : 'Địa điểm không khả dụng')
}

function stopIssue(poi: Poi | undefined, zoneId: string) {
  if (poi?.status !== 'active' || poi.zone_id !== zoneId) return 'Điểm này không còn hoạt động trong khu vực.'
  const english = poi.content.en
  return !english?.name?.trim() || !english.text?.trim() || !english.audio_url?.trim()
    ? 'Thiếu tên, kịch bản hoặc audio tiếng Anh.' : ''
}

export function Tours({ id }: { id?: string }) {
  const { data, can, busy } = useAdmin()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [zone, setZone] = useState('')
  const filtered = data.tours.filter(tour => (!zone || tour.zone_id === zone) && tour.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')))
  const pagination = usePagination(filtered)
  const selected = data.tours.find(tour => tour.tour_id === id)
  const close = () => { if (!busy) navigate('/tours', { replace: true }) }
  return <>
    <Heading title="Tour" detail="Sắp xếp địa điểm thành lộ trình tham quan theo từng khu vực.">
      {can('tour.manage') && <button className="primary-button" onClick={() => navigate('/tours/new')}><Plus size={16} /> Tạo tour</button>}
    </Heading>
    <section className="panel zone-directory">
      <div className="tour-filters"><input className="select-control" aria-label="Tìm tour" placeholder="Tìm theo tên tour…" value={query} onChange={e => setQuery(e.target.value)} />
        <AdminSelect className="select-control" aria-label="Lọc theo khu vực" value={zone} onValueChange={selectedValue => setZone(selectedValue)}><option value="">Tất cả khu vực</option>{data.zones.map(z => <option key={z.zone_id} value={z.zone_id}>{z.name}</option>)}</AdminSelect>
      </div>
      {filtered.length ? <div className="table-wrap zone-table"><table><thead><tr><th>Tour</th><th>Khu vực</th><th>Điểm dừng</th><th>Trạng thái</th><th>Cập nhật</th><th>Thao tác</th></tr></thead>
        <tbody>{pagination.rows.map(tour => <tr key={tour.tour_id}>
          <th scope="row"><span className="tour-table-name"><Route size={17} /> {tour.name}</span></th><td>{data.zones.find(z => z.zone_id === tour.zone_id)?.name}</td><td>{tour.poi_ids.length}</td>
          <td><span className={'status-badge ' + (tour.published ? 'badge-ready' : 'badge-neutral')}>{tourStatus(tour)}</span>
            {tour.published?.poi_ids.some(poiId => stopIssue(data.pois.find(poi => poi.poi_id === poiId), tour.published!.zone_id)) &&
              <small className="tour-stop-issue">Đang ẩn trên ứng dụng</small>}
          </td>
          <td>{dateLabel(tour.updated_at)}</td><td><button className="secondary-button" aria-label={'Chi tiết ' + tour.name} onClick={() => navigate('/tours/' + tour.tour_id)}>Chi tiết</button></td>
        </tr>)}</tbody></table></div> : <Empty text={data.tours.length ? 'Không tìm thấy tour phù hợp.' : 'Chưa có tour.'} />}
      {filtered.length > 20 && pagination.controls}
    </section>
    {id && <CrudDialog title={id === 'new' ? 'Tạo tour' : selected?.name || 'Chi tiết tour'} size="wide" className="tour-editor-dialog" onClose={close}>
      {id === 'new' && !can('tour.manage') ? <Empty text="Bạn không có quyền tạo tour." /> :
        id !== 'new' && !selected ? <Empty text="Không tìm thấy tour." /> : <TourEditor key={id} original={selected} initialZone={zone} />}
    </CrudDialog>}
  </>
}

function TourEditor({ original, initialZone }: { original?: Tour; initialZone: string }) {
  const confirmAction = useConfirmation()
  const { data, can, busy, mutate, mode, user } = useAdmin()
  const navigate = useNavigate()
  const zones = data.zones.filter(z => z.is_active)
  const [initial] = useState<Itinerary>(() => ({
    name: original?.name ?? '', zone_id: original?.zone_id ?? (zones.some(z => z.zone_id === initialZone) ? initialZone : zones.length === 1 ? zones[0].zone_id : ''),
    poi_ids: original?.poi_ids.slice() ?? [],
    description: original?.description ?? '', duration_minutes: original?.duration_minutes ?? null,
    names: original?.names ?? {}, stop_notes: original?.stop_notes ?? {},
  }))
  const [revision] = useState(original?.revision)
  const editable = can('tour.manage')
  const storageKey = `tour-guide.draft:${mode}:${user?.user_id}:${original?.tour_id ?? initial.zone_id}`
  const [recovered] = useState<{ revision?: number; draft: Itinerary; savedAt: string } | null>(() => {
    if (!editable) return null
    try {
      const entry = JSON.parse(localStorage.getItem(storageKey) || 'null')
      return entry?.draft && entry.revision === revision ? entry : null
    } catch { return null }
  })
  const [draft, setDraft] = useState(recovered?.draft ?? initial)
  const [localSavedAt, setLocalSavedAt] = useState(recovered?.savedAt ?? '')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [dragged, setDragged] = useState<number | null>(null)
  const poiById = new Map(data.pois.map(poi => [poi.poi_id, poi]))
  const selected = new Set(draft.poi_ids)
  const eligible = data.pois.filter(poi => poi.zone_id === draft.zone_id && poi.status === 'active')
  const available = eligible.filter(poi => !selected.has(poi.poi_id) && stopName(poi).toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')))
  const validZone = zones.some(z => z.zone_id === draft.zone_id)
  const validStops = draft.poi_ids.every(id => poiById.get(id)?.zone_id === draft.zone_id && poiById.get(id)?.status === 'active')
  const ready = validZone && validStops && !!draft.name.trim()
  const publishReady = ready && draft.poi_ids.length >= 2 && draft.poi_ids.every(id => !stopIssue(poiById.get(id), draft.zone_id))
  const stale = original && original.revision !== revision
  const dirty = differs(draft, initial)
  useEffect(() => {
    if (!editable || stale) return
    try {
      if (dirty) {
        const savedAt = stamp()
        localStorage.setItem(storageKey, JSON.stringify({ revision, draft, savedAt }))
        setLocalSavedAt(savedAt)
      } else {
        localStorage.removeItem(storageKey)
        setLocalSavedAt('')
      }
    } catch { setLocalSavedAt('') }
  }, [dirty, draft, editable, revision, stale, storageKey])
  function reorder(index: number, next: number) {
    if (index === next) return
    const ids = draft.poi_ids.slice()
    ids.splice(next, 0, ids.splice(index, 1)[0])
    setDraft({ ...draft, poi_ids: ids })
  }
  function removeStop(id: string) {
    const notes = { ...draft.stop_notes }
    delete notes[id]
    setDraft({ ...draft, poi_ids: draft.poi_ids.filter(poiId => poiId !== id), stop_notes: notes })
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submit = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const publish = submit?.value === 'publish'
    const releaseSaved = publish && !editable && !!original
    if ((!editable && !releaseSaved) || !ready || stale || (publish && !can('tour.publish'))) return
    const itinerary = { ...draft, name: draft.name.trim(),
      names: Object.fromEntries(Object.entries(draft.names ?? {}).filter(([, value]) => value.trim())),
      stop_notes: Object.fromEntries(Object.entries(draft.stop_notes ?? {}).filter(([, value]) => value.trim())),
    }
    if (publish) {
      if (draft.poi_ids.length < 2) { setError('Chọn ít nhất hai điểm dừng để phát hành.'); return }
      const i = draft.poi_ids.findIndex(id => { const en = poiById.get(id)?.content?.en; return !en?.name?.trim() || !en.text?.trim() || !en.audio_url })
      if (i >= 0) { setError('Điểm thứ ' + (i+1) + ' cần có tên, kịch bản và audio tiếng Anh trước khi phát hành.'); return }
    }
    setError('')
    const id = original?.tour_id ?? uid('tour')
    const after: Tour = { ...itinerary, tour_id: id, updated_at: stamp(), revision: (revision ?? 0) + 1,
      published_version: (original?.published_version ?? 0) + Number(publish), published: publish ? itinerary : original?.published ?? null }
    try {
      await mutate({ permission: releaseSaved ? 'tour.publish' : 'tour.manage', action: publish ? 'tour.publish' : original ? 'tour.update' : 'tour.create',
        target: id, before: original, after, path: '/admin/tours' + (original ? '/' + id : '') + (releaseSaved ? '/publish' : ''), version: revision,
        method: original && !releaseSaved ? 'PUT' : 'POST', body: releaseSaved ? undefined : { ...itinerary, publish },
        demo: current => ({ ...current, tours: [after, ...current.tours.filter(t => t.tour_id !== id)] }) })
      toast.success(publish ? 'Đã phát hành tour.' : 'Đã lưu bản nháp.')
      try { localStorage.removeItem(storageKey) } catch {}
      navigate('/tours', { replace: true })
    } catch (reason) { setError((reason as Error).message) }
  }
  async function withdraw() {
    if (!original || !await confirmAction('Thu hồi bản phát hành của tour này? Bản nháp sẽ được giữ lại.')) return
    const after = { ...original, published: null, revision: original.revision + 1, updated_at: stamp() }
    try {
      await mutate({ permission: 'tour.publish', action: 'tour.withdraw', target: original.tour_id, version: revision, before: original, after,
        path: '/admin/tours/' + original.tour_id + '/withdraw', demo: current => ({ ...current, tours: current.tours.map(t => t.tour_id === original.tour_id ? after : t) }) })
      toast.success('Đã thu hồi tour.')
      navigate('/tours', { replace: true })
    } catch (reason) { setError((reason as Error).message) }
  }
  return <form className="panel admin-form tour-form" onSubmit={save}>
    {(original || localSavedAt) && <div className="tour-workflow"><Route size={21} /><div><strong>{original ? tourStatus(original) : 'Tour mới'}</strong>
      {localSavedAt ? <small>Nháp tự lưu trên trình duyệt lúc {dateLabel(localSavedAt)}</small>
        : original && <small>Lưu trên máy chủ lúc {dateLabel(original.updated_at)}</small>}</div>
      {original?.published && <span className="status-badge badge-ready">v{original.published_version}</span>}
    </div>}
    {!original && <div className="editor-intro"><span className="editor-intro-icon"><Route size={22} /></span><div><h3>Thiết kế một hành trình</h3><p>Đặt tên, chọn khu vực và sắp xếp các điểm dừng theo thứ tự tham quan.</p></div></div>}
    <fieldset className="editor-section" disabled={busy || !editable || !!stale}>
      <div className="editor-section-heading"><span>01</span><div><h3>Thông tin hành trình</h3><p>Khách sẽ thấy các thông tin này khi mở tour.</p></div></div>
      <div className="form-grid"><Field label="Tên tour *"><input required maxLength={100} placeholder="Ví dụ: Dấu ấn Sài Gòn" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
        <Field label="Khu vực"><AdminSelect required aria-label="Khu vực" value={draft.zone_id} onValueChange={async selectedValue => {
          const zoneId = selectedValue
          if (draft.poi_ids.length && !await confirmAction('Đổi khu vực sẽ xóa các điểm dừng đang chọn. Tiếp tục?')) return
          setDraft({ ...draft, zone_id: zoneId, poi_ids: [], stop_notes: {} }); setQuery(''); setError('')
        }}><option value="">Chọn khu vực</option>{data.zones.filter(z => z.is_active || z.zone_id === draft.zone_id).map(z => <option value={z.zone_id} key={z.zone_id} disabled={!z.is_active}>{z.name}{z.is_active ? '' : ' (đã tắt)'}</option>)}</AdminSelect></Field>
      </div>
      <div className="tour-description-grid"><Field label="Mô tả ngắn"><textarea rows={3} maxLength={1000} placeholder="Điểm đặc biệt của hành trình này…" value={draft.description ?? ''} onChange={e => setDraft({ ...draft, description: e.target.value })} /></Field>
        <Field label="Thời lượng dự kiến (phút)"><input type="number" min={1} max={1440} placeholder="Ví dụ: 90" value={draft.duration_minutes ?? ''} onChange={e => setDraft({ ...draft, duration_minutes: e.target.value ? Number(e.target.value) : null })} /><small>Không bắt buộc. Bao gồm thời gian tham quan và di chuyển.</small></Field></div>
      <DetailDialog title="Tên tour theo ngôn ngữ" actionLabel="Bổ sung bản dịch" size="wide" keepMounted closeLabel="Xong" className="tour-extra">
        <div className="form-grid">{data.languages.filter(language => language.is_active).map(language =>
          <Field key={language.code} label={'Tên tour · ' + language.native_name}><input maxLength={100} value={draft.names?.[language.code] ?? ''} onChange={e => setDraft({ ...draft, names: { ...draft.names, [language.code]: e.target.value } })} /></Field>
        )}</div>
      </DetailDialog>
    </fieldset>
    <div className="tour-editor-columns">
      <section className="tour-sequence editor-section"><div className="editor-section-heading"><span>02</span><div><h3>Lộ trình tham quan</h3><p>Thêm điểm dừng rồi kéo thả hoặc chọn số thứ tự để sắp xếp.</p></div></div>
      {editable && draft.zone_id && <section className="tour-picker"><Field label="Thêm điểm dừng"><input disabled={busy || !!stale} type="search" placeholder="Tìm địa điểm trong khu vực…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></Field>
        <ul>{available.map(poi => <li key={poi.poi_id}><button disabled={busy || !!stale} type="button" onClick={() => { setDraft({ ...draft, poi_ids: [...draft.poi_ids, poi.poi_id] }); setError('') }}><MapPin size={15} aria-hidden="true" /><span>{stopName(poi)}</span><Plus size={16} aria-hidden="true" /></button></li>)}</ul>
        {!available.length && <small>{eligible.length === 0 ? 'Khu vực chưa có địa điểm đang hoạt động.' : query ? 'Không tìm thấy địa điểm phù hợp.' : 'Đã chọn tất cả địa điểm trong khu vực.'}</small>}
      </section>}
    <h3>Thứ tự tham quan <span>{draft.poi_ids.length}</span></h3>
      {!draft.poi_ids.length && <Empty text={draft.zone_id ? 'Tìm địa điểm phía trên và bấm + để thêm vào hành trình.' : 'Chọn khu vực ở bước 1 để xem các điểm dừng khả dụng.'} />}
      <ol>{draft.poi_ids.map((id, i) => { const poi = poiById.get(id); const name = stopName(poi)
        const issue = stopIssue(poi, draft.zone_id)
        return <li key={id} draggable={editable && !busy && !stale} className={dragged === i ? 'tour-dragging' : ''}
          onDragStart={event => { if (event.target instanceof HTMLInputElement) { event.preventDefault(); return } event.dataTransfer.setData('text/plain', id); setDragged(i) }}
          onDragOver={event => { if (dragged !== null) event.preventDefault() }}
          onDrop={event => { if (dragged !== null) { event.preventDefault(); reorder(dragged, i); setDragged(null) } }}
          onDragEnd={() => setDragged(null)}><div className="tour-stop-row">
          <div className="tour-stop-name"><strong>{name}</strong>{issue && <small className="tour-stop-issue">{issue}</small>}</div>
          {editable && <div className="tour-order-actions"><AdminSelect aria-label={'Thứ tự của ' + name} value={i} disabled={busy || !!stale} onValueChange={value => reorder(i, Number(value))}>{draft.poi_ids.map((_, index) => <option key={index} value={index}>Vị trí {index + 1}</option>)}</AdminSelect><button type="button" className="secondary-button" title="Bỏ điểm" aria-label={'Bỏ điểm ' + name} disabled={busy || !!stale} onClick={() => removeStop(id)}><X size={16} /></button></div>}
        </div>
        {(editable || draft.stop_notes?.[id]) && <input className="tour-note" aria-label={'Ghi chú cho ' + name} placeholder="Ghi chú cho khách tại điểm này" maxLength={300} disabled={busy || !!stale || !editable}
          value={draft.stop_notes?.[id] ?? ''} onChange={e => setDraft({ ...draft, stop_notes: { ...draft.stop_notes, [id]: e.target.value } })} />}
        </li>
      })}</ol>
    </section>
    <TourMap ids={draft.poi_ids} pois={data.pois} />
    </div>
    {original?.published && <DetailDialog title="Bản đang phát hành" actionLabel="Xem bản phát hành" detail={`Phiên bản ${original.published_version}`}><p>{original.published.name} · {data.zones.find(z => z.zone_id === original.published?.zone_id)?.name}</p><ol>{original.published.poi_ids.map(id => <li key={id}>{stopName(poiById.get(id))}</li>)}</ol></DetailDialog>}
    {stale && <p role="alert" className="admin-error">Tour đã thay đổi. Đóng và mở lại để xem phiên bản mới.</p>}
    {error && <p role="alert" className="admin-error">{error}</p>}
    <footer className="editor-save-bar"><div><strong>{draft.poi_ids.length} điểm dừng{draft.duration_minutes ? ` · ${draft.duration_minutes} phút` : ''}</strong><small>{publishReady ? 'Đủ điều kiện phát hành. Khách sẽ thấy tour trên ứng dụng.' : 'Có thể lưu nháp. Phát hành cần ít nhất 2 điểm có đủ audio tiếng Anh.'}</small></div>
      {editable && <button className="secondary-button" type="submit" disabled={!ready || busy || !!stale}>Lưu nháp</button>}
      {can('tour.publish') && <button className="primary-button" type="submit" value="publish" disabled={!publishReady || busy || !!stale}>Phát hành tour</button>}
      {original?.published && can('tour.publish') && <button className="text-button" type="button" disabled={busy || !!stale} onClick={() => void withdraw()}>Thu hồi</button>}
    </footer>
  </form>
}
