import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, CheckCircle2, Focus, Info, MapPin, MousePointer2, Pencil, Pentagon, Trash2, Undo2, X } from 'lucide-react'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { Notice } from '../../shared/ui'
import type { Poi } from '../../admin/types'
import { poiName } from '../../admin/store'
import { displayAddress, emptyAddress, geocode, type GeocodeFeature } from './administrativeAddress'
import { VietnamAddressFields } from './VietnamAddressFields'
import { useCoordinateAddress } from './useCoordinateAddress'
import { locationInZone, validLocation } from './location'
import { boundaryAreaKm2, boundaryBounds, boundaryError, boundsRing, validBounds, type Vertex } from './zoneGeometry'

type Props = { bbox: number[]; boundary: Vertex[]; pois: Poi[]; disabled: boolean; onChange: (boundary: Vertex[]) => void; onEditingChange: (editing: boolean) => void }
type SearchResult = GeocodeFeature & { bbox?: number[] }
const environment = (import.meta as ImportMeta & { env: Record<string, string> }).env
const mapboxToken = environment.VITE_MAPBOX_ACCESS_TOKEN?.trim()

export function ZoneBoundaryMap({ bbox, boundary, pois, disabled, onChange, onEditingChange }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<mapboxgl.Map | null>(null)
  const initialBbox = useRef(bbox)
  const [mode, setMode] = useState<'view' | 'draw' | 'edit'>('view')
  const [vertices, setVertices] = useState<Vertex[]>([])
  const [history, setHistory] = useState<Vertex[][]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [address, setAddress] = useState(emptyAddress)
  const [selectedPoint, setSelectedPoint] = useState<Poi['location'] | null>(null)
  const addressLookup = useCoordinateAddress(setAddress)
  const query = displayAddress(address)
  const [results, setResults] = useState<SearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const searchRequest = useRef<AbortController | null>(null)
  function selectPoint(location: Poi['location']) {
    searchRequest.current?.abort()
    setSearching(false)
    setResults([])
    setSearchError('')
    setSelectedPoint(location)
    addressLookup.locate(location)
  }
  const selectPointRef = useRef(selectPoint)
  selectPointRef.current = selectPoint
  const current = useRef({ mode, disabled, vertices })
  current.current = { mode, disabled, vertices }
  const editing = mode !== 'view'
  const ring = useMemo(() => editing ? vertices.length ? [...vertices, vertices[0]] : [] : boundary.length ? boundary : boundsRing(bbox), [editing, vertices, boundary, bbox])
  const issue = boundaryError(ring)
  const area = !issue ? boundaryAreaKm2(ring) : 0
  const activePois = pois.filter(poi => poi.status === 'active' && validLocation(poi.location))
  const inside = !issue ? activePois.filter(poi => locationInZone(poi.location, { zone_id: '', name: '', is_active: true, boundary: ring, map_region: { bbox: boundaryBounds(ring), min_zoom: 0, max_zoom: 22 } })).length : 0

  function updateVertices(next: Vertex[]) {
    setHistory(previous => [...previous.slice(-99), current.current.vertices])
    setVertices(next)
  }
  function start(nextMode: 'draw' | 'edit') {
    setHistory([])
    setVertices(nextMode === 'draw' ? [] : ring.slice(0, -1))
    setMode(nextMode)
    onEditingChange(true)
  }
  function finish(apply: boolean) {
    if (apply) { if (issue) return; onChange(ring) }
    setMode('view')
    setHistory([])
    onEditingChange(false)
  }

  useEffect(() => {
    const element = container.current
    if (!element) return
    if (!mapboxToken) { setError('Chưa cấu hình khóa Mapbox.'); return }
    let instance: mapboxgl.Map
    try {
      instance = new mapboxgl.Map({
        accessToken: mapboxToken, container: element, style: 'mapbox://styles/mapbox/streets-v12',
        bounds: (validBounds(initialBbox.current) ? initialBbox.current : [106.68, 10.76, 106.72, 10.80]) as [number, number, number, number], fitBoundsOptions: { padding: 60 },
        scrollZoom: false,
      })
    } catch { setError('Không thể khởi tạo bản đồ.'); return }
    map.current = instance
    const enableScrollZoom = () => instance.scrollZoom.enable()
    const disableScrollZoom = () => instance.scrollZoom.disable()
    element.addEventListener('mouseenter', enableScrollZoom)
    element.addEventListener('mouseleave', disableScrollZoom)
    instance.on('error', () => setError('Không tải được một phần bản đồ.'))
    instance.addControl(new mapboxgl.NavigationControl({ showCompass: false }))
    instance.on('load', () => {
      instance.addSource('zone-drawing', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      instance.addLayer({ id: 'zone-drawing-area', type: 'fill', source: 'zone-drawing', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#008467', 'fill-opacity': 0.14 } })
      instance.addLayer({ id: 'zone-drawing-line', type: 'line', source: 'zone-drawing', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#008467', 'line-width': 3 } })
      instance.addLayer({ id: 'zone-drawing-vertices', type: 'circle', source: 'zone-drawing', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-width': 2, 'circle-stroke-color': '#008467' } })
      instance.addSource('zone-pois', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      instance.addLayer({ id: 'zone-pois-dots', type: 'circle', source: 'zone-pois', paint: { 'circle-radius': 5, 'circle-color': '#008467', 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' } })
      instance.addLayer({ id: 'zone-pois-labels', type: 'symbol', source: 'zone-pois', layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-anchor': 'left', 'text-offset': [0.9, 0] }, paint: { 'text-color': '#245648', 'text-halo-color': '#fff', 'text-halo-width': 2 } })
      setReady(true)
    })
    instance.on('click', event => {
      if (current.current.disabled) return
      if (current.current.mode === 'view') {
        const point = event.lngLat.wrap()
        selectPointRef.current({ lng: Number(point.lng.toFixed(6)), lat: Number(point.lat.toFixed(6)) })
        return
      }
      if (current.current.mode !== 'draw' || current.current.disabled || current.current.vertices.length >= 499) return
      const point = event.lngLat.wrap()
      updateVertices([...current.current.vertices, [Number(point.lng.toFixed(6)), Number(point.lat.toFixed(6))]])
    })
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(element)
    return () => {
      observer.disconnect()
      element.removeEventListener('mouseenter', enableScrollZoom)
      element.removeEventListener('mouseleave', disableScrollZoom)
      instance.remove()
      map.current = null
      setReady(false)
    }
  }, [])

  useEffect(() => {
    if (!ready || !map.current || !selectedPoint || editing) return
    const marker = new mapboxgl.Marker({ draggable: !disabled, color: '#c2410c' })
      .setLngLat([selectedPoint.lng, selectedPoint.lat]).addTo(map.current)
    marker.on('dragend', () => {
      const point = marker.getLngLat().wrap()
      selectPointRef.current({ lng: Number(point.lng.toFixed(6)), lat: Number(point.lat.toFixed(6)) })
    })
    return () => { marker.remove() }
  }, [ready, selectedPoint, editing, disabled])

  useEffect(() => {
    const instance = map.current
    if (!ready || !instance) return
    const points = editing ? vertices : ring.slice(0, -1)
    const source = instance.getSource<mapboxgl.GeoJSONSource>('zone-drawing')
    source?.setData({
      type: 'FeatureCollection',
      features: [
        ...(mode !== 'edit' ? points.map(coordinates => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates } })) : []),
        ...(ring.length >= 4 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring] } }]
          : points.length >= 2 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: points } }] : []),
      ],
    })
    instance.setPaintProperty('zone-drawing-line', 'line-color', ring.length >= 4 && issue ? '#b42318' : '#008467')
    instance.getCanvas().style.cursor = mode === 'draw' && !disabled ? 'crosshair' : ''
    if (mode === 'draw') instance.doubleClickZoom.disable()
    else instance.doubleClickZoom.enable()
  }, [ready, mode, editing, vertices, ring, issue, disabled])

  useEffect(() => {
    if (!ready || !map.current) return
    map.current.getSource<mapboxgl.GeoJSONSource>('zone-pois')?.setData({ type: 'FeatureCollection', features: activePois.map(poi => ({ type: 'Feature', properties: { name: poiName(poi) }, geometry: { type: 'Point', coordinates: [poi.location.lng, poi.location.lat] } })) })
  }, [ready, pois])

  useEffect(() => {
    if (!ready || !map.current || mode !== 'edit') return
    const markers = vertices.map((point, index) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = 'zone-map-vertex'
      element.disabled = disabled
      element.setAttribute('aria-label', `Đỉnh ${index + 1}. Kéo hoặc dùng phím mũi tên để di chuyển.`)
      const marker = new mapboxgl.Marker({ element, draggable: !disabled }).setLngLat(point).addTo(map.current!)
      const move = (longitude: number, latitude: number) => {
        if (current.current.disabled) return
        const next = [...current.current.vertices]
        next[index] = [Number(longitude.toFixed(6)), Number(latitude.toFixed(6))]
        updateVertices(next)
      }
      marker.on('dragend', () => { const position = marker.getLngLat().wrap(); move(position.lng, position.lat) })
      element.addEventListener('keydown', event => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault()
        const step = event.shiftKey ? 0.0001 : 0.00001
        move(point[0] + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0), point[1] + (event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0))
        requestAnimationFrame(() => container.current?.querySelectorAll<HTMLButtonElement>('.zone-map-vertex')[index]?.focus())
      })
      return marker
    })
    return () => markers.forEach(marker => marker.remove())
  }, [ready, mode, vertices, disabled])

  useEffect(() => () => searchRequest.current?.abort(), [])
  async function search() {
    if (!query.trim() || !mapboxToken || !ready) return
    searchRequest.current?.abort()
    const controller = new AbortController()
    searchRequest.current = controller
    addressLookup.cancel()
    const timeout = window.setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), 45000)
    setSearching(true); setSearchError(''); setResults([])
    try {
      const features = await geocode({ q: query.trim() }, controller.signal, 'forward')
      if (controller.signal.aborted) return
      setResults(features)
      if (!features.length) setSearchError('Không tìm thấy địa điểm phù hợp. Hãy thử tên hoặc địa chỉ khác.')
    } catch (reason) {
      if (!controller.signal.aborted) setSearchError((reason as Error).message)
      else if (controller.signal.reason?.name === 'TimeoutError') setSearchError('Tìm kiếm quá lâu. Hãy thử lại.')
    } finally {
      window.clearTimeout(timeout)
      if (searchRequest.current === controller) setSearching(false)
    }
  }
  function showRegion() {
    const bounds = ring.length >= 4 ? boundaryBounds(ring) : bbox
    if (validBounds(bounds)) map.current?.fitBounds(bounds as [number, number, number, number], { padding: 70, maxZoom: 17 })
  }

  return <section className="zone-boundary-section" aria-label="Ranh giới khu vực">
    <h3 className="zone-section-title"><span>2</span>Ranh giới khu vực</h3>
    <p className="zone-section-description">Chọn tỉnh/phường để tìm vị trí, hoặc bấm bản đồ để ghim và xem địa chỉ. Ghim tra cứu không thay đổi ranh giới khu vực.</p>
    <fieldset disabled={disabled}>
      <VietnamAddressFields value={address} status={addressLookup.status} loading={addressLookup.loading} onChange={value => {
        addressLookup.cancel(); searchRequest.current?.abort(); setSearching(false); setResults([]); setSearchError(''); setSelectedPoint(null); setAddress(value)
      }} />
    </fieldset>
    <div className="zone-map-search-row">
      <button type="button" className="secondary-button" disabled={disabled || !query.trim() || searching || addressLookup.loading || !ready} onClick={() => void search()}>{searching ? 'Đang tìm…' : 'Tìm địa chỉ trên bản đồ'}</button>
      {selectedPoint && <button type="button" className="secondary-button" disabled={disabled || addressLookup.loading} onClick={() => addressLookup.locate(selectedPoint)}>Lấy lại địa chỉ theo ghim</button>}
      <button type="button" className="secondary-button" disabled={!ready} onClick={showRegion}><Focus size={16} aria-hidden="true" />Xem toàn vùng</button>
    </div>
    {results.length > 0 && <ul className="zone-map-search-results" aria-label="Kết quả tìm địa danh">{results.map(result => <li key={result.id}><button type="button" disabled={disabled} onClick={() => { if (result.bbox?.length === 4) map.current?.fitBounds(result.bbox as [number, number, number, number], { padding: 60, maxZoom: 16 }); else map.current?.flyTo({ center: result.geometry.coordinates, zoom: 15 }); selectPoint({ lng: result.geometry.coordinates[0], lat: result.geometry.coordinates[1] }) }}><MapPin size={17} aria-hidden="true" /><span>{result.properties.full_address || result.properties.name}</span></button></li>)}</ul>}
    {selectedPoint && <p className="address-lookup-status">Ghim tra cứu: {selectedPoint.lat.toFixed(6)}, {selectedPoint.lng.toFixed(6)}{query && ` · ${query}`}</p>}
    {searchError && <Notice>{searchError}</Notice>}
    <small>Tra cứu địa chỉ: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors (ODbL)</a> qua Nominatim / Photon.</small>
    {error && <Notice>{error} Bạn vẫn có thể nhập tọa độ trong Thiết lập nâng cao.</Notice>}
    <div className="zone-map-shell">
      <div className="zone-boundary-map" ref={container} role="region" aria-label="Bản đồ ranh giới khu vực. Có thể nhập tọa độ trong Thiết lập nâng cao." />
      <div className="zone-map-tools" aria-label="Công cụ ranh giới">
        {!editing ? <>
          <button type="button" disabled={!ready || disabled} onClick={() => start('draw')}><Pentagon size={16} aria-hidden="true" />Vẽ vùng</button>
          <button type="button" disabled={!ready || disabled || Boolean(issue)} onClick={() => start('edit')}><Pencil size={16} aria-hidden="true" />Sửa ranh giới</button>
          <button type="button" disabled={disabled || !boundary.length} title="Bỏ polygon, dùng khung tọa độ" aria-label="Bỏ polygon, dùng khung tọa độ" onClick={() => onChange([])}><Trash2 size={16} /></button>
        </> : <>
          <button type="button" disabled={disabled || !history.length} onClick={() => { setVertices(history[history.length - 1]); setHistory(previous => previous.slice(0, -1)) }}><Undo2 size={16} aria-hidden="true" />Hoàn tác</button>
          <button type="button" className="zone-map-apply" disabled={disabled || Boolean(issue)} onClick={() => finish(true)}><Check size={16} aria-hidden="true" />Hoàn tất</button>
          <button type="button" disabled={disabled} onClick={() => finish(false)}><X size={16} aria-hidden="true" />Hủy</button>
        </>}
      </div>
      <div className="zone-map-hint" role="status"><MousePointer2 size={15} aria-hidden="true" />{mode === 'draw' ? `${vertices.length}/499 đỉnh · Bấm bản đồ để thêm điểm, rồi chọn Hoàn tất.` : mode === 'edit' ? 'Kéo các điểm trắng hoặc dùng phím mũi tên, rồi chọn Hoàn tất.' : boundary.length ? 'Chọn Sửa ranh giới để điều chỉnh các đỉnh.' : 'Đang dùng khung tọa độ. Chọn Vẽ vùng để tạo ranh giới riêng.'}</div>
    </div>
    {editing && vertices.length >= 3 && issue && <p className="admin-error" role="alert">{issue}</p>}
    <div className="zone-map-stats" aria-live="polite">
      <div><Pentagon size={20} aria-hidden="true" /><span><strong>{issue ? '—' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(area)} km²</strong><small>Diện tích ước tính</small></span></div>
      <div><MapPin size={20} aria-hidden="true" /><span><strong>{issue ? '—' : inside} POI</strong><small>Nằm trong ranh giới</small></span></div>
      <div><Pencil size={20} aria-hidden="true" /><span><strong>{editing ? vertices.length : Math.max(0, ring.length - 1)} điểm</strong><small>Đỉnh ranh giới</small></span></div>
      <span className={`zone-map-valid${issue ? ' is-pending' : ''}`}>{issue ? <Info size={16} /> : <CheckCircle2 size={16} />}{issue ? 'Chưa hoàn tất' : 'Ranh giới hợp lệ'}</span>
    </div>
  </section>
}
