import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../../admin/api'
import { dateLabel, poiName, useAdmin } from '../../admin/store'
import type { OfflineRelease, Permission, Zone } from '../../admin/types'
import { downloadApi, Empty, Field, Heading, Notice } from '../../shared/ui'
import { categories, publicationIssues } from '../places/PoiReview'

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
  const [zoneId, setZoneId] = useState('')
  const [version, setVersion] = useState('1')
  const [releases, setReleases] = useState<PackRelease[]>([])
  const [locales, setLocales] = useState<string[]>(['en'])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const canManage = canManageOffline(can)
  const languages = data.languages.filter(language => language.is_active)
  const selectedPois = data.pois.filter(poi => poi.zone_id === zoneId && poi.status === 'active')
  const fallbackPreview = locales.filter(locale => locale !== 'en').map(locale => ({
    locale,
    count: selectedPois.filter(poi => !poi.content[locale]?.audio_url).length,
  })).filter(item => item.count > 0)
  const languageLabel = (locale: string) => data.languages.find(language => language.code === locale)?.native_name || locale.toUpperCase()
  const canQueueEnglish = Boolean(capabilities.tts && selectedPois.some(poi => poi.content.en?.text && !poi.content.en.audio_url))
  const problems = selectedPois.map(poi => ({ poi, issues: publicationIssues(poi, ['en']).map(issue => issue === 'Chọn danh mục chuẩn.' ? `Danh mục ${poi.category ? `“${poi.category}”` : 'chưa được chọn'} không hợp lệ. Chọn một trong các danh mục: ${Object.values(categories).join(', ')}.` : issue) })).filter(item => item.issues.length > 0)
  const problemCount = problems.reduce((total, item) => total + item.issues.length, 0)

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
    setBusy(true)
    try {
      const release = await api<OfflineRelease>('/admin/offline-packs/releases', {
        method: 'POST', body: JSON.stringify({ zone_id: zoneId, version: Number(version) }),
      })
      toast.success(`Đã tạo release v${release.version}. Hãy build Common Pack để tiếp tục.`)
      setRefresh(value => value + 1)
    } catch (error) { toast.error((error as Error).message) }
    finally { setBusy(false) }
  }

  async function createAutomatic() {
    if (!zoneId || !locales.length || !selectedPois.length || problems.length) return
    setBusy(true)
    try {
      const result = await api<PackRelease>('/admin/offline-packs', {
        method: 'POST', body: JSON.stringify({ zone_id: zoneId, locales }),
      })
      toast.success(`Đã tạo phiên bản v${result.version}. Hệ thống đang đóng gói.`)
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
  return <>
    <Heading title="Gói offline" detail="Tạo release, build dữ liệu chung và từng ngôn ngữ riêng, sau đó phát hành cho ứng dụng.">
      <button className="secondary-button" onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
    </Heading>
    {mode !== 'live' && <Notice>Quản lý Offline Pack cần kết nối API và MySQL.</Notice>}
    {loadError && <Notice>{loadError}</Notice>}
    {!zones.length && <Empty text="Cần có ít nhất một Zone đang bật để tạo Offline Pack." />}
    {canManage && zones.length > 0 && <form className="panel admin-form" onSubmit={create}>
      <h2>Tạo release hoặc build tự động</h2>
      <fieldset disabled={busy || mode !== 'live'}>
        <Field label="Zone">
          <select required value={zoneId} onChange={event => { setZoneId(event.target.value); setReleases([]) }}>
            {zones.map(zone => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}
          </select>
        </Field>
        <Field label="Version">
          <input type="number" min="1" step="1" required value={version} onChange={event => setVersion(event.target.value)} />
        </Field>
        <p>{selectedZone?.poi_count ?? 0} POI trong Zone. Tạo release chưa build artifact; build Common Pack và shard theo ngôn ngữ ở từng release bên dưới.</p>
        <div className="admin-actions">
          <button className="primary-button" disabled={!zoneId || !Number.isInteger(Number(version)) || Number(version) < 1}>Tạo release để build từng phần</button>
          {can('offline.manage') && <button type="button" className="secondary-button" disabled={!zoneId || !locales.length || !selectedPois.length || problems.length > 0 || busy} onClick={() => void createAutomatic()}>Build gói tự động</button>}
        </div>
        {can('offline.manage') && <>
          <div className="field"><span>Ngôn ngữ cho build tự động</span><div className="admin-actions">{languages.map(language => <label className="admin-check" key={language.code}><input type="checkbox" disabled={busy || language.code === 'en'} checked={language.code === 'en' || locales.includes(language.code)} onChange={event => setLocales(event.target.checked ? [...locales, language.code] : locales.filter(value => value !== language.code))} />{language.native_name}</label>)}</div></div>
          {problems.length === 0 && fallbackPreview.length > 0 && <Notice>Thiếu audio theo ngôn ngữ đã chọn. Gói sẽ dùng audio tiếng Anh cho {fallbackPreview.map(({ locale, count }) => `${count} POI ở bản ${languageLabel(locale)}`).join(', ')}.</Notice>}
          {problems.length > 0 && <section className="offline-problems" aria-label="Các mục cần hoàn thiện" aria-live="polite"><h3>{problems.length} địa điểm cần hoàn thiện · {problemCount} mục còn thiếu hoặc chưa hợp lệ</h3><p>Chưa thể tạo gói tự động. Mở từng địa điểm dưới đây để sửa các mục được liệt kê.</p>{canQueueEnglish && <button className="secondary-button" type="button" disabled={busy} onClick={() => void queueEnglish()}>Tạo audio tiếng Anh còn thiếu</button>}<div className="offline-problem-list">{problems.map(({ poi, issues }) => <article className="offline-problem-item" key={poi.poi_id}><strong>{poiName(poi)}</strong>{can('poi.view') && <button type="button" className="text-button" onClick={() => navigate(`/pois/${poi.poi_id}`)}>Mở địa điểm để sửa →</button>}<ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></article>)}</div></section>}
        </>}
      </fieldset>
    </form>}
    <section className="panel">
      <div className="filter-row"><h2>Release của Zone</h2><select className="select-control" aria-label="Chọn Zone" value={zoneId} onChange={event => setZoneId(event.target.value)}>{zones.map(zone => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}</select></div>
      {loading ? <Empty text="Đang tải release…" /> : !releases.length ? <Empty text="Zone này chưa có release." /> : <div className="offline-release-list">
        {releases.map(release => <article className="offline-release" key={release.id}>
          <header><div><h3>{selectedZone?.name || release.zone_id} · v{release.version}</h3><small>{release.poi_count} POI · Tạo {dateLabel(release.created_at)}</small></div><span className={`offline-status offline-${release.status}`}>{statusLabels[release.status] || release.status}</span></header>
          {release.outdated && <Notice>Nội dung nguồn đã thay đổi. Build lại artifact bị thay đổi trước khi phát hành.</Notice>}
          {release.error && <p className="admin-error" role="alert">{release.error}</p>}
          {Object.entries(release.audio_fallback_counts ?? {}).some(([, count]) => count > 0) && <small>{Object.entries(release.audio_fallback_counts ?? {}).filter(([, count]) => count > 0).map(([locale, count]) => `${languageLabel(locale)} dùng audio tiếng Anh cho ${count} POI`).join(' · ')}</small>}
          <div className="offline-parts">
            <div><strong>Common Pack</strong><span>{sizeLabel(release.common_size_bytes)}</span>{release.common_sha256 && <small className="checksum">SHA-256: {release.common_sha256}</small>}{release.common_file_url && <button className="text-button" onClick={() => void download(release.common_file_url!, `${release.id}-common.zip`)}>Tải ZIP</button>}</div>
            {release.languages.map(part => <div key={part.language_code}><strong>{part.language_code.toUpperCase()}</strong><span>{statusLabels[part.status] || part.status} · {sizeLabel(part.size_bytes)}</span>{part.outdated && <small>Nguồn đã đổi</small>}{part.error && <small className="admin-error">{part.error}</small>}{part.sha256 && <small className="checksum">SHA-256: {part.sha256}</small>}{part.file_url && <button className="text-button" onClick={() => void download(part.file_url!, `${release.id}-${part.language_code}.zip`)}>Tải ZIP</button>}</div>)}
          </div>
          <div className="admin-actions">
            {canManage && !release.audio_fallback_counts && ['building', 'failed'].includes(release.status) && <button disabled={busy} className="secondary-button" onClick={() => void runAction(`/admin/offline-packs/releases/${release.id}/build-common`, 'Đã build xong Common Pack.')}>Build Common Pack</button>}
            {canManage && !release.audio_fallback_counts && ['ready', 'published'].includes(release.status) && languages.map(language => {
              const shard = release.languages.find(item => item.language_code === language.code)
              const isBusy = shard?.status === 'building'
              return <button key={language.code} disabled={busy || isBusy} className="secondary-button" onClick={() => void runAction(`/admin/offline-packs/releases/${release.id}/languages/${encodeURIComponent(language.code)}/build`, `Đã build xong shard ${language.code}.`)}>{isBusy ? `${language.code} đang build…` : `Build ${language.code}`}</button>
            })}
            {can('offline.publish') && release.status === 'ready' && <button disabled={busy || release.outdated || (!release.audio_fallback_counts && !release.languages.some(part => part.status === 'ready' && !part.outdated))} className="primary-button" onClick={() => void runAction(release.audio_fallback_counts ? `/admin/offline-packs/${release.id}/publish` : `/admin/offline-packs/releases/${release.id}/publish`, 'Đã phát hành release.')}>Publish</button>}
            {release.status === 'published' && <small>Đang phục vụ app · phát hành {dateLabel(release.published_at)}</small>}
            {can('offline.publish') && release.audio_fallback_counts && release.status === 'published' && <button disabled={busy} className="secondary-button" onClick={() => void runAction(`/admin/offline-packs/${release.id}/withdraw`, 'Đã thu hồi gói offline.')}>Thu hồi</button>}
          </div>
        </article>)}
      </div>}
    </section>
  </>
}
