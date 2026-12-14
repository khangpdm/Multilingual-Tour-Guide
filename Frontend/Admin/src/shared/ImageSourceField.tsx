import { useEffect, useId, useRef, useState, type ClipboardEvent } from 'react'
import { ImageOff, ImagePlus, Upload } from 'lucide-react'
import { toast } from 'sonner'

const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxImageBytes = 5 * 1024 * 1024

function imageLinkUrl(link: string) {
  const invalidLink = 'Nhập link ảnh trực tiếp bắt đầu bằng http:// hoặc https://.'
  let url: URL
  try { url = new URL(link.trim()) } catch { throw new Error(invalidLink) }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(invalidLink)
  return url.href
}

type ImageSourceOptions = {
  disabled: boolean
  sourceKey: string
  upload: (image: File | string) => Promise<void>
}

export function useImageSource({ disabled, sourceKey, upload }: ImageSourceOptions) {
  const [link, setLink] = useState('')
  const [pending, setPending] = useState<'link' | 'file' | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [sourceKey])

  async function addImage(input: File | string) {
    if (disabled || request.current) return
    const fromLink = typeof input === 'string'
    if (fromLink && !input.trim()) return

    const controller = new AbortController()
    request.current = controller
    setPending(fromLink ? 'link' : 'file')
    try {
      if (!fromLink && !imageTypes.includes(input.type)) throw new Error('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.')
      if (!fromLink && input.size > maxImageBytes) throw new Error('Ảnh tối đa 5 MB.')
      await upload(fromLink ? imageLinkUrl(input) : input)
      if (fromLink && !controller.signal.aborted) setLink('')
    } catch (error) {
      if (!controller.signal.aborted) toast.error((error as Error).message)
    } finally {
      request.current = null
      setPending(null)
    }
  }

  function paste(event: ClipboardEvent<HTMLElement>) {
    if (disabled || request.current) return
    const file = Array.from(event.clipboardData.items)
      .find(item => item.kind === 'file' && item.type.startsWith('image/'))
      ?.getAsFile()
    if (!file) return
    event.preventDefault()
    void addImage(file)
  }

  return { link, setLink, pending, disabled: disabled || pending !== null, addImage, paste }
}

function ImageLinkPreview({ link }: { link: string }) {
  const [src, setSrc] = useState('')
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [error, setError] = useState('')
  const timeout = useRef<number | undefined>(undefined)

  useEffect(() => {
    let url: string
    try { url = imageLinkUrl(link) } catch (reason) {
      setError((reason as Error).message)
      setStatus('error')
      return
    }
    // Wait until typing pauses; each new link gets its own preview instance.
    const debounce = window.setTimeout(() => setSrc(url), 400)
    timeout.current = window.setTimeout(() => {
      setError('Tải ảnh quá lâu. Hãy kiểm tra link hoặc tải ảnh từ máy.')
      setStatus('error')
    }, 15400)
    return () => { window.clearTimeout(debounce); window.clearTimeout(timeout.current) }
  }, [link])

  return <div className="image-source-preview" data-status={status}>
    <div className="image-source-preview-frame" aria-busy={status === 'loading'}>
      {src && status !== 'error' && <img
        src={src}
        alt="Ảnh xem trước từ link vừa nhập"
        referrerPolicy="no-referrer"
        style={{ visibility: status === 'loaded' ? 'visible' : 'hidden' }}
        onLoad={() => { window.clearTimeout(timeout.current); setStatus('loaded') }}
        onError={() => {
          window.clearTimeout(timeout.current)
          setError('Không tải được ảnh. Hãy kiểm tra link ảnh trực tiếp hoặc tải ảnh từ máy.')
          setStatus('error')
        }}
      />}
      {status !== 'loaded' && <span className="image-source-preview-placeholder" aria-hidden="true">
        {status === 'error' ? <ImageOff size={26} /> : <ImagePlus size={26} />}
      </span>}
    </div>
    <div className="image-source-preview-caption" role="status" aria-live="polite">
      <strong>{status === 'loaded' ? 'Xem trước ảnh' : status === 'error' ? 'Chưa xem được ảnh' : 'Đang tải ảnh xem trước…'}</strong>
      <small>{status === 'loaded' ? 'Ảnh chưa được thêm. Nhấn “Thêm” để lưu ảnh.' : status === 'error' ? error : 'Ảnh sẽ hiển thị ở đây để bạn kiểm tra trước khi thêm.'}</small>
    </div>
  </div>
}

export function ImageSourceField({ label, source, hint = 'JPG, PNG hoặc WebP, tối đa 5 MB. Có thể dán ảnh bằng Ctrl+V.' }: {
  label: string
  source: ReturnType<typeof useImageSource>
  hint?: string
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const linkId = useId()
  const hintId = useId()

  return <div className="image-source" aria-busy={source.pending !== null}>
    <label htmlFor={linkId}>{label}</label>
    <div className="image-source-control">
      <input
        id={linkId}
        type="url"
        inputMode="url"
        placeholder="Dán link ảnh"
        value={source.link}
        disabled={source.disabled}
        aria-describedby={hintId}
        onChange={event => source.setLink(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          void source.addImage(source.link)
        }}
      />
      {source.link.trim() && <button type="button" className="secondary-button" disabled={source.disabled} onClick={() => void source.addImage(source.link)}>
        {source.pending === 'link' ? 'Đang tải…' : 'Thêm'}
      </button>}
      <button type="button" className="image-source-upload" aria-label="Tải ảnh từ máy" title="Tải ảnh từ máy" disabled={source.disabled} onClick={() => fileInput.current?.click()}>
        <Upload size={18} aria-hidden="true" />
      </button>
    </div>
    <small id={hintId}>{source.pending === 'file' ? 'Đang tải ảnh…' : hint}</small>
    {source.link.trim() && <ImageLinkPreview key={source.link.trim()} link={source.link.trim()} />}
    <input ref={fileInput} type="file" accept={imageTypes.join(',')} hidden disabled={source.disabled} onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void source.addImage(file)
    }} />
  </div>
}
