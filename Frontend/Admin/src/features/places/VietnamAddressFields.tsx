import { useEffect, useState } from 'react'
import { AdminSelect } from '../../shared/AdminSelect'
import { Field, Notice } from '../../shared/ui'
import type { AdministrativeAddress } from '../../admin/types'
import { loadProvinces, loadWards, type AdministrativeUnit } from './administrativeAddress'
import './vietnam-address.css'

export function VietnamAddressFields({ value, onChange, status, loading }: {
  value: AdministrativeAddress; onChange: (value: AdministrativeAddress) => void; status?: string; loading?: boolean
}) {
  const [provinces, setProvinces] = useState<AdministrativeUnit[]>([])
  const [wardList, setWardList] = useState<{ province: string; items: AdministrativeUnit[] } | null>(null)
  const [error, setError] = useState('')
  const [wardError, setWardError] = useState('')
  const [retry, setRetry] = useState(0)
  const wards = wardList?.province === value.province_code ? wardList.items : []
  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    let live = true
    setError('')
    void loadProvinces(controller.signal).then(items => { if (live) setProvinces(items) })
      .catch(() => { if (live) setError('Không tải được danh mục tỉnh/thành.') }).finally(() => clearTimeout(timeout))
    return () => { live = false; controller.abort(); clearTimeout(timeout) }
  }, [retry])
  useEffect(() => {
    setWardError('')
    if (!value.province_code) { setWardList(null); return }
    const province = value.province_code
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    let live = true
    void loadWards(province, controller.signal).then(items => { if (live) setWardList({ province, items }) })
      .catch(() => { if (live) setWardError('Không tải được danh mục xã/phường.') }).finally(() => clearTimeout(timeout))
    return () => { live = false; controller.abort(); clearTimeout(timeout) }
  }, [value.province_code, retry])
  return <div className="vietnam-address-fields">
    <Field label="Tỉnh / thành phố"><AdminSelect value={value.province_code ?? ''} onValueChange={code => {
      const province = provinces.find(item => String(item.code) === code)
      onChange({ ...value, province_code: province ? String(province.code) : null, province_name: province?.name ?? null, ward_code: null, ward_name: null })
    }}><option value="">Chọn tỉnh / thành phố</option>
      {value.province_code && !provinces.some(item => String(item.code) === value.province_code) && <option value={value.province_code}>{value.province_name} (đã lưu)</option>}
      {provinces.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
    </AdminSelect></Field>
    <Field label="Xã / phường / đặc khu"><AdminSelect value={value.ward_code ?? ''} disabled={!value.province_code || !wards.length} onValueChange={code => {
      const ward = wards.find(item => String(item.code) === code)
      onChange({ ...value, ward_code: ward ? String(ward.code) : null, ward_name: ward?.name ?? null })
    }}><option value="">Chọn xã / phường / đặc khu</option>
      {value.ward_code && !wards.some(item => String(item.code) === value.ward_code) && <option value={value.ward_code}>{value.ward_name} (đã lưu)</option>}
      {wards.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
    </AdminSelect></Field>
    <Field label="Địa chỉ chi tiết"><input maxLength={500} placeholder="Số nhà, tên đường" value={value.detail} onChange={event => onChange({ ...value, detail: event.target.value })} /></Field>
    {status && <p className="address-lookup-status" role="status" aria-busy={loading}>{status}</p>}
    {(error || wardError) && <div className="address-lookup-status"><Notice>{error || wardError} Bạn vẫn có thể nhập địa chỉ đầy đủ bằng tay.</Notice><button type="button" className="text-button" onClick={() => setRetry(value => value + 1)}>Tải lại danh mục</button></div>}
    <small className="address-lookup-status">Danh mục hành chính: <a href="https://provinces.open-api.vn/" target="_blank" rel="noreferrer">Provinces API v2</a>. Địa chỉ: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors (ODbL)</a> qua Nominatim / Photon. Kiểm tra xã/phường hiện hành trước khi lưu.</small>
  </div>
}
