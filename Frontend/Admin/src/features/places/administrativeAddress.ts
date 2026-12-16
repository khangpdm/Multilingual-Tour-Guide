import type { AdministrativeAddress } from '../../admin/types'

export type AdministrativeUnit = { code: number; name: string }
export type GeocodeFeature = { id?: string; geometry: { coordinates: [number, number] }; properties: {
  name?: string; full_address?: string; feature_type?: string; detail?: string; provider?: string;
  context?: Record<string, { name?: string }>
} }
const catalog = 'https://provinces.open-api.vn/api/v2'

export function emptyAddress(detail = ''): AdministrativeAddress {
  return { province_code: null, province_name: null, ward_code: null, ward_name: null, detail }
}
export function displayAddress(value: AdministrativeAddress): string {
  return [value.detail.trim(), value.ward_name, value.province_name].filter(Boolean).join(', ')
}
export function localizedAddress(value: string, reference?: AdministrativeAddress | null): AdministrativeAddress {
  if (!reference) return emptyAddress(value)
  const suffix = [reference.ward_name, reference.province_name].filter(Boolean).join(', ')
  if (suffix && (value === suffix || value.endsWith(', ' + suffix))) {
    return { ...reference, detail: value === suffix ? '' : value.slice(0, -suffix.length - 2) }
  }
  return emptyAddress(value)
}
export function normalizeUnit(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/đ/g, 'd')
    .replace(/\s+/g, ' ').trim().replace(/^(tinh|thanh pho|tp\.?|phuong|xa|dac khu)\s+/u, '')
}
function uniqueMatch(names: string[], units: AdministrativeUnit[]) {
  const normalized = new Set(names.map(normalizeUnit))
  const matches = units.filter(unit => normalized.has(normalizeUnit(unit.name)))
  return matches.length === 1 ? matches[0] : undefined
}
export function matchProvince(features: GeocodeFeature[], provinces: AdministrativeUnit[]) {
  return uniqueMatch(features.flatMap(({ properties: p }) => [p.context?.region?.name, p.feature_type === 'region' ? p.name : undefined].filter((v): v is string => !!v)), provinces)
}
export function matchWard(features: GeocodeFeature[], wards: AdministrativeUnit[]) {
  // The backend only accepts explicit ward-level names; match them within the province.
  const names = features.flatMap(({ properties: p }) => [p.context?.locality?.name, p.feature_type === 'locality' ? p.name : undefined]
    .filter((v): v is string => !!v && (p.provider === 'photon' || /^(phường|xã|đặc khu)\s+/iu.test(v.trim()))))
  return uniqueMatch(names, wards)
}
async function json<T>(url: string, signal: AbortSignal, credentials?: RequestCredentials): Promise<T> {
  let response: Response
  try { response = await fetch(url, { signal, credentials }) }
  catch (error) { if (signal.aborted) throw error; throw new Error('Không kết nối được dịch vụ địa chỉ. Vui lòng chọn hoặc nhập thủ công.') }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error?.message || (response.status === 429 ? 'Dịch vụ đang giới hạn lượt tra cứu. Vui lòng chọn địa chỉ thủ công.' : `Không tra cứu được địa chỉ (HTTP ${response.status}). Bạn có thể chọn thủ công.`))
  }
  return response.json() as Promise<T>
}
export async function loadProvinces(signal: AbortSignal) {
  const result = await json<AdministrativeUnit[]>(`${catalog}/p/`, signal)
  if (!Array.isArray(result)) throw new Error('Danh mục tỉnh/thành chưa khả dụng. Vui lòng thử lại.')
  return result
}
export async function loadWards(province: string, signal: AbortSignal) {
  const result = await json<{ wards: AdministrativeUnit[] }>(`${catalog}/p/${encodeURIComponent(province)}?depth=2`, signal)
  if (!Array.isArray(result.wards)) throw new Error('Chưa tải được danh sách xã/phường. Bạn có thể nhập địa chỉ chi tiết.')
  return result.wards
}
export async function geocode(params: Record<string, string>, signal: AbortSignal, direction: 'forward' | 'reverse') {
  const base = ((import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_API_BASE_URL || '').replace(/\/$/, '')
  const query = new URLSearchParams(direction === 'reverse' ? { lat: params.latitude, lng: params.longitude } : { q: params.q })
  const result = await json<{ features: GeocodeFeature[] }>(`${base}/admin/geocoding/${direction === 'reverse' ? 'reverse' : 'search'}?${query}`, signal, 'include')
  return result.features
}

// Invalidation also covers later stages such as ward-list loading.
export class LatestAddressRequest {
  private controller?: AbortController
  cancel() { this.controller?.abort(); this.controller = undefined }
  start() {
    this.cancel()
    const controller = new AbortController()
    this.controller = controller
    return { signal: controller.signal, current: () => this.controller === controller && !controller.signal.aborted }
  }
}

export async function lookupAdministrativeAddress(
  location: { lat: number; lng: number },
  request: ReturnType<LatestAddressRequest['start']>,
  apply: (value: AdministrativeAddress) => void,
) {
  const [features, provinces] = await Promise.all([
    geocode({ longitude: String(location.lng), latitude: String(location.lat) }, request.signal, 'reverse'),
    loadProvinces(request.signal),
  ])
  if (!request.current()) return ''
  const detail = features[0]?.properties.detail ?? ''
  const province = matchProvince(features, provinces)
  if (!province && detail) apply(emptyAddress(detail))
  if (!province) return 'Chưa khớp được tỉnh/thành hiện hành. Vui lòng chọn thủ công.'
  const address = { ...emptyAddress(detail), province_code: String(province.code), province_name: province.name }
  apply(address)
  const wards = await loadWards(String(province.code), request.signal)
  if (!request.current()) return ''
  const ward = matchWard(features, wards)
  apply({ ...address, ward_code: ward ? String(ward.code) : null, ward_name: ward?.name ?? null })
  return ward ? 'Đã điền địa chỉ theo vị trí. Hãy kiểm tra trước khi lưu.' : 'Đã xác định tỉnh/thành. Chưa khớp chắc chắn xã/phường hiện hành; vui lòng chọn thủ công.'
}
