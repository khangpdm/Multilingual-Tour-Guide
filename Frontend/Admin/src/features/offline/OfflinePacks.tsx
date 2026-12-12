import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, listAll } from '../../admin/api'
import { dateLabel, poiName, useAdmin } from '../../admin/store'
import type { OfflineRelease as Release } from '../../admin/types'
import { CrudDialog, downloadApi, Empty, Field, Heading, Notice, usePagination } from '../../shared/ui'
import { categories, publicationIssues } from '../places/PoiReview'
import './offline.css'

const statusLabels: Record<string, string> = { building: 'Đang đóng gói', ready: 'Sẵn sàng', published: 'Đang phát hành', superseded: 'Đã thay thế / thu hồi', failed: 'Thất bại' }
const sizeLabel = (size: number | null) => size == null ? '—' : `${(size / 1024 / 1024).toFixed(2)} MB`
type OfflineRelease = Release & { audio_fallback_counts?: Record<string, number> | null }

export function OfflinePacks() {
  const navigate = useNavigate()
  const { data, can, mode, capabilities, reload } = useAdmin()
  const [releases, setReleases] = useState<OfflineRelease[]>([])
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedZone = searchParams.get('zone')
  const zoneId = data.zones.some(zone => zone.is_active && zone.zone_id === requestedZone) ? requestedZone ?? '' : ''
  const [locales, setLocales] = useState<string[]>(['en'])
  const [createOpen, setCreateOpen] = useState(false)

  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(null)
  const selectedRelease = releases.find(release => release.id === selectedReleaseId)
  const zoneName = (id: string) => data.zones.find(zone => zone.zone_id === id)?.name || id
  const [filter, setFilter] = useState('')
  const [refresh, setRefresh] = useState(0)
  const pagination = usePagination(releases.filter(item => !filter || item.status === filter))
  const selected = data.pois.filter(poi => poi.zone_id === zoneId && poi.status === 'active')
  const fallbackPreview = locales.filter(locale => locale !== 'en').map(locale => ({
    locale,
    count: selected.filter(poi => !poi.content[locale]?.audio_url).length,
  })).filter(item => item.count > 0)
  const languageLabel = (locale: string) => data.languages.find(language => language.code === locale)?.native_name || locale.toUpperCase()
  const canQueueEnglish = capabilities.tts && selected.some(poi => poi.content.en?.text && !poi.content.en.audio_url)
  const problems = selected.map(poi => ({ poi, issues: publicationIssues(poi, ['en']).map(issue => issue === 'Chọn danh mục chuẩn.' ? `Danh mục ${poi.category ? `“${poi.category}”` : 'chưa được chọn'} không hợp lệ. Chọn một trong các danh mục: ${Object.values(categories).join(', ')}.` : issue) })).filter(item => item.issues.length > 0)
  const problemCount = problems.reduce((total, item) => total + item.issues.length, 0)
  useEffect(() => {
    if (mode !== 'live') { setLoading(false); return }
    let closed = false
    let pending = false
    async function load() {
      if (pending) return
      pending = true
      try { const items = await listAll<OfflineRelease>('/admin/offline-packs'); if (!closed) { setReleases(items); setLoadError('') } }
      catch (error) { if (!closed) setLoadError((error as Error).message) }
      finally { pending = false; if (!closed) setLoading(false) }
    }
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => { closed = true; window.clearInterval(timer) }
  }, [mode, refresh])
  async function create(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const result = await api<OfflineRelease>('/admin/offline-packs', { method: 'POST', body: JSON.stringify({ zone_id: zoneId, locales }) })
      toast.success(`Đã tạo phiên bản ${result.version}. Hệ thống đang đóng gói.`)
      setCreateOpen(false)
      setRefresh(value => value + 1)
    } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
  }
  async function change(release: OfflineRelease, action: 'publish' | 'withdraw') {
    if (!window.confirm(action === 'publish' ? 'Phát hành phiên bản này và thay thế phiên bản hiện hành của khu vực?' : 'Thu hồi bản phát hành? Các file đã tải xuống trước đó không thể xóa từ xa.')) return
    setBusy(true)
    try {
      await api(`/admin/offline-packs/${release.id}/${action}`, { method: 'POST' })
      toast.success(action === 'publish' ? 'Đã phát hành. Phiên bản trước được chuyển sang đã thay thế.' : 'Đã thu hồi bản phát hành.')
      setRefresh(value => value + 1)
    } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
  }
  async function queueEnglish() {
    setBusy(true)
    try {
      const { tasks_created } = await api<{ tasks_created: string[] }>(
        `/admin/offline-packs/zones/${encodeURIComponent(zoneId)}/queue-english`, { method: 'POST' },
      )
      toast.success(tasks_created.length ? `Đã xếp hàng tạo ${tasks_created.length} audio tiếng Anh.` : 'Không có tác vụ mới cần tạo.')
      await reload()
    } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
  }
  async function download(path: string, name: string) {
    try { await downloadApi(path, name) } catch (error) { toast.error((error as Error).message) }
  }
  function renderReleaseDetails(release: OfflineRelease) {
    const fallback = Object.entries(release.audio_fallback_counts ?? {}).filter(([, count]) => count > 0)
    const files = [
      { key: 'common', label: 'Dữ liệu chung', size: release.common_size_bytes, checksum: release.common_sha256, url: release.status !== 'failed' ? release.common_file_url : null, status: null },
      ...release.languages.map(part => ({
        key: part.language_code,
        label: part.language_code.toUpperCase(),
        size: part.size_bytes,
        checksum: part.sha256,
        status: part.status,
        url: !['failed', 'building'].includes(release.status) ? part.file_url : null,
      })),
    ]
    return (
      <CrudDialog title={`${zoneName(release.zone_id)} · v${release.version}`} onClose={() => { if (!busy) setSelectedReleaseId(null) }}>
        <div className="offline-dialog-meta">
          <span className={`offline-status offline-${release.status}`}>{statusLabels[release.status]}</span>
          <span>{release.poi_count} POI · Tạo {dateLabel(release.created_at)}</span>
        </div>
        <div className="offline-version-files">
          {release.outdated && <Notice>Phiên bản đã lỗi thời do dữ liệu POI thay đổi. Hãy tạo gói mới.</Notice>}
          {fallback.length > 0 && <small>{fallback.map(([locale, count]) => `${languageLabel(locale)} dùng audio tiếng Anh cho ${count} POI`).join(' · ')}</small>}
          <ul className="offline-file-list">
            {files.map(file => (
              <li key={file.key}>
                <strong>{file.label}</strong>
                <span>{sizeLabel(file.size)}{file.status && file.status !== 'ready' && ` · ${statusLabels[file.status] || file.status}`}</span>
                {file.url && <button type="button" className="text-button" aria-label={`Tải ZIP ${file.label}`} onClick={() => { if (file.url) void download(file.url, `${release.id}-${file.key}.zip`) }}><Download size={14} aria-hidden="true" /> Tải ZIP</button>}
              </li>
            ))}
          </ul>
          <section className="offline-checksums">
            <h3>Mã kiểm tra SHA-256</h3>
            {files.map(file => <p key={file.key} className="checksum">{file.label}: {file.checksum || 'Chưa có'}</p>)}
          </section>
          {release.published_at && <small>Phát hành: {dateLabel(release.published_at)}</small>}
        </div>
        {can('offline.publish') && (release.status === 'ready' || release.status === 'published') && (
          <div className="offline-version-actions">
            {release.status === 'ready'
              ? <button type="button" disabled={busy || release.outdated} className="primary-button" onClick={() => void change(release, 'publish')}>Phát hành</button>
              : <button type="button" disabled={busy} className="danger-button" onClick={() => void change(release, 'withdraw')}>Thu hồi</button>}
          </div>
        )}
        {release.error && <p className="admin-error" role="alert">{release.error}</p>}
      </CrudDialog>
    )
  }
  return <div className="offline-page">
    <Heading title="Gói offline" detail="Tạo và quản lý gói tải xuống theo khu vực.">
      <button type="button" className="secondary-button" onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
      {can('offline.manage') && <button type="button" className="primary-button" aria-haspopup="dialog" disabled={busy || mode !== 'live'} onClick={() => setCreateOpen(true)}>Tạo phiên bản mới</button>}
    </Heading>
    
    {loadError && <Notice>{loadError}</Notice>}
    {mode !== 'live' && <Notice>Gói offline chỉ hoạt động khi kết nối API và database thật.</Notice>}
    {createOpen && can('offline.manage') && (
      <CrudDialog title="Tạo phiên bản mới" onClose={() => { if (!busy) setCreateOpen(false) }}>
        <form className="admin-form offline-create" onSubmit={create}><fieldset disabled={busy || mode !== 'live'}>
      <Field label="Khu vực"><select required value={zoneId} onChange={event => setSearchParams(event.target.value ? { zone: event.target.value } : {}, { replace: true })}><option value="">Chọn khu vực đang bật</option>{data.zones.filter(zone => zone.is_active).map(zone => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}</select></Field>
      <div className="admin-actions">{data.languages.filter(language => language.is_active).map(language => <label className="admin-check" key={language.code}><input type="checkbox" disabled={language.code === 'en'} checked={language.code === 'en' || locales.includes(language.code)} onChange={event => setLocales(event.target.checked ? [...locales, language.code] : locales.filter(value => value !== language.code))} />{language.native_name}</label>)}</div>
      <p>{selected.length} POI · {locales.length} ngôn ngữ</p>
      <p>{can('offline.publish') ? 'Tự phát hành và thay thế gói hiện hành khi đóng gói thành công.' : 'Chờ người có quyền phát hành.'}</p>
      {problems.length === 0 && fallbackPreview.length > 0 && <Notice>
        Thiếu audio theo ngôn ngữ đã chọn. Gói sẽ dùng audio tiếng Anh cho {fallbackPreview.map(({ locale, count }) => `${count} POI ở bản ${languageLabel(locale)}`).join(', ')}.
      </Notice>}
      {problems.length > 0 && <section className="offline-problems" aria-label="Các mục cần hoàn thiện" aria-live="polite">
        <h3>{problems.length} địa điểm cần hoàn thiện · {problemCount} mục còn thiếu hoặc chưa hợp lệ</h3>
        <p>Chưa thể tạo gói offline. Mở từng địa điểm dưới đây để sửa các mục được liệt kê.</p>
        {canQueueEnglish && <button className="secondary-button" type="button" onClick={() => void queueEnglish()}>Tạo audio tiếng Anh còn thiếu</button>}
        <div className="offline-problem-list">{problems.map(({ poi, issues }) => <article className="offline-problem-item" key={poi.poi_id}>
          <div className="offline-problem-heading"><strong>{poiName(poi)}</strong>{can('poi.view') && <button type="button" className="text-button" onClick={() => navigate(`/pois/${poi.poi_id}`)}>Mở địa điểm để sửa →</button>}</div>
          <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
        </article>)}</div>
      </section>}
      <button className="primary-button" disabled={!zoneId || !locales.length || !selected.length || problems.length > 0 || busy}>Tạo gói offline</button>
        </fieldset><small>Tối đa 250 MB mỗi phần. Chỉ đóng gói tệp đã tải lên Admin.</small></form>
      </CrudDialog>
    )}
    <section className="panel offline-versions">
      <header className="offline-versions-header">
        <h2>Phiên bản và phát hành</h2>
        <select className="select-control" aria-label="Lọc trạng thái gói" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="">Tất cả trạng thái</option>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </header>
      {loading ? <Empty text="Đang tải phiên bản…" /> : pagination.rows.length ? (
        <ul className="offline-versions-list">
          {pagination.rows.map(release => (
            <li className="offline-version" key={release.id}>
              <span className="offline-version-name">
                <strong>{zoneName(release.zone_id)} · v{release.version}</strong>
                <small>{release.poi_count} POI · {dateLabel(release.created_at)}</small>
              </span>
              <span className={`offline-status offline-${release.status}`}>{statusLabels[release.status]}</span>
              {release.outdated && <span className="offline-status offline-building">Đã lỗi thời</span>}
              <button
                type="button"
                className="secondary-button"
                aria-haspopup="dialog"
                aria-label={`Chi tiết ${zoneName(release.zone_id)} v${release.version}`}
                onClick={() => setSelectedReleaseId(release.id)}
              >
                Chi tiết
              </button>
            </li>
          ))}
        </ul>
      ) : <Empty text={filter ? 'Không có phiên bản ở trạng thái này.' : 'Chưa có phiên bản.'} />}
      {releases.length > 20 && pagination.controls}
    </section>
    {selectedRelease && renderReleaseDetails(selectedRelease)}
  </div>
}
