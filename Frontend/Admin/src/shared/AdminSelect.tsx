import { Children, Fragment, isValidElement, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Select } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import './admin-select.css'

type Option = { value: string; label: ReactNode; disabled: boolean }
type Props = Omit<ComponentProps<'button'>, 'value' | 'defaultValue' | 'onChange' | 'children'> & {
  value?: string | number | null
  defaultValue?: string | number
  onValueChange?: (value: string) => void
  children: ReactNode
  required?: boolean
  placeholder?: string
}

function textContent(node: ReactNode): string {
  return Children.toArray(node).map(child => isValidElement<{ children?: ReactNode }>(child) ? textContent(child.props.children) : String(child)).join('')
}

function readOptions(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean }>(child)) return []
    if (child.type === Fragment) return readOptions(child.props.children)
    if (child.type !== 'option') return []
    return [{ value: String(child.props.value ?? textContent(child.props.children)), label: child.props.children, disabled: Boolean(child.props.disabled) }]
  })
}

export function AdminSelect({ children, value, defaultValue, onValueChange, required, placeholder = 'Chọn…', disabled, name, form, id, className, ...buttonProps }: Props) {
  const trigger = useRef<HTMLButtonElement>(null)
  const labelId = useId()
  const [labelledBy, setLabelledBy] = useState<string>()
  const [portal, setPortal] = useState<HTMLElement | null>(null)
  const options = readOptions(children)
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? options.find(option => !option.disabled)?.value ?? ''))
  const selectedValue = value === undefined ? internalValue : value === null ? null : String(value)
  const selectedOption = options.find(option => option.value === selectedValue)

  useLayoutEffect(() => {
    // Keep the popup in the active dialog's top layer, outside its scrolling body.
    setPortal(trigger.current?.closest('dialog') ?? document.body)
    if (buttonProps['aria-label'] || buttonProps['aria-labelledby']) return
    const label = trigger.current?.closest('label')?.querySelector('span')
    if (label) { if (!label.id) label.id = labelId; setLabelledBy(label.id) }
  }, [labelId, buttonProps['aria-label'], buttonProps['aria-labelledby']])

  return <Select.Root<string> items={options} value={selectedValue} name={name} form={form} required={required} disabled={disabled} modal={false}
    onValueChange={next => {
      if (next === null || trigger.current?.matches(':disabled')) return
      if (value === undefined) setInternalValue(next)
      onValueChange?.(next)
    }}>
    <Select.Trigger {...buttonProps} id={id} ref={trigger} className={['admin-select-trigger', className].filter(Boolean).join(' ')} aria-labelledby={buttonProps['aria-labelledby'] ?? labelledBy}>
      <Select.Value className="admin-select-value" placeholder={placeholder}>{selectedOption?.label}</Select.Value>
      <Select.Icon className="admin-select-icon"><ChevronDown size={16} aria-hidden="true" /></Select.Icon>
    </Select.Trigger>
    <Select.Portal container={portal}>
      <Select.Positioner className="admin-select-positioner" positionMethod="fixed" align="start" sideOffset={6} alignItemWithTrigger={false}>
        <Select.Popup className="admin-select-popup">
          <Select.List>{options.map(option => <Select.Item key={option.value} value={option.value} label={textContent(option.label)} disabled={option.disabled} className="admin-select-option">
            <Select.ItemText>{option.label}</Select.ItemText>
            <Select.ItemIndicator className="admin-select-check"><Check size={17} aria-hidden="true" /></Select.ItemIndicator>
          </Select.Item>)}</Select.List>
          {!options.length && <div className="admin-select-empty">Chưa có lựa chọn.</div>}
        </Select.Popup>
      </Select.Positioner>
    </Select.Portal>
  </Select.Root>
}
