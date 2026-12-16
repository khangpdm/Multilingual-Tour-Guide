import { useEffect, useState } from 'react'
import type { AdministrativeAddress } from '../../admin/types'
import { Field } from '../../shared/ui'
import { displayAddress, localizedAddress } from './administrativeAddress'
import { VietnamAddressFields } from './VietnamAddressFields'

export function LocalizedAddressFields({ value, reference, onChange }: {
  value: string; reference?: AdministrativeAddress | null; onChange: (value: string) => void
}) {
  const [address, setAddress] = useState(() => localizedAddress(value, reference))
  useEffect(() => {
    setAddress(current => displayAddress(current) === value ? current : localizedAddress(value, reference))
  }, [value, reference])
  function update(next: AdministrativeAddress) {
    setAddress(next)
    onChange(displayAddress(next))
  }
  return <div className="admin-form">
    <VietnamAddressFields value={address} onChange={update} />
    {reference && <button type="button" className="secondary-button" onClick={() => update({ ...reference })}>Dùng địa chỉ từ vị trí POI</button>}
    <Field label="Địa chỉ hiển thị theo ngôn ngữ"><input maxLength={500} value={value} onChange={event => onChange(event.target.value)} /><small>Có thể chỉnh cách viết theo ngôn ngữ. Chọn tỉnh/phường sẽ ghép lại địa chỉ; chỉ lưu cho ngôn ngữ đang biên tập.</small></Field>
  </div>
}
