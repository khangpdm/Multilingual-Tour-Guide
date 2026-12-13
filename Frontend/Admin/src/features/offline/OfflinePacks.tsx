import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api } from '../../admin/api'
import { dateLabel, useAdmin } from '../../admin/store'
import type { OfflineRelease, Permission, Zone } from '../../admin/types'
import { downloadApi, Empty, Field, Heading, Notice } from '../../shared/ui'

const statusLabels: Record<string, string> = {
  building: 'Đang xử lý', ready: 'Sẵn sàng', published: 'Đang phát hành',
  superseded: 'Đã thay thế', failed: 'Thất bại',
}
const sizeLabel = (size: number | null | undefined) => size == null ? '—' : `${(size / 1024 / 1024).toFixed(2)} MB`
const canManageOffline = (can: (permission: Permission) => boolean) => can('offline_pack.manage') || can('offline.manage')

export function OfflinePacks() {
  const { data, can, mode } = useAdmin()
  const zones = data.zones.filter(zone => zone.is_active)
  const [zoneId, setZoneId] = useState('')
  const [version, setVersion] = useState('1')
  const [releases, setReleases] = useState<OfflineRelease[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const canManage = canManageOffline(can)
  const languages = data.languages.filter(language => language.is_active)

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
      <h2>Tạo release</h2>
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
        <button className="primary-button" disabled={!zoneId || !Number.isInteger(Number(version)) || Number(version) < 1}>Tạo release</button>
      </fieldset>
    </form>}
    <section className="panel">
      <div className="filter-row"><h2>Release của Zone</h2><select className="select-control" aria-label="Chọn Zone" value={zoneId} onChange={event => setZoneId(event.target.value)}>{zones.map(zone => <option key={zone.zone_id} value={zone.zone_id}>{zone.name}</option>)}</select></div>
      {loading ? <Empty text="Đang tải release…" /> : !releases.length ? <Empty text="Zone này chưa có release." /> : <div className="offline-release-list">
        {releases.map(release => <article className="offline-release" key={release.id}>
          <header><div><h3>{selectedZone?.name || release.zone_id} · v{release.version}</h3><small>{release.poi_count} POI · Tạo {dateLabel(release.created_at)}</small></div><span className={`offline-status offline-${release.status}`}>{statusLabels[release.status] || release.status}</span></header>
          {release.outdated && <Notice>Nội dung nguồn đã thay đổi. Build lại artifact bị thay đổi trước khi phát hành.</Notice>}
          {release.error && <p className="admin-error" role="alert">{release.error}</p>}
          <div className="offline-parts">
            <div><strong>Common Pack</strong><span>{sizeLabel(release.common_size_bytes)}</span>{release.common_sha256 && <small className="checksum">SHA-256: {release.common_sha256}</small>}{release.common_file_url && <button className="text-button" onClick={() => void download(release.common_file_url!, `${release.id}-common.zip`)}>Tải ZIP</button>}</div>
            {release.languages.map(part => <div key={part.language_code}><strong>{part.language_code.toUpperCase()}</strong><span>{statusLabels[part.status] || part.status} · {sizeLabel(part.size_bytes)}</span>{part.outdated && <small>Nguồn đã đổi</small>}{part.error && <small className="admin-error">{part.error}</small>}{part.sha256 && <small className="checksum">SHA-256: {part.sha256}</small>}{part.file_url && <button className="text-button" onClick={() => void download(part.file_url!, `${release.id}-${part.language_code}.zip`)}>Tải ZIP</button>}</div>)}
          </div>
          <div className="admin-actions">
            {canManage && ['building', 'failed'].includes(release.status) && <button disabled={busy} className="secondary-button" onClick={() => void runAction(`/admin/offline-packs/releases/${release.id}/build-common`, 'Đã build xong Common Pack.')}>Build Common Pack</button>}
            {canManage && ['ready', 'published'].includes(release.status) && languages.map(language => {
              const shard = release.languages.find(item => item.language_code === language.code)
              const isBusy = shard?.status === 'building'
              return <button key={language.code} disabled={busy || isBusy} className="secondary-button" onClick={() => void runAction(`/admin/offline-packs/releases/${release.id}/languages/${encodeURIComponent(language.code)}/build`, `Đã build xong shard ${language.code}.`)}>{isBusy ? `${language.code} đang build…` : `Build ${language.code}`}</button>
            })}
            {canManage && release.status === 'ready' && <button disabled={busy || release.outdated || !release.languages.some(part => part.status === 'ready' && !part.outdated)} className="primary-button" onClick={() => void runAction(`/admin/offline-packs/releases/${release.id}/publish`, 'Đã phát hành release.')}>Publish</button>}
            {release.status === 'published' && <small>Đang phục vụ app · phát hành {dateLabel(release.published_at)}</small>}
          </div>
        </article>)}
      </div>}
    </section>
  </>
}
