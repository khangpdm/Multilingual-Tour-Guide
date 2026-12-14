import { useEffect, useRef, useState } from 'react'
import type { AdministrativeAddress, Poi } from '../../admin/types'
import { emptyAddress, LatestAddressRequest, lookupAdministrativeAddress } from './administrativeAddress'

const token = (import.meta as ImportMeta & { env: Record<string, string> }).env.VITE_MAPBOX_ACCESS_TOKEN?.trim()

export function useCoordinateAddress(onResult: (value: Omit<AdministrativeAddress, 'detail'>) => void) {
  const latest = useRef(new LatestAddressRequest())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const callback = useRef(onResult)
  callback.current = onResult
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  function cancel() {
    clearTimeout(timer.current)
    latest.current.cancel()
    setLoading(false)
    setStatus('')
  }
  useEffect(() => () => { clearTimeout(timer.current); latest.current.cancel() }, [])
  function locate(location: Poi['location']) {
    clearTimeout(timer.current)
    const request = latest.current.start()
    callback.current(emptyAddress())
    setLoading(true)
    setStatus('Đang xác định địa chỉ…')
    timer.current = setTimeout(async () => {
      const timeout = setTimeout(() => {
        if (request.current()) {
          latest.current.cancel()
          setLoading(false)
          setStatus('Tra cứu quá lâu. Vui lòng chọn địa chỉ thủ công.')
        }
      }, 15000)
      try {
        const message = await lookupAdministrativeAddress(token, location, request, value => callback.current(value))
        if (request.current()) setStatus(message)
      } catch (error) {
        if (request.current()) setStatus(error instanceof Error ? error.message : 'Không tra cứu được địa chỉ. Vui lòng chọn thủ công.')
      } finally {
        clearTimeout(timeout)
        if (request.current()) setLoading(false)
      }
    }, 450)
  }
  return { locate, cancel, status, loading }
}
