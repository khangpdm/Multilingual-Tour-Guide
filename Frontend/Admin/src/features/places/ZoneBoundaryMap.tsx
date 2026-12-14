import { useEffect, useRef, useState } from 'react'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { Field, Notice } from '../../shared/ui'
import { boundaryError, rectangle, type Vertex } from './zoneGeometry'

const token = (import.meta as ImportMeta & { env: Record<string, string> }).env.VITE_MAPBOX_ACCESS_TOKEN?.trim()
type Mode = 'browse' | 'rectangle' | 'polygon' | 'adjust'
type Match = { id: string; label: string; center: Vertex }
type Props = { bbox: number[]; boundary: Vertex[]; disabled: boolean; onChange: (ring: Vertex[]) => void; onDrawing: (active: boolean) => void }

export function ZoneBoundaryMap({ bbox, boundary, disabled, onChange, onDrawing }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<mapboxgl.Map | null>(null)
  const initialBbox = useRef(bbox as [number, number, number, number])
  const [mode, setMode] = useState<Mode>('browse')
  const [points, setPoints] = useState<Vertex[]>([])
  const [ready, setReady] = useState(false)
  const [mapError, setMapError] = useState('')
  const [drawError, setDrawError] = useState('')
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Match[]>([])
  const [searchStatus, setSearchStatus] = useState('')
  const request = useRef<AbortController | null>(null)
  const startCorner = useRef<Vertex | null>(null)
  const editVertices = useRef<Vertex[]>([])

  function chooseMode(value: Mode) {
    startCorner.current = null
    editVertices.current = value === 'adjust' ? boundary.slice(0, -1) : []
    setPoints(editVertices.current)
    setDrawError('')
    setMode(value)
    onDrawing(value !== 'browse')
  }
  function accept(ring: Vertex[]) {
    const error = boundaryError(ring)
    if (error) { setDrawError(error); return }
    onChange(ring)
    chooseMode('browse')
  }
  const current = useRef({ mode, disabled, accept })
  current.current = { mode, disabled, accept }

  useEffect(() => {
    if (!container.current || !token) { setMapError('Chưa cấu hình bản đồ.'); return }
    let instance: mapboxgl.Map
    try {
      instance = new mapboxgl.Map({ container: container.current, accessToken: token, style: 'mapbox://styles/mapbox/streets-v12', bounds: initialBbox.current, fitBoundsOptions: { padding: 32 }, scrollZoom: false })
    } catch { setMapError('Không thể mở bản đồ trên thiết bị này.'); return }
    map.current = instance
    instance.addControl(new mapboxgl.NavigationControl({ showCompass: false }))
    instance.on('error', () => setMapError('Một phần bản đồ chưa tải được.'))
    instance.on('load', () => {
      instance.addSource('boundary', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      instance.addLayer({ id: 'area', type: 'fill', source: 'boundary', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#047857', 'fill-opacity': 0.18 } })
      instance.addLayer({ id: 'outline', type: 'line', source: 'boundary', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#047857', 'line-width': 3 } })
      instance.addLayer({ id: 'corners', type: 'circle', source: 'boundary', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#047857', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1, 'circle-radius': 4 } })
      setReady(true)
    })
    instance.on('click', event => {
      if (current.current.mode !== 'polygon' || current.current.disabled) return
      const point = event.lngLat.wrap()
      setPoints(previous => previous.length < 499 ? [...previous, [point.lng, point.lat]] : previous)
      setDrawError('')
    })
    const canvas = instance.getCanvas()
    function coord(event: PointerEvent): Vertex {
      const rect = canvas.getBoundingClientRect()
      const point = instance.unproject([event.clientX - rect.left, event.clientY - rect.top]).wrap()
      return [point.lng, point.lat]
    }
    let pressed: { x: number; y: number; first: boolean } | null = null
    function down(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary || current.current.mode !== 'rectangle' || current.current.disabled) return
      pressed = { x: event.clientX, y: event.clientY, first: !startCorner.current }
      startCorner.current ??= coord(event)
      setDrawError('')
      setPoints([startCorner.current])
      canvas.setPointerCapture(event.pointerId)
    }
    function move(event: PointerEvent) {
      if (current.current.mode === 'rectangle' && startCorner.current) setPoints(rectangle(startCorner.current, coord(event)))
    }
    function up(event: PointerEvent) {
      if (!pressed || !event.isPrimary || current.current.mode !== 'rectangle' || !startCorner.current) return
      const finish = !pressed.first || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 5
      pressed = null
      if (finish) {
        const ring = rectangle(startCorner.current, coord(event))
        startCorner.current = null
        setPoints(ring)
        current.current.accept(ring)
      }
    }
    function cancel() { pressed = null; startCorner.current = null; setPoints([]) }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(container.current)
    return () => {
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      observer.disconnect()
      request.current?.abort()
      instance.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    const instance = map.current
    if (!instance || mode !== 'adjust') return
    const markers = editVertices.current.map((position, index) => {
      const handle = document.createElement('div')
      handle.className = 'zone-vertex-handle'
      handle.title = 'Kéo đỉnh ' + (index + 1)
      const marker = new mapboxgl.Marker({ element: handle, draggable: true }).setLngLat(position).addTo(instance)
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat().wrap()
        setPoints(previous => previous.map((p, i) => i === index ? [lng, lat] : p))
        setDrawError('')
      })
      return marker
    })
    return () => markers.forEach(marker => marker.remove())
  }, [mode])

  useEffect(() => {
    const instance = map.current
    if (!instance || !ready) return
    if (mode === 'rectangle') instance.dragPan.disable()
    else instance.dragPan.enable()
    instance.getCanvas().style.cursor = mode === 'browse' ? '' : 'crosshair'
    instance.getCanvas().style.touchAction = mode === 'rectangle' ? 'none' : ''
    const vertices = mode === 'browse' ? boundary : points
    const ring = (mode === 'polygon' || mode === 'adjust') && vertices.length >= 3 ? [...vertices, vertices[0]] : vertices
    instance.getSource<mapboxgl.GeoJSONSource>('boundary')?.setData({
      type: 'FeatureCollection',
      features: [
        ...vertices.map(coordinates => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates } })),
        ...(ring.length >= 4 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring] } }] :
          ring.length >= 2 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: ring } }] : []),
      ],
    })
  }, [ready, boundary, mode, points])

  async function search() {
    if (!query.trim() || !token) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setMatches([]); setSearchStatus('Đang tìm…')
    try {
      const params = new URLSearchParams({ q: query.trim(), access_token: token, language: 'vi', limit: '5' })
      const response = await fetch('https://api.mapbox.com/search/geocode/v6/forward?' + params, { signal: controller.signal })
      if (!response.ok) throw new Error()
      const result = await response.json() as { features: { id: string; properties: { full_address?: string; name: string }; geometry: { coordinates: Vertex } }[] }
      if (controller.signal.aborted) return
      setMatches(result.features.map(f => ({ id: f.id, label: f.properties.full_address || f.properties.name, center: f.geometry.coordinates })))
      setSearchStatus(result.features.length ? '' : 'Không tìm thấy. Thử tên đường hoặc địa chỉ gần đó.')
    } catch { if (!controller.signal.aborted) setSearchStatus('Chưa tìm được địa điểm. Bạn có thể di chuyển bản đồ để khoanh vùng.') }
  }
  return <section className="poi-location-picker zone-map-picker">
    <h3>Phạm vi trên bản đồ</h3>
    {!disabled && <div className="zone-search"><Field label="Tìm địa điểm"><input value={query} placeholder="Tên đường hoặc địa chỉ gần khu vực" onChange={e => { request.current?.abort(); setQuery(e.target.value); setMatches([]); setSearchStatus('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void search() } }} /></Field><button type="button" className="secondary-button" disabled={!ready || !query.trim()} onClick={() => void search()}>Tìm</button></div>}
    {searchStatus && <small role="status">{searchStatus}</small>}
    {matches.length > 0 && <ul className="zone-search-results">{matches.map(match => <li key={match.id}><button type="button" className="text-button" onClick={() => { map.current?.jumpTo({ center: match.center, zoom: 16 }); setQuery(match.label); setMatches([]) }}>{match.label}</button></li>)}</ul>}
    {!disabled && <div className="admin-actions">
      <button type="button" className="secondary-button" disabled={!ready} aria-pressed={mode === 'rectangle'} onClick={() => chooseMode('rectangle')}>Khoanh hình chữ nhật</button>
      <button type="button" className="secondary-button" disabled={!ready} aria-pressed={mode === 'polygon'} onClick={() => chooseMode('polygon')}>Vẽ đường bao</button>
      {boundary.length > 0 && mode === 'browse' && <button type="button" className="secondary-button" disabled={!ready} onClick={() => chooseMode('adjust')}>Chỉnh các đỉnh</button>}
      {mode !== 'browse' && <button type="button" className="text-button" onClick={() => chooseMode('browse')}>Hủy vẽ</button>}
    </div>}
    {mode === 'rectangle' && <small role="status">Kéo trên bản đồ hoặc chạm lần lượt hai góc đối diện.</small>}
    {mode === 'adjust' && <div className="admin-actions"><small>Kéo đỉnh cần chỉnh trên bản đồ.</small><button type="button" className="secondary-button" onClick={() => accept([...points, points[0]])}>Dùng đường bao</button></div>}
    {mode === 'polygon' && <div className="admin-actions"><small>Chọn các đỉnh theo thứ tự quanh khu vực.</small><button type="button" className="text-button" disabled={!points.length} onClick={() => { setPoints(points.slice(0,-1)); setDrawError('') }}>Bỏ đỉnh cuối</button><button type="button" className="secondary-button" disabled={points.length < 3} onClick={() => accept([...points, points[0]])}>Dùng đường bao</button></div>}
    {drawError && <p className="admin-error" role="alert">{drawError}</p>}
    {mapError && <Notice>{mapError} Bạn có thể nhập đường bao trong mục Tọa độ nâng cao.</Notice>}
    <div className="poi-location-map" ref={container} aria-label="Bản đồ khoanh khu vực" />
    {mode === 'browse' && <small role="status">{boundary.length ? 'Đã chọn phạm vi khu vực.' : 'Chưa chọn phạm vi khu vực.'}</small>}
  </section>
}
