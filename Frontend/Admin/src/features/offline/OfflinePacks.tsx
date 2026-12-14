import { ListSearch } from '../../shared/ListSearch'
import { matchesSearch } from '../../shared/search'
import { AdminSelect } from '../../shared/AdminSelect'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Package, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../admin/api'
import { dateLabel, poiName, useAdmin } from '../../admin/store'
import type { OfflineRelease, Permission, Zone } from '../../admin/types'
import { CrudDialog, downloadApi, Empty, Field, Heading, Notice } from '../../shared/ui'
import { categories, publicationIssues } from '../places/PoiReview'
import { OfflineNarrationPicker } from './OfflineNarrationPicker'
import './offline.css'

const statusLabels: Record<string, string> = {
  building: 'Đang xử lý', ready: 'Sẵn sàng', published: 'Đang phát hành',
  superseded: 'Đã thay thế', failed: 'Thất bại',
}
const sizeLabel = (size: number | null | undefined) => size == null ? '—' : `${(size / 1024 / 1024).toFixed(2)} MB`
const canManageOffline = (can: (permission: Permission) => boolean) => can('offline_pack.manage') || can('offline.manage')
type PackRelease = OfflineRelease & { audio_fallback_counts?: Record<string, number> | null }

export function OfflinePacks() {
  const { data, can, mode, capabilities, reload } = useAdmin()
  const navigate = useNavigate()
  const zones = data.zones.filter(zone => zone.is_active)
  const [query, setQuery] = useState('')
  const [zoneId, setZoneId] = useState('')
  const [version, setVersion] = useState('1')
  const [releases, setReleases] = useState<PackRelease[]>([])
  const filteredReleases = releases.filter(release => matchesSearch(query, `v${release.version}`, release.id, statusLabels[release.status], dateLabel(release.created_at)))
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [selectedPoiIds, setSelectedPoiIds] = useState<string[] | null>(null)
  const [locales, setLocales] = useState<string[]>(['en'])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const canManage = canManageOffline(can)
  const languages = data.languages.filter(language => language.is_active)
  const selectedPois = data.pois.filter(poi => poi.zone_id === zoneId && poi.status === 'active')
  const narrationIds = selectedPoiIds ?? selectedPois.map(poi => poi.poi_id)
  const hasPartialSelection = selectedPois.some(poi => !narrationIds.includes(poi.poi_id))
  const fallbackPreview = locales.filter(locale => locale !== 'en').map(locale => ({
    locale,
    count: selectedPois.filter(poi => !poi.content[locale]?.audio_url).length,
  })).filter(item => item.count > 0)
  const languageLabel = (locale: string) => data.languages.find(language => language.code === locale)?.native_name || locale.toUpperCase()
  const canQueueEnglish = Boolean(capabilities.tts && selectedPois.some(poi => poi.content.en?.text && !poi.content.en.audio_url))
  const problems = selectedPois.map(poi => ({ poi, issues: publicationIssues(poi, ['en']).map(issue => issue === 'Chọn danh mục chuẩn.' ? `Danh mục ${poi.category ? `“${poi.category}”` : 'chưa được chọn'} không hợp lệ. Chọn một trong các danh mục: ${Object.values(categories).join(', ')}.` : issue) })).filter(item => item.issues.length > 0)
  const problemCount = problems.reduce((total, item) => total + item.issues.length, 0)

  function selectZone(nextZoneId: string) {
    setSelectedPoiIds(null)
    setZoneId(nextZoneId)
    setVersion('1')
    setReleases([])
    setSelectedReleaseId(null)
    setLoadError('')
    setLoading(mode === 'live' && canManage && Boolean(nextZoneId))
  }

  useEffect(() => {
    if (!zones.length) return
    setZoneId(current => current || zones[0].zone_id)
  }, [data.zones])

  useEffect(() => {
    if (mode !== 'live' || !zoneId || !canManage) {
      setReleases([])
      setLoading(false)
      return
    }
    let closed = false
    let pending = false
    async function load() {
      if (pending) return
      pending = true
      try {
        const response = await api<{ releases: OfflineRelease[] }>(`/admin/offline-packs/releases?zone_id=${encodeURIComponent(zoneId)}`)
        if (!closed) {
          setReleases(response.releases)
          setLoadError('')
          const nextVersion = Math.max(0, ...response.releases.map(item => item.version)) + 1
          setVersion(current => Number(current) > Math.max(0, ...response.releases.map(item => item.version)) ? current : String(nextVersion))
        }
      } catch (error) {
        if (!closed) setLoadError((error as Error).message)
      } finally {
        pending = false
        if (!closed) setLoading(false)
      }
    }
    setLoading(true)
    void load()
    const timer = window.setInterval(() => void load(), 4000)
    return () => { closed = true; window.clearInterval(timer) }
  }, [mode, zoneId, canManage, refresh])

  async function create(event: FormEvent) {
    event.preventDefault()
    if (hasPartialSelection) { toast.info('Hãy chọn tất cả thuyết minh để tạo gói cho toàn bộ khu vực.'); return }
    setBusy(true)
    try {
      const release = await api<OfflineRelease>('/admin/offline-packs/releases', {
        method: 'POST', body: JSON.stringify({ zone_id: zoneId, version: Number(version) }),
      })
      toast.success(`Đã tạo bản v${release.version}. Hãy build gói chung để tiếp tục.`)
      setCreating(false)
      setReleases(current => [release, ...current.filter(item => item.id !== release.id)])
      setSelectedReleaseId(release.id)
      setRefresh(value => value + 1)
    } catch (error) { toast.error((error as Error).message) }
    finally { setBusy(false) }
  }

  async function createAutomatic() {
    if (!zoneId || !locales.length || !selectedPois.length || problems.length || hasPartialSelection) return
    setBusy(true)
    try {
      const result = await api<PackRelease>('/admin/offline-packs', {
        method: 'POST', body: JSON.stringify({ zone_id: zoneId, locales }),
      })
      toast.success(`Đã tạo phiên bản v${result.version}. Hệ thống đang đóng gói.`)
      setCreating(false)
      setReleases(current => [result, ...current.filter(item => item.id !== result.id)])
      setRefresh(value => value + 1)
    } catch (error) { toast.error((error as Error).message) }
    finally { setBusy(false) }
  }

  async function queueEnglish() {
    setBusy(true)
    try {
      const { tasks_created } = await api<{ tasks_created: string[] }>(
        `/admin/offline-packs/zones/${encodeURIComponent(zoneId)}/queue-english`, { method: 'POST' },
      )
      toast.success(tasks_created.length ? `Đã xếp hàng tạo ${tasks_created.length} audio tiếng Anh.` : 'Không có tác vụ mới cần tạo.')
      await reload()
    } catch (error) { toast.error((error as Error).message) }
    finally { setBusy(false) }
  }

  async function runAction(path: string, success: string) {
    setBusy(true)
    try {
      await api(path, { method: 'POST' })
      toast.success(success)
      setRefresh(value => value + 1)
    } catch (error) { toast.error((error as Error).message) }
    finally { setBusy(false) }
  }

  async function download(path: string, name: string) {
    try { await downloadApi(path, name) }
    catch (error) { toast.error((error as Error).message) }
  }

  const selectedZone: Zone | undefined = zones.find(zone => zone.zone_id === zoneId)
  const selectedRelease = releases.find(release => release.id === selectedReleaseId)
  return <>
    <Heading title="Gói offline" detail="Quản lý các bản phát hành và gói dữ liệu ngoại tuyến theo khu vực.">
      <button className="secondary-button" onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
      {canManage && <button type="button" className="primary-button" disabled={busy || mode !== 'live' || !zones.length} aria-haspopup="dialog" onClick={() => { setSelectedReleaseId(null); setCreating(true) }}><Plus size={17} aria-hidden="true" />Tạo bản phát hành</button>}
    </Heading>
    {mode !== 'live' && <Notice>Quản lý Offline Pack cần kết nối API và MySQL.</Notice>}
    {loadError && <Notice>{loadError}</Notice>}
    {!zones.length && <Empty text="Cần có ít nhất một Zone đang bật để tạo Offline Pack." />}
    {creating && canManage && zones.length > 0 && <CrudDialog title="Tạo bản phát hành" size="wide" onClose={() => { if (!busy) setCreating(false) }}><form className="admin-form offline-create" onSubmit={create}>
      <fieldset disabled={busy || mode !== 'live'}>
        <Field label="Khu vực">
          <AdminSelect required value={zoneId} onValueChange={selectedValue => selectZone(selectedValue)}>
            {zones.map(zone => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}
          </AdminSelect>
        </Field>
        <Field label="Phiên bản">
          <input type="number" min="1" step="1" required value={version} onChange={event => setVersion(event.target.value)} />
        </Field>
        <p>{selectedZone?.poi_count ?? 0} POI trong khu vực. Bạn có thể tạo bản phát hành để đóng gói từng phần hoặc chọn đóng gói tự động.</p>
        <OfflineNarrationPicker key={zoneId} pois={selectedPois} selectedIds={narrationIds} onChange={setSelectedPoiIds} locales={can('offline.manage') ? locales : ['en']} disabled={busy || mode !== 'live'} />
        {can('offline.manage') && <>
          <div className="field"><span>Ngôn ngữ cho build tự động</span><div className="admin-actions">{languages.map(language => <label className="admin-check" key={language.code}><input type="checkbox" disabled={busy || language.code === 'en'} checked={language.code === 'en' || locales.includes(language.code)} onChange={event => setLocales(event.target.checked ? [...locales, language.code] : locales.filter(value => value !== language.code))} />{language.native_name}</label>)}</div></div>
          {problems.length === 0 && fallbackPreview.length > 0 && <Notice>Thiếu audio theo ngôn ngữ đã chọn. Gói sẽ dùng audio tiếng Anh cho {fallbackPreview.map(({ locale, count }) => `${count} POI ở bản ${languageLabel(locale)}`).join(', ')}.</Notice>}
          {problems.length > 0 && <section className="offline-problems" aria-label="Các mục cần hoàn thiện" aria-live="polite"><h3>{problems.length} địa điểm cần hoàn thiện · {problemCount} mục còn thiếu hoặc chưa hợp lệ</h3><p>Chưa thể tạo gói tự động. Mở từng địa điểm dưới đây để sửa các mục được liệt kê.</p>{canQueueEnglish && <button className="secondary-button" type="button" disabled={busy} onClick={() => void queueEnglish()}>Tạo audio tiếng Anh còn thiếu</button>}<div className="offline-problem-list">{problems.map(({ poi, issues }) => <article className="offline-problem-item" key={poi.poi_id}><strong>{poiName(poi)}</strong>{can('poi.view') && <button type="button" className="text-button" onClick={() => navigate(`/pois/${poi.poi_id}`)}>Mở địa điểm để sửa →</button>}<ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></article>)}</div></section>}
        </>}
        <div className="admin-actions offline-create-actions">
          <button type="button" className="secondary-button" onClick={() => setCreating(false)}>Hủy</button>
          {can('offline.manage') && <button type="button" className="secondary-button" disabled={!zoneId || loading || Boolean(loadError) || hasPartialSelection || !locales.length || !selectedPois.length || problems.length > 0 || busy} onClick={() => void createAutomatic()}>Build gói tự động</button>}
          <button className="primary-button" disabled={!zoneId || loading || Boolean(loadError) || hasPartialSelection || !Number.isInteger(Number(version)) || Number(version) < 1}>{busy ? 'Đang xử lý…' : 'Tạo bản để build từng phần'}</button>
        </div>
        {loadError && <Notice>{loadError}</Notice>}
      </fieldset>
    </form></CrudDialog>}
    <section className="panel">
      <div className="offline-versions-header">
        <div><h2>Bản phát hành</h2><p>{releases.length} phiên bản</p></div>
        <AdminSelect className="select-control" aria-label="Chọn khu vực" value={zoneId} disabled={busy} onValueChange={selectedValue => selectZone(selectedValue)}>
          {zones.map(zone => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}
        </AdminSelect>
      </div>
      <div className="filter-row"><ListSearch value={query} onChange={setQuery} placeholder="Tìm phiên bản, trạng thái…" /><small>{filteredReleases.length} kết quả trong khu vực</small></div>
      {filteredReleases.length ? <ul className="offline-versions-list">
        {filteredReleases.map(release => <li key={release.id}>
          <button type="button" className="offline-version" aria-haspopup="dialog" onClick={() => setSelectedReleaseId(release.id)}>
            <span className="offline-version-icon" aria-hidden="true"><Package size={19} /></span>
            <span className="offline-version-name">
              <strong>Phiên bản v{release.version}</strong>
              <small>{release.poi_count} điểm · {dateLabel(release.created_at)}</small>
            </span>
            <span className="offline-version-status">
              <ReleaseStatus status={release.status} />
              {release.outdated && <span className="offline-version-outdated">Nguồn đã đổi</span>}
            </span>
            <span className="offline-version-link">Xem chi tiết</span>
          </button>
        </li>)}
      </ul> : <Empty text={loading ? 'Đang tải phiên bản…' : query ? 'Không có bản phát hành phù hợp.' : 'Khu vực này chưa có bản phát hành.'} />}
    </section>
    {selectedRelease && <CrudDialog title={`Gói offline · v${selectedRelease.version}`} size="wide" onClose={() => setSelectedReleaseId(null)}>
      <ReleaseDetails
        release={selectedRelease}
        zoneName={selectedZone?.name ?? selectedRelease.zone_id}
        languageCodes={languages.map(language => language.code)}
        languageLabel={languageLabel}
        canManage={canManage}
        canPublish={can('offline.publish')}
        busy={busy}
        runAction={runAction}
        download={download}
      />
    </CrudDialog>}
  </>
}

function ReleaseStatus({ status }: { status: string }) {
  return <span className={`offline-status offline-${status}`}>{statusLabels[status] || status}</span>
}

function ReleaseDetails({
  release, zoneName, languageCodes, languageLabel, canManage, canPublish, busy, runAction, download,
}: {
  release: PackRelease
  zoneName: string
  languageCodes: string[]
  languageLabel: (code: string) => string
  canManage: boolean
  canPublish: boolean
  busy: boolean
  runAction: (path: string, success: string) => Promise<void>
  download: (path: string, filename: string) => Promise<void>
}) {
  const automatic = Boolean(release.audio_fallback_counts)
  const canBuildCommon = canManage && !automatic && ['building', 'failed'].includes(release.status)
  const canBuildLanguage = canManage && !automatic && ['ready', 'published'].includes(release.status)
  const codes = [...new Set([
    ...release.languages.map(part => part.language_code),
    ...(canBuildLanguage ? languageCodes : []),
  ])]
  const fallback = Object.entries(release.audio_fallback_counts ?? {})
    .filter(([, count]) => count > 0)
    .map(([locale, count]) => `${languageLabel(locale)} dùng audio tiếng Anh cho ${count} POI`)
    .join(' · ')
  const releasePath = `/admin/offline-packs/releases/${release.id}`
  const filesPath = `/admin/offline-packs/${release.id}`
  const publishDisabled = busy || release.outdated || (!automatic && !release.languages.some(part => part.status === 'ready' && !part.outdated))

  return <div className="offline-release-detail">
    <div className="offline-dialog-meta">
      <div><strong>{zoneName}</strong><small>{release.poi_count} điểm · Tạo {dateLabel(release.created_at)}</small></div>
      <ReleaseStatus status={release.status} />
    </div>
    {release.outdated && <Notice>Nguồn đã thay đổi. Build lại phần bị ảnh hưởng trước khi phát hành.</Notice>}
    {release.error && <p className="admin-error" role="alert">{release.error}</p>}
    {fallback && <Notice>{fallback}</Notice>}
    <ul className="offline-file-list" aria-label="Các phần của gói">
      <ReleaseFile
        title="Gói dữ liệu chung"
        size={release.common_size_bytes}
        checksum={release.common_sha256}
        url={release.common_file_url}
        filename={`${release.id}-common.zip`}
        download={download}
      >
        {canBuildCommon && <button type="button" className="secondary-button" disabled={busy} onClick={() => void runAction(`${releasePath}/build-common`, 'Đã build xong gói chung.')}>Build gói chung</button>}
      </ReleaseFile>
      {codes.map(code => {
        const part = release.languages.find(item => item.language_code === code)
        return <ReleaseFile key={code}
          title={languageLabel(code)}
          status={part?.status}
          size={part?.size_bytes}
          checksum={part?.sha256}
          outdated={part?.outdated}
          error={part?.error}
          url={part?.file_url}
          filename={`${release.id}-${code}.zip`}
          download={download}
        >
          {canBuildLanguage && languageCodes.includes(code) && <button type="button" disabled={busy || part?.status === 'building'} className="secondary-button" onClick={() => void runAction(`${releasePath}/languages/${encodeURIComponent(code)}/build`, `Đã build xong bản ${languageLabel(code)}.`)}>Build {code.toUpperCase()}</button>}
        </ReleaseFile>
      })}
    </ul>
    {(release.status === 'published' || (canPublish && release.status === 'ready')) && <div className="offline-version-actions">
      {release.status === 'published' && <small>Đang phục vụ app · Phát hành {dateLabel(release.published_at)}</small>}
      {canPublish && release.status === 'ready' && <button type="button" disabled={publishDisabled} className="primary-button" onClick={() => void runAction(`${automatic ? filesPath : releasePath}/publish`, 'Đã phát hành gói offline.')}>Phát hành</button>}
      {canPublish && automatic && release.status === 'published' && <button type="button" disabled={busy} className="secondary-button" onClick={() => void runAction(`${filesPath}/withdraw`, 'Đã thu hồi gói offline.')}>Thu hồi</button>}
    </div>}
  </div>
}

function ReleaseFile({
  title, status, size, checksum, outdated, error, url, filename, download, children,
}: {
  title: string
  status?: string
  size?: number | null
  checksum?: string | null
  outdated?: boolean
  error?: string | null
  url?: string | null
  filename: string
  download: (path: string, filename: string) => Promise<void>
  children?: ReactNode
}) {
  return <li className="offline-file">
    <div className="offline-file-info">
      <strong>{title}</strong>
      <div className="offline-file-meta">
        {status && <ReleaseStatus status={status} />}
        {size != null && <span>{sizeLabel(size)}</span>}
        {!status && size == null && <span>Chưa có tệp</span>}
        {outdated && <span className="offline-version-outdated">Nguồn đã đổi</span>}
      </div>
      {error && <small className="admin-error">{error}</small>}
      {checksum && <p className="offline-file-checksum"><span>SHA-256</span><code>{checksum}</code></p>}
    </div>
    <div className="offline-file-actions">
      {children}
      {url && <button type="button" className="secondary-button" aria-label={`Tải ZIP · ${title}`} onClick={() => void download(url, filename)}><Download size={15} aria-hidden="true" />Tải ZIP</button>}
    </div>
  </li>
}
