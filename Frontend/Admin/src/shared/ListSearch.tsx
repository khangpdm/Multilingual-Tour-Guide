import { Search, X } from 'lucide-react'

export function ListSearch({ value, onChange, placeholder = 'Tìm trong danh sách…' }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <label className="list-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />{value && <button type="button" className="text-button" aria-label="Xóa từ khóa" onClick={() => onChange('')}><X size={14} /></button>}</label>
}
