import { AdminSelect } from '../../shared/AdminSelect'
import { useRef, useState, type RefObject } from 'react'
import { MapPin, Search } from 'lucide-react'
import { assetUrl } from '../../admin/api'
import { poiName } from '../../admin/store'
import type { Language, Poi } from '../../admin/types'
import { DetailDialog } from '../../shared/DetailDialog'
import { Empty, Status } from '../../shared/ui'

const audioLabels = {
  ready: 'Có audio',
  pending: 'Đang tạo',
  failed: 'Lỗi audio',
  missing: 'Thiếu audio',
}

function searchText(value: string) {
  return value.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
}

type PoiAudioRow = {
  poi: Poi
  name: string
  audio: { language: Language; status: keyof typeof audioLabels }[]
  group: 'needs-audio' | 'ready' | 'archived'
}

const groupRank = { 'needs-audio': 0, ready: 1, archived: 2 }

export function ZonePoiAudioDialog({ pois, languages }: { pois: Poi[]; languages: Language[] }) {
  const input = useRef<HTMLInputElement>(null)
  const rows: PoiAudioRow[] = pois.map(poi => {
    const audio = languages.map(language => {
      const state = poi.content_status?.[language.code]
      const status = state === 'ready' || poi.content[language.code]?.audio_url
        ? 'ready'
        : state === 'pending' || state === 'failed' ? state : 'missing'
      return { language, status } as const
    })
    const group = poi.status === 'archived' ? 'archived' : audio.every(item => item.status === 'ready') ? 'ready' : 'needs-audio'
    return { poi, name: poiName(poi), audio, group }
  })
  const needsAudio = rows.filter(row => row.group === 'needs-audio').length

  return <DetailDialog
    title="Điểm tham quan và audio trong khu vực"
    actionLabel="Xem danh sách"
    detail={`${rows.length} điểm · ${needsAudio} điểm hoạt động chưa đủ audio`}
    size="wide"
    initialFocus={input}
  >
    <ZonePoiAudioList rows={rows} input={input} />
  </DetailDialog>
}

function ZonePoiAudioList({ rows, input }: { rows: PoiAudioRow[]; input: RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const term = searchText(query.trim())
  const visible = rows
    .filter(row => (filter === 'all' || row.group === filter) && searchText(row.name).includes(term))
    .sort((a, b) => groupRank[a.group] - groupRank[b.group] || a.name.localeCompare(b.name, 'vi'))

  return <div className="zone-poi-audio">
    <div className="zone-poi-audio-controls">
      <label className="zone-poi-search">
        <Search size={17} aria-hidden="true" />
        <input ref={input} type="search" aria-label="Tìm điểm tham quan theo tên" placeholder="Tìm theo tên điểm tham quan…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
      </label>
      <AdminSelect className="select-control" aria-label="Lọc tình trạng audio" value={filter} onValueChange={selectedValue => setFilter(selectedValue)}>
        <option value="all">Tất cả điểm</option>
        <option value="needs-audio">Chưa đủ audio</option>
        <option value="ready">Đủ audio</option>
        <option value="archived">Đã lưu trữ</option>
      </AdminSelect>
    </div>
    <p className="zone-poi-audio-count" role="status">{visible.length} / {rows.length} điểm tham quan</p>
    {visible.length > 0 ? <ul className="zone-poi-audio-list">
      {visible.map(({ poi, name, audio, group }) => <li key={poi.poi_id} className={`zone-poi-audio-row zone-poi-audio-row--${group}`}>
        <div className="zone-poi-audio-identity">
          <span className="zone-poi-audio-image" aria-hidden="true">
            <MapPin size={20} />
            {poi.cover_image && <img src={assetUrl(poi.cover_image)} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}
          </span>
          <strong>{name}</strong>
          <Status value={poi.status} />
        </div>
        {audio.length > 0 && <ul className="zone-poi-audio-languages" aria-label={`Audio theo ngôn ngữ của ${name}`}>
          {audio.map(({ language, status }) => <li key={language.code} className={`zone-audio-label zone-audio-label--${status}`}>
            <span aria-label={language.native_name} title={language.native_name}>{language.code.toUpperCase()}</span>
            {audioLabels[status]}
          </li>)}
        </ul>}
      </li>)}
    </ul> : <Empty text={rows.length ? 'Không có điểm tham quan phù hợp với bộ lọc.' : 'Khu vực chưa có điểm tham quan.'} />}
  </div>
}
