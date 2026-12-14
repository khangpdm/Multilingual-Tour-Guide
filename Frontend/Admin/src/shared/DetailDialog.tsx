import { useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { CrudDialog } from './ui'

export function DetailDialog({
  title,
  detail,
  actionLabel = 'Xem chi tiết',
  className,
  size,
  keepMounted = false,
  initialFocus,
  onOpen,
  closeLabel = 'Đóng',
  children,
}: {
  title: string
  detail?: ReactNode
  actionLabel?: string
  className?: string
  size?: 'default' | 'wide'
  keepMounted?: boolean
  initialFocus?: RefObject<HTMLElement | null>
  onOpen?: () => void
  closeLabel?: string | false
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)

  return <div
    className={className ? `admin-detail ${className}` : 'admin-detail'}
    onInvalidCapture={event => {
      if (open || !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement)) return
      const field = event.target
      if (field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') === field) {
        // Make the invalid field visible before the browser moves focus to it.
        flushSync(() => setOpen(true))
      }
    }}
  >
    <button type="button" className="admin-detail-trigger" aria-haspopup="dialog" onClick={() => { onOpen?.(); setOpen(true) }}>
      <span className="admin-detail-copy">
        <strong>{title}</strong>
        {detail != null && <span className="admin-detail-description">{detail}</span>}
      </span>
      <span className="admin-detail-action">{actionLabel}</span>
    </button>
    {(open || keepMounted) && <CrudDialog title={title} size={size} open={open} onClose={close} initialFocus={initialFocus}>
      {typeof children === 'function' ? children(close) : children}
      {closeLabel && <div className="admin-detail-footer">
        <button type="button" className="secondary-button" onClick={close}>{closeLabel}</button>
      </div>}
    </CrudDialog>}
  </div>
}
