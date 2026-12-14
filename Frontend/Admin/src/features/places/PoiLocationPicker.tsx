import { useEffect, useRef, useState } from 'react'
import { DetailDialog } from '../../shared/DetailDialog'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import type { Poi, Zone } from '../../admin/types'
import { Field } from '../../shared/ui'
import { locationInZone, validLocation } from './location'
import { geocode, type GeocodeFeature } from './administrativeAddress'

type Props = { value: Poi['location']; zone?: Zone; disabled: boolean; onChange: (location: Poi['location']) => void }

const environment = (import.meta as ImportMeta & { env: Record<string, string> }).env
const mapboxToken = environment.VITE_MAPBOX_ACCESS_TOKEN?.trim()
const zoneSource = 'selected-zone'

export function PoiLocationPicker({ value, zone, disabled, onChange }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<mapboxgl.Map | null>(null)
  const styleReady = useRef(false)
  const marker = useRef<mapboxgl.Marker | null>(null)
  const current = useRef({ value, disabled, onChange })
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState('')
  const [mapError, setMapError] = useState('')
  const [manual, setManual] = useState({ lat: '', lng: '' })
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeocodeFeature[]>([])
  const [searching, setSearching] = useState(false)
  const searchRequest = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  current.current = { value, disabled, onChange }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; searchRequest.current?.abort() }
  }, [])

  async function search() {
    if (!query.trim() || disabled) return
    searchRequest.current?.abort()
    const controller = new AbortController()
    searchRequest.current = controller
    const timeout = setTimeout(() => controller.abort(), 12000)
    setSearching(true); setResults([]); setError('')
    try {
      const items = await geocode(mapboxToken, { q: query.trim(), country: 'vn', limit: '5' }, controller.signal, 'forward')
      if (searchRequest.current !== controller || controller.signal.aborted) return
      setResults(items)
      if (!items.length) setError('Không tìm thấy vị trí phù hợp. Hãy chọn trên bản đồ hoặc nhập tọa độ.')
    } catch (reason) {
      if (mounted.current && searchRequest.current === controller) setError(controller.signal.aborted ? 'Tìm kiếm quá lâu. Vui lòng thử lại.' : (reason as Error).message)
    } finally { clearTimeout(timeout); if (mounted.current && searchRequest.current === controller) setSearching(false) }
  }

  useEffect(() => {
    if (!container.current || !mapboxToken) return
    const initial = current.current.value
    let instance: mapboxgl.Map
    try {
      instance = new mapboxgl.Map({
        accessToken: mapboxToken,
        container: container.current,
        style: 'mapbox://styles/mapbox/streets-v12',
        center: validLocation(initial) ? [initial.lng, initial.lat] : [106.6955, 10.777],
        zoom: 16,
        maxZoom: 19,
        scrollZoom: false,
      })
    } catch {
      setMapError('Không thể khởi tạo bản đồ Mapbox. Bạn vẫn có thể nhập tọa độ bên dưới.')
      return
    }

    map.current = instance
    instance.on('style.load', () => { styleReady.current = true })
    instance.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right')
    instance.on('error', () => setMapError('Không tải được một phần bản đồ Mapbox. Hãy kiểm tra kết nối và cấu hình Mapbox.'))

    const pin = new mapboxgl.Marker({ color: '#df493e', draggable: !current.current.disabled })
      .setLngLat(instance.getCenter())
      .addTo(instance)
    pin.getElement().setAttribute('aria-label', 'Ghim vị trí điểm tham quan')
    marker.current = pin

    function choose(lngLat: mapboxgl.LngLat) {
      if (current.current.disabled) return
      current.current.onChange({ lat: Number(lngLat.lat.toFixed(6)), lng: Number(lngLat.wrap().lng.toFixed(6)) })
    }
    instance.on('click', event => choose(event.lngLat))
    pin.on('dragend', () => choose(pin.getLngLat()))

    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(container.current)
    return () => {
      styleReady.current = false
      observer.disconnect()
      pin.remove()
      instance.remove()
      map.current = null
      marker.current = null
    }
  }, [])

  useEffect(() => {
    const instance = map.current
    const pin = marker.current
    if (!instance || !pin) return
    if (validLocation(value)) {
      const coordinates: mapboxgl.LngLatLike = [value.lng, value.lat]
      pin.setLngLat(coordinates)
      if (!instance.getBounds()?.contains(coordinates)) instance.jumpTo({ center: coordinates })
    }
    pin.getElement().style.visibility = validLocation(value) ? '' : 'hidden'
    pin.setDraggable(!disabled)
  }, [value.lat, value.lng, disabled])

  useEffect(() => {
    const instance = map.current
    if (!instance || !zone) return
    const [west, south, east, north] = zone.map_region.bbox
    const ring = zone.boundary?.length
      ? [...zone.boundary]
      : [[west, south], [east, south], [east, north], [west, north]]
    const first = ring[0]
    const last = ring[ring.length - 1]
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first)

    function drawZone() {
      if (!instance || instance.getSource(zoneSource)) return
      instance.addSource(zoneSource, {
        type: 'geojson',
        data: { type: 'Polygon', coordinates: [ring] },
      })
      instance.addLayer({ id: 'zone-fill', type: 'fill', source: zoneSource, paint: { 'fill-color': '#087fa7', 'fill-opacity': 0.08 } })
      instance.addLayer({ id: 'zone-outline', type: 'line', source: zoneSource, paint: { 'line-color': '#087fa7', 'line-width': 2 } })
    }

    if (styleReady.current) drawZone()
    else instance.on('style.load', drawZone)

    return () => {
      if (map.current !== instance) return
      instance.off('style.load', drawZone)
      if (instance.getLayer('zone-outline')) instance.removeLayer('zone-outline')
      if (instance.getLayer('zone-fill')) instance.removeLayer('zone-fill')
      if (instance.getSource(zoneSource)) instance.removeSource(zoneSource)
    }
  }, [zone])

  const zoneId = zone?.zone_id
  const [west, south, east, north] = zone?.map_region.bbox ?? []
  useEffect(() => {
    if (west === undefined || south === undefined || east === undefined || north === undefined) return
    map.current?.fitBounds([west, south, east, north], { padding: 20, maxZoom: 16, duration: 0 })
  }, [zoneId, west, south, east, north])

  function showZone() {
    if (!zone || !map.current) return
    const [west, south, east, north] = zone.map_region.bbox
    map.current.fitBounds([west, south, east, north], { padding: 20, maxZoom: 16, duration: 0 })
  }

  function locate() {
    setError('')
    if (!navigator.geolocation) { setError('Trình duyệt không hỗ trợ định vị. Hãy chọn vị trí trên bản đồ.'); return }
    const startingLocation = current.current.value
    setLocating(true)
    navigator.geolocation.getCurrentPosition(position => {
      if (!mounted.current) return
      setLocating(false)
      if (current.current.disabled) return
      if (!Object.is(startingLocation.lat, current.current.value.lat) || !Object.is(startingLocation.lng, current.current.value.lng)) return
      current.current.onChange({ lat: Number(position.coords.latitude.toFixed(6)), lng: Number(position.coords.longitude.toFixed(6)) })
      map.current?.jumpTo({ center: [position.coords.longitude, position.coords.latitude], zoom: 17 })
    }, () => {
      if (!mounted.current) return
      setLocating(false)
      setError('Không lấy được vị trí. Hãy cho phép định vị hoặc chọn trực tiếp trên bản đồ.')
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 })
  }

  return <section className="poi-location-picker" aria-label="Chọn vị trí địa điểm">
    <h3>Vị trí trên bản đồ</h3>
    <p>{zone ? 'Bấm trên bản đồ hoặc kéo ghim để đặt vị trí trong khu vực đã chọn.' : 'Chọn khu vực trước khi đặt vị trí trên bản đồ.'}</p>
    <div className="filter-row"><input type="search" className="select-control" aria-label="Tìm địa chỉ trên bản đồ" placeholder="Tìm địa chỉ hoặc địa danh…" disabled={disabled} value={query} onChange={event => { searchRequest.current?.abort(); searchRequest.current = null; setSearching(false); setQuery(event.target.value); setResults([]); setError('') }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void search() } }} /><button type="button" className="secondary-button" disabled={disabled || !query.trim() || searching} onClick={() => void search()}>{searching ? 'Đang tìm…' : 'Tìm vị trí'}</button></div>
    {results.length > 0 && <ul className="poi-search-results" aria-label="Kết quả tìm vị trí">{results.map((result, index) => <li key={result.id ?? index}><button type="button" className="text-button" disabled={disabled} onClick={() => {
      const [lng, lat] = result.geometry.coordinates
      if (!validLocation({ lng, lat })) return
      onChange({ lng, lat }); map.current?.jumpTo({ center: [lng, lat], zoom: 17 }); setResults([])
      setQuery(result.properties.full_address || result.properties.name || '')
    }}>{result.properties.full_address || result.properties.name}</button></li>)}</ul>}
    <div className="admin-actions">
      {zone && <button type="button" className="secondary-button" onClick={showZone}>Xem toàn khu vực</button>}
      <button type="button" className="secondary-button" disabled={disabled || locating} onClick={locate}>{locating ? 'Đang lấy vị trí…' : 'Dùng vị trí hiện tại của tôi'}</button>
      <small>Chỉ dùng định vị khi bạn đang đứng tại địa điểm cần thêm.</small>
    </div>
    <div ref={container} className="poi-location-map" role="region" aria-label="Bản đồ chọn vị trí. Có thể nhập tọa độ trong phần nâng cao bên dưới." />
    {!mapboxToken && <p className="admin-error" role="alert">Chưa cấu hình khóa Mapbox. Bạn vẫn có thể nhập tọa độ bên dưới.</p>}
    {mapError && <p className="admin-error" role="alert">{mapError}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    <p aria-live="polite">{validLocation(value) ? `Vị trí đang chọn: ${value.lat.toFixed(6)}, ${value.lng.toFixed(6)}. Chỉ được lưu khi bạn gửi biểu mẫu.` : 'Vui lòng chọn vị trí hợp lệ.'}</p>
    {zone && validLocation(value) && !locationInZone(value, zone) && <p className="admin-error" role="alert">Vị trí đang nằm ngoài khu vực “{zone.name}”. Bấm “Xem toàn khu vực” và chọn điểm trong đường viền xanh, hoặc đổi khu vực.</p>}
    <DetailDialog title="Tọa độ thủ công" actionLabel="Nhập tọa độ" closeLabel={false} className="poi-location-advanced" onOpen={() => setManual({ lat: Number.isFinite(value.lat) ? String(value.lat) : '', lng: Number.isFinite(value.lng) ? String(value.lng) : '' })}>{close => <>
      <div className="form-grid">
        <Field label="Vĩ độ (-90 đến 90)"><input inputMode="decimal" disabled={disabled} value={manual.lat} onChange={event => setManual({ ...manual, lat: event.target.value })} /></Field>
        <Field label="Kinh độ (-180 đến 180)"><input inputMode="decimal" disabled={disabled} value={manual.lng} onChange={event => setManual({ ...manual, lng: event.target.value })} /></Field>
      </div>
      <div className="admin-actions"><button type="button" className="secondary-button" onClick={close}>Hủy</button><button type="button" className="primary-button" disabled={disabled || !manual.lat.trim() || !manual.lng.trim() || !validLocation({ lat: Number(manual.lat), lng: Number(manual.lng) })} onClick={() => { onChange({ lat: Number(manual.lat), lng: Number(manual.lng) }); close() }}>Áp dụng tọa độ</button></div>
    </>}</DetailDialog>
    <small>Bản đồ nền cần Internet. Đường viền xanh thể hiện khu vực đã chọn.</small>
  </section>
}
