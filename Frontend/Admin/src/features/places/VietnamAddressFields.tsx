import { useEffect, useMemo, useState } from 'react'
import { Field, Notice } from '../../shared/ui'

type Province = { code: number; name: string }
type Ward = { code: number; name: string }

const API = 'https://provinces.open-api.vn/api/v2'

export function VietnamAddressFields({ value, onChange }: { value: string | null; onChange: (value: string) => void }) {
  const [provinces, setProvinces] = useState<Province[]>([])
  const [wards, setWards] = useState<Ward[]>([])
  const [province, setProvince] = useState('')
  const [ward, setWard] = useState('')
  const [detail, setDetail] = useState(value || '')
  const [error, setError] = useState('')
  const selectedProvince = useMemo(() => provinces.find(item => String(item.code) === province), [provinces, province])
  const selectedWard = useMemo(() => wards.find(item => String(item.code) === ward), [wards, ward])

  useEffect(() => {
    let active = true
    fetch(`${API}/p/`).then(response => {
      if (!response.ok) throw new Error('Không tải được danh sách tỉnh, thành phố.')
      return response.json() as Promise<Province[]>
    }).then(items => { if (active) setProvinces(items) }).catch(reason => { if (active) setError((reason as Error).message) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!province) { setWards([]); setWard(''); return }
    let active = true
    setError('')
    fetch(`${API}/p/${encodeURIComponent(province)}?depth=2`).then(response => {
      if (!response.ok) throw new Error('Không tải được danh sách xã, phường.')
      return response.json() as Promise<{ wards?: Ward[] }>
    }).then(result => {
      if (active) {
        const items = result.wards || []
        setWards(items)
        if (!items.length) setError('Tỉnh hoặc thành phố này chưa trả về danh sách xã, phường.')
      }
    }).catch(reason => { if (active) setError((reason as Error).message) })
    return () => { active = false }
  }, [province])

  function update(nextDetail: string, nextProvince = selectedProvince?.name, nextWard = selectedWard?.name) {
    setDetail(nextDetail)
    const parts: string[] = [nextDetail.trim()]
    if (nextWard) parts.push(nextWard)
    if (nextProvince) parts.push(nextProvince)
    onChange(parts.filter(Boolean).join(', '))
  }

  return <div className="vietnam-address-fields">
    <Field label="Tỉnh / thành phố"><select value={province} onChange={event => { setProvince(event.target.value); setWard(''); const item = provinces.find(row => String(row.code) === event.target.value); update(detail, item?.name, undefined) }}><option value="">Chọn tỉnh / thành phố</option>{provinces.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select></Field>
    <Field label="Xã / phường / đặc khu"><select value={ward} disabled={!province || !wards.length} onChange={event => { setWard(event.target.value); const item = wards.find(row => String(row.code) === event.target.value); update(detail, selectedProvince?.name, item?.name) }}><option value="">Chọn xã / phường</option>{wards.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select></Field>
    <Field label="Địa chỉ chi tiết"><input maxLength={500} placeholder="Số nhà, tên đường" value={detail} onChange={event => update(event.target.value)} /></Field>
    {error && <Notice>{error} Bạn vẫn có thể nhập địa chỉ đầy đủ bằng tay.</Notice>}
  </div>
}
