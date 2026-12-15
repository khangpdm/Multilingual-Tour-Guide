import { useEffect, useRef, useState } from 'react'
import { AudioLines, Search } from 'lucide-react'
import { poiName } from '../../admin/store'
import type { Poi } from '../../admin/types'
import { Empty, Notice } from '../../shared/ui'

export function OfflineNarrationPicker({ pois, selectedIds, onChange, locales, disabled }: {
  pois: Poi[]
  selectedIds: string[]
  onChange: (ids: string[]) => void
  locales: string[]
  disabled: boolean
}) {
  const [query, setQuery] = useState('')
  const allInput = useRef<HTMLInputElement>(null)
  const selected = new Set(selectedIds)
  const count = pois.filter(poi => selected.has(poi.poi_id)).length
  const allSelected = count === pois.length
  const normalize = (value: string) => value.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
  const visible = pois.filter(poi => normalize(poiName(poi)).includes(normalize(query.trim())))
  useEffect(() => { if (allInput.current) allInput.current.indeterminate = count > 0 && !allSelected }, [count, allSelected])

  return <section className="offline-narration-picker" aria-label="Chọn thuyết minh cho bản phát hành">
    <div className="offline-narration-heading"><div><h3>Thuyết minh trong khu vực</h3><p>Mỗi mục là một địa điểm và thuyết minh theo các ngôn ngữ đã chọn.</p></div><span aria-live="polite">Đã chọn {count}/{pois.length}</span></div>
    <div className="offline-narration-toolbar">
      <label className="admin-check"><input ref={allInput} type="checkbox" checked={allSelected && pois.length > 0} disabled={disabled || !pois.length} onChange={event => onChange(event.target.checked ? pois.map(poi => poi.poi_id) : [])} />Chọn tất cả</label>
      <label className="offline-narration-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Tìm thuyết minh theo tên địa điểm" placeholder="Tìm thuyết minh…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} /></label>
    </div>
    {visible.length ? <ul className="offline-narration-list">{visible.map(poi => {
      const ready = locales.filter(locale => poi.content[locale]?.audio_url)
      return <li key={poi.poi_id}><label className={'offline-narration-row' + (selected.has(poi.poi_id) ? ' is-selected' : '')}>
        <input type="checkbox" checked={selected.has(poi.poi_id)} disabled={disabled} onChange={event => onChange(event.target.checked ? [...selectedIds, poi.poi_id] : selectedIds.filter(id => id !== poi.poi_id))} />
        <span className="offline-narration-icon"><AudioLines size={20} aria-hidden="true" /></span>
        <span className="offline-narration-name"><strong>{poiName(poi)}</strong><small>{ready.length}/{locales.length} ngôn ngữ có audio</small></span>
        <span className="offline-narration-locales">{locales.map(locale => <span key={locale} className={ready.includes(locale) ? 'has-audio' : 'missing-audio'}>{locale.toUpperCase()} · {ready.includes(locale) ? 'Có audio' : 'Thiếu audio'}</span>)}</span>
      </label></li>
    })}</ul> : <Empty text={pois.length ? 'Không tìm thấy thuyết minh phù hợp.' : 'Khu vực này chưa có địa điểm đang hoạt động.'} />}
    {!allSelected && pois.length > 0 && <Notice>Chưa hỗ trợ tạo gói chỉ gồm các thuyết minh được chọn. Hãy chọn tất cả để tạo gói cho toàn bộ khu vực.</Notice>}
  </section>
}
