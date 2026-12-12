import { useEffect, useMemo, useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import type { Poi } from '../../admin/types'
import { validLocation } from '../places/location'

const token = (import.meta as ImportMeta & { env: Record<string, string> }).env.VITE_MAPBOX_ACCESS_TOKEN?.trim()

export function TourMap({ ids, pois }: { ids: string[]; pois: Poi[] }) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<mapboxgl.Map | null>(null)
  const [failed, setFailed] = useState(false)
  const stops = useMemo(() => ids.flatMap((id, index) => {
    const poi = pois.find(item => item.poi_id === id)
    return poi && validLocation(poi.location) ? [{ index, poi }] : []
  }), [ids, pois])
  const visible = Boolean(token && stops.length)

  useEffect(() => {
    if (!visible || !container.current) return
    let instance: mapboxgl.Map
    try {
      instance = new mapboxgl.Map({
        accessToken: token, container: container.current,
        style: 'mapbox://styles/mapbox/streets-v12', scrollZoom: false,
      })
    } catch {
      setFailed(true)
      return
    }
    map.current = instance
    instance.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right')
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(container.current)
    return () => {
      observer.disconnect()
      instance.remove()
      map.current = null
    }
  }, [visible])

  useEffect(() => {
    const instance = map.current
    if (!instance || !stops.length) return
    const bounds = new mapboxgl.LngLatBounds()
    const markers = stops.map(({ poi, index }) => {
      const position: [number, number] = [poi.location.lng, poi.location.lat]
      bounds.extend(position)
      const element = document.createElement('span')
      element.className = 'tour-map-marker'
      element.textContent = String(index + 1)
      element.title = poi.content.vi?.name || poi.content.en?.name || ''
      return new mapboxgl.Marker({ element }).setLngLat(position).addTo(instance)
    })
    instance.fitBounds(bounds, { padding: 38, maxZoom: 16, duration: 0 })
    return () => { markers.forEach(marker => marker.remove()) }
  }, [stops])

  return <section className="tour-map-preview" aria-label="Bản đồ các điểm dừng">
    <h3><MapPin size={17} /> Bản đồ điểm dừng</h3>
    {visible && !failed
      ? <div className="tour-map" ref={container} />
      : <p>{!stops.length ? 'Chọn địa điểm để xem vị trí và thứ tự trên bản đồ.' : 'Bản đồ chưa khả dụng.'}</p>}
  </section>
}
