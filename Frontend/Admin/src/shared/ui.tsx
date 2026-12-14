import { AdminSelect } from './AdminSelect'
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { X } from 'lucide-react'
import { useAdmin } from '../admin/store'
import { apiBase, apiFetch, responseError } from '../admin/api'

export function Heading({ title, detail, eyebrow, children }: { title: string; detail: string; eyebrow?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-heading">
      <div className="page-heading-copy">
        {eyebrow ? <p className="page-heading-context">{eyebrow}</p> : <p className="eyebrow">MULTILINGUAL TOUR GUIDE</p>}
        <h1>{title}</h1>
        <p className="page-subtitle">{detail}</p>
      </div>
      {children && <div className="heading-actions">{children}</div>}
    </div>
  )
}
export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}</label> }
const statusNames: Record<string, string> = { published: 'Công khai', unpublished: 'Đã gỡ công khai', archived: 'Đã lưu trữ', active: 'Hoạt động', deactivated: 'Vô hiệu hóa', locked: 'Đã khóa', pending_activation: 'Chờ kích hoạt', queued: 'Chờ xử lý', processing: 'Đang xử lý', completed: 'Hoàn tất', failed: 'Thất bại', cancelled: 'Đã hủy', inactive: 'Đã tắt', ready: 'Sẵn sàng', pending: 'Đang xử lý', missing: 'Chưa có', low: 'Thấp', medium: 'Trung bình', high: 'Cao', unknown: 'Chưa đủ dữ liệu' }
export function Status({ value }: { value: string }) { return <span className={`status-badge badge-${['failed', 'locked', 'deactivated', 'unpublished', 'inactive', 'high'].includes(value) ? 'danger' : ['queued', 'processing', 'pending_activation', 'pending', 'medium'].includes(value) ? 'warn' : ['archived', 'cancelled', 'missing', 'unknown'].includes(value) ? 'neutral' : 'ready'}`}><i />{statusNames[value] || value}</span> }
export function Notice({ children }: { children: ReactNode }) { return <p className="admin-notice" role="status">{children}</p> }
export function Empty({ text = 'Không có dữ liệu phù hợp.' }: { text?: string }) { return <div className="empty-note">{text}</div> }
function isDialogBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false
  const bounds = event.currentTarget.getBoundingClientRect()
  return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom
}
export function CrudDialog({ title, children, onClose, size = 'default', open = true, initialFocus, className }: {
  title: string
  children: ReactNode
  onClose: () => void
  size?: 'default' | 'wide'
  open?: boolean
  initialFocus?: RefObject<HTMLElement | null>
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropPressed = useRef(false)
  useLayoutEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const notifications = document.getElementById('admin-notifications')
    const parent = notifications?.parentElement
    const element = dialog.current
    element?.showModal()
    if (notifications) element?.appendChild(notifications)
    initialFocus?.current?.focus()
    return () => {
      element?.close()
      if (notifications?.parentElement === element && notifications) {
        const destination = parent?.isConnected ? parent : document.body
        destination.appendChild(notifications)
      }
      previous?.focus()
    }
  }, [open, initialFocus])
  return <dialog ref={dialog} className={`crud-dialog native-dialog${size === 'wide' ? ' dialog-wide' : ''}${className ? ` ${className}` : ''}`} onPointerDown={event => { backdropPressed.current = event.button === 0 && isDialogBackdrop(event) }} onPointerCancel={() => { backdropPressed.current = false }} onClick={event => { const dismiss = backdropPressed.current && isDialogBackdrop(event); backdropPressed.current = false; if (dismiss) onClose() }} onCancel={event => {
    // File inputs also emit a bubbling `cancel` event when their picker is dismissed.
    // Only treat a cancel targeted at the dialog itself (e.g. Escape) as a close request.
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    onClose()
  }} aria-label={title}><div className="crud-dialog-head"><h2>{title}</h2><button type="button" className="dialog-close-button" aria-label="Đóng biểu mẫu" onClick={onClose}><X size={18} strokeWidth={1.8} /></button></div><div className="crud-dialog-body">{children}</div></dialog>
}
export function DemoNotice() { const { error, busy } = useAdmin(); return <>{busy && <Notice>Đang đồng bộ dữ liệu…</Notice>}{error && <p className="admin-error" role="alert">{error}</p>}</> }
export function usePagination<T>(items: T[]) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))
  const current = Math.min(page, totalPages)
  return { rows: items.slice((current - 1) * pageSize, current * pageSize), controls: <div className="pagination"><span>{items.length} kết quả</span><AdminSelect aria-label="Số dòng mỗi trang" value={pageSize} onValueChange={selectedValue => { setPageSize(Number(selectedValue)); setPage(1) }}>{[20, 50, 100].map(size => <option key={size} value={size}>{size} dòng</option>)}</AdminSelect><button className="secondary-button" disabled={current === 1} onClick={() => setPage(current - 1)}>Trước</button><span>{current}/{totalPages}</span><button className="secondary-button" disabled={current === totalPages} onClick={() => setPage(current + 1)}>Sau</button></div> }
}
export function saveBlob(blob: Blob, filename: string) { const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const quote = (value: string | number) => `"${String(value).replace(/^[=+@\-\t\r]/, match => `'${match}`).replaceAll('"', '""')}"`
  saveBlob(new Blob(['\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename)
}
export async function downloadApi(path: string, filename: string) {
  let response = await apiFetch(`${apiBase}${path}`, { credentials: 'include' })
  if (response.status === 401) { const refresh = await apiFetch(`${apiBase}/auth/refresh`, { method: 'POST', credentials: 'include' }); if (refresh.ok) response = await apiFetch(`${apiBase}${path}`, { credentials: 'include' }) }
  if (!response.ok) { if (response.status === 401) window.dispatchEvent(new Event('admin-session-expired')); const body = await response.json().catch(() => null); throw new Error(body?.error?.message || responseError(response.status)) }
  let blob: Blob
  try { blob = await response.blob() } catch { throw new Error('Không tải được tệp. Vui lòng kiểm tra kết nối và thử lại.') }
  saveBlob(blob, filename)
}
const fieldNames: Record<string, string> = {
  poi_id: 'POI ID', name: 'Tên địa điểm', value: 'Số lượt', metric: 'Chỉ số',
  missing_locales: 'Ngôn ngữ còn thiếu', type: 'Loại thiếu', qr_scans: 'Lượt quét QR',
  total_plays: 'Tổng lượt nghe', qr_plays: 'Lượt nghe từ QR', qr_rate_percentage: 'Tỷ lệ QR (%)',
  locale: 'Ngôn ngữ', devices: 'Thiết bị', percentage: 'Tỷ lệ (%)', total_devices: 'Tổng thiết bị',
  days: 'Số ngày', offline_pack_downloaded: 'Thiết bị tải gói', adoption_rate_percentage: 'Tỷ lệ tải gói (%)',
  tier1_hit_rate: 'Audio có sẵn (%)', tier1_5_rate: 'Tạo theo yêu cầu (%)', tier2_rate: 'Cloud TTS (%)',
  tier3_offline_fallback_rate: 'TTS trên thiết bị (%)', pois_checked: 'POI đã kiểm tra', pois_with_gaps: 'POI còn thiếu',
  bucket_start: 'Mốc thời gian (UTC+7)', visit_count: 'Lượt ghé', lat: 'Vĩ độ', lng: 'Kinh độ', level: 'Mức độ',
}
export const fieldLabel = (key: string) => fieldNames[key] || key
export function ResultTable({ rows }: { rows: Record<string, unknown>[] }) {
  const pagination = usePagination(rows)
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))]
  if (!rows.length) return <Empty />
  const display = (column: string, value: unknown): ReactNode => {
    if (value === null || value === undefined) return '—'
    if (column === 'level') return <Status value={String(value)} />
    if (column === 'bucket_start') return new Date(String(value)).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    if (value === 'missing_translation') return 'Thiếu bản dịch'
    if (value === 'missing_pregen_audio') return 'Thiếu audio'
    if (Array.isArray(value)) return value.join(', ')
    return typeof value === 'object' ? JSON.stringify(value) : String(value)
  }
  return <><div className="table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{fieldLabel(column)}</th>)}</tr></thead><tbody>{pagination.rows.map((row, index) => <tr key={index}>{columns.map(column => <td key={column}>{display(column, row[column])}</td>)}</tr>)}</tbody></table></div>{pagination.controls}</>
}
