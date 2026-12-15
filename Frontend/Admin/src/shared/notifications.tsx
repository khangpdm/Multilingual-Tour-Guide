import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast, Toaster } from 'sonner'

let cancelActiveConfirmation: (() => void) | undefined

export function useConfirmation() {
  const cancelOnUnmount = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => cancelOnUnmount.current?.(), [])

  return (message: string) => new Promise<boolean>(resolve => {
    cancelActiveConfirmation?.()
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    const cancel = () => finish(false)
    const id = toast('Xác nhận thao tác', {
      description: message,
      duration: Infinity,
      className: 'admin-confirmation',
      action: { label: 'Xác nhận', onClick: () => finish(true) },
      cancel: { label: 'Hủy', onClick: cancel },
      onDismiss: cancel,
    })

    function finish(confirmed: boolean) {
      if (controller.signal.aborted) return
      controller.abort()
      cancelActiveConfirmation = undefined
      cancelOnUnmount.current = undefined
      toast.dismiss(id)
      resolve(confirmed)
    }

    cancelActiveConfirmation = cancel
    cancelOnUnmount.current = cancel
    document.addEventListener('click', event => {
      if (!(event.target instanceof Element) || !event.target.closest('.admin-confirmation')) cancel()
    }, options)
    document.addEventListener('change', cancel, options)
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }
    }, options)
  })
}

export function AdminToaster({ theme }: { theme: 'light' | 'dark' }) {
  const [container] = useState(() => {
    const element = document.createElement('div')
    element.id = 'admin-notifications'
    return element
  })

  useLayoutEffect(() => {
    document.body.appendChild(container)
    return () => container.remove()
  }, [container])

  return createPortal(<Toaster
    position="top-right"
    theme={theme}
    richColors
    closeButton
    duration={5000}
    visibleToasts={3}
    mobileOffset={16}
    containerAriaLabel="Thông báo quản trị"
    toastOptions={{ closeButtonAriaLabel: 'Đóng thông báo' }}
    style={{ fontFamily: 'var(--font-display)' }}
  />, container)
}
