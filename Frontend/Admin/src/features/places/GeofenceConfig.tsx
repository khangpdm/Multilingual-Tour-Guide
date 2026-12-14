import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { useConfirmation } from '../../shared/notifications'
import { api } from '../../admin/api'
import { useAdmin } from '../../admin/store'
import { Field, Notice } from '../../shared/ui'
import { DetailDialog } from '../../shared/DetailDialog'

export function GeofenceConfig() {
  const confirmAction = useConfirmation()
  const { mode, can, mutate, busy } = useAdmin()
  const input = useRef<HTMLInputElement>(null)
  const [radius, setRadius] = useState(30)
  const [savedRadius, setSavedRadius] = useState<number | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    if (mode !== 'live') return
    void api<{ radius_m: number }>('/admin/settings/geofence').then(result => {
      if (cancelled) return
      setRadius(result.radius_m)
      setSavedRadius(result.radius_m)
    }).catch(reason => { if (!cancelled) setError((reason as Error).message) })
    return () => { cancelled = true }
  }, [mode])
  async function save(event: FormEvent<HTMLFormElement>, close: () => void) {
    event.preventDefault()
    if (!await confirmAction(`Áp dụng bán kính ${radius} m cho tất cả POI và tạo phiên bản mới cho POI bị thay đổi?`)) return
    try {
      await mutate({ permission: 'system.manage_constants', path: '/admin/settings/geofence', method: 'PUT', body: { radius_m: radius }, action: 'system.geofence_update', target: 'geofence_radius_m', demo: state => state })
      setSavedRadius(radius)
      close()
      toast.success('Đã cập nhật bán kính chung. Gói offline cũ cần build lại.')
    } catch (reason) { toast.error((reason as Error).message) }
  }
  if (!can('system.manage_constants')) return null
  return <DetailDialog
    className="zone-settings"
    title="Bán kính kích hoạt chung"
    detail={savedRadius === null ? 'Áp dụng cho tất cả điểm tham quan' : `${savedRadius} m · Áp dụng cho tất cả điểm tham quan`}
    actionLabel="Chỉnh bán kính"
    initialFocus={input}
    onOpen={() => { if (savedRadius !== null) setRadius(savedRadius) }}
    closeLabel={false}
  >
    {close => <form className="admin-form" onSubmit={event => void save(event, close)}>
      <Field label="Bán kính kích hoạt (10–500 m)"><input ref={input} required type="number" min={10} max={500} step={1} value={Number.isNaN(radius) ? '' : radius} disabled={savedRadius === null || busy} onChange={event => setRadius(event.target.valueAsNumber)} /></Field>
      {error && <Notice>{error}</Notice>}
      <div className="admin-actions">
        <button className="primary-button" disabled={savedRadius === null || busy}>Áp dụng bán kính</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={close}>Hủy</button>
      </div>
    </form>}
  </DetailDialog>
}
