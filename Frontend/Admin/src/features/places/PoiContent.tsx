import { AdminSelect } from '../../shared/AdminSelect'
import { toast } from 'sonner'
import { DetailDialog } from '../../shared/DetailDialog'
import { useConfirmation } from '../../shared/notifications'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, assetUrl } from '../../admin/api'
import { emptyContent, stamp, useAdmin } from '../../admin/store'
import type { AdministrativeAddress, Content, Poi } from '../../admin/types'
import { Field, Notice, Status } from '../../shared/ui'
import { LocalizedAddressFields } from './LocalizedAddressFields'
import { displayAddress } from './administrativeAddress'

export function ContentFields({ value, onChange, hideAddress = false, hideName = false, addressReference }: { value: Content; onChange: (value: Content) => void; hideAddress?: boolean; hideName?: boolean; addressReference?: AdministrativeAddress | null }) {
  if (hideName && hideAddress) return <>
    <div className="poi-copy-grid">
      <Field label="Kịch bản thuyết minh *"><textarea required rows={7} maxLength={5000} placeholder="Nội dung tiếng Anh được dùng để tạo audio…" value={value.text} onChange={event => onChange({ ...value, text: event.target.value })} /><small>{value.text.length}/5.000 ký tự</small></Field>
      <Field label="Mô tả ngắn"><textarea rows={7} maxLength={5000} placeholder="Tóm tắt điểm nổi bật để hiển thị trên thẻ địa điểm (không bắt buộc)." value={value.description || ''} onChange={event => onChange({ ...value, description: event.target.value })} /></Field>
    </div>
    <DetailDialog title="Bài giới thiệu chi tiết" actionLabel={value.introduction ? 'Chỉnh sửa' : 'Bổ sung'} detail="Không bắt buộc · Hiển thị trên trang chi tiết địa điểm" size="wide" keepMounted closeLabel="Xong"><Field label="Bài giới thiệu trên trang chi tiết"><textarea rows={9} maxLength={20000} value={value.introduction || ''} onChange={event => onChange({ ...value, introduction: event.target.value })} /></Field></DetailDialog>
  </>
  return <>
    {!hideName && <Field label="Tên địa điểm"><input required maxLength={200} value={value.name} onChange={event => onChange({ ...value, name: event.target.value })} /></Field>}
    {!hideAddress && <LocalizedAddressFields value={value.address || ''} reference={addressReference} onChange={address => onChange({ ...value, address })} />}
    <Field label="Mô tả ngắn trên thẻ địa điểm"><textarea rows={3} maxLength={5000} value={value.description || ''} onChange={event => onChange({ ...value, description: event.target.value })} /></Field>
    <Field label="Bài giới thiệu trên trang chi tiết"><textarea rows={7} maxLength={20000} value={value.introduction || ''} onChange={event => onChange({ ...value, introduction: event.target.value })} /></Field>
    <Field label="Kịch bản thuyết minh"><textarea required rows={7} maxLength={5000} value={value.text} onChange={event => onChange({ ...value, text: event.target.value })} /></Field>
  </>
}

export function PoiContentEditor({ poi }: { poi: Poi }) {
  const confirmAction = useConfirmation()
  const { data, can, mutate, busy, mode, capabilities } = useAdmin()
  const [locale, setLocale] = useState('en')
  const [draft, setDraft] = useState<Content>(poi.content.en || emptyContent())
  const [baseVersion, setBaseVersion] = useState(poi.content_version)
  const [dirty, setDirty] = useState(false)
  const [translating, setTranslating] = useState(false)
  const [translationMessage, setTranslationMessage] = useState('')
  const [translationAttempt, setTranslationAttempt] = useState(0)
  const translationRequest = useRef<AbortController | null>(null)

  const [unavailableAudio, setUnavailableAudio] = useState<string | null>(null)
  const current = poi.content[locale]
  useEffect(() => {
    if (!dirty) {
      const content = current || emptyContent()
      setDraft({ ...content, address: content.address || (poi.administrative_address ? displayAddress(poi.administrative_address) : poi.content.en?.address) || '' })
      setBaseVersion(poi.content_version)
    }
  }, [current, dirty, poi.content_version, poi.administrative_address, poi.content.en?.address])
  const enabled = data.languages.some(language => language.code === locale && language.is_active)
  const editable = can('poi.edit') && enabled
  const needsTranslation = locale !== 'en' && !current?.text?.trim()
  function cancelTranslation() {
    translationRequest.current?.abort()
    setTranslating(false)
  }
  useEffect(() => {
    setTranslationMessage('')
    setTranslating(false)
    if (!needsTranslation || dirty || !editable || mode !== 'live') return
    if (!poi.content.en?.text?.trim()) {
      setTranslationMessage('Lưu kịch bản tiếng Anh trước để dịch sang ngôn ngữ này.')
      return
    }
    const controller = new AbortController()
    translationRequest.current = controller
    setTranslating(true)
    const timeout = window.setTimeout(() => {
      controller.abort()
      setTranslating(false)
      setTranslationMessage('Dịch quá lâu. Bạn có thể thử lại hoặc nhập thủ công.')
    }, 60000)
    void api<{ text: string; source_version: number }>(`/admin/pois/${encodeURIComponent(poi.poi_id)}/content/${encodeURIComponent(locale)}/translate`, {
      method: 'POST', headers: { 'If-Match': String(poi.content_version) }, signal: controller.signal,
    }).then(result => {
      if (controller.signal.aborted) return
      setDraft(value => ({ ...value, name: value.name || poi.content.en?.name || '', text: result.text }))
      setTranslating(false)
      setDirty(true)
    }).catch(error => {
      if (!controller.signal.aborted) {
        setTranslating(false)
        setTranslationMessage((error as Error).message)
      }
    }).finally(() => window.clearTimeout(timeout))
    return () => { controller.abort(); window.clearTimeout(timeout) }
  }, [locale, poi.poi_id, poi.content_version, poi.content.en?.text, poi.content.en?.name, needsTranslation, dirty, editable, mode, translationAttempt])
  async function save(event: FormEvent) {
    event.preventDefault()
    try {
      const body = { name: draft.name.trim(), address: draft.address?.trim() || null, description: draft.description?.trim() || null, introduction: draft.introduction?.trim() || null, text: draft.text.trim() }
      if (!body.name || !body.text) throw new Error('Tên và kịch bản không được để trống.')
      const result = await mutate<{ tasks_created: string[] }>({ permission: 'poi.edit', path: `/admin/pois/${poi.poi_id}/content/${locale}`, method: 'PUT', version: baseVersion, body, action: 'poi.content_edit', target: poi.poi_id, demo: state => ({ ...state, pois: state.pois.map(item => item.poi_id === poi.poi_id ? { ...item, content_version: item.content_version + 1, content: { ...item.content, [locale]: { ...draft, ...body, updated_at: stamp() } } } : item) }) })
      setDirty(false)
      if (result?.tasks_created.length && !capabilities.tts) {
        toast.warning('Đã lưu nội dung. Chưa thể tạo audio vì chưa cấu hình TTS.')
      } else {
        toast.success(result?.tasks_created.length ? 'Đã lưu nội dung và tạo tác vụ audio.' : 'Đã lưu nội dung.')
      }
    } catch (error) { toast.error((error as Error).message) }
  }
  async function upload(file?: File) {
    if (!file) return
    try {
      if (mode !== 'live') throw new Error('Upload cần API thật.')
      if (dirty || !current) throw new Error('Lưu nội dung trước khi tải audio.')
      if (file.size > 15 * 1024 * 1024) throw new Error('MP3 tối đa 15 MB.')
      const body = new FormData(); body.set('file', file)
      await mutate({ permission: 'poi.edit', path: `/admin/pois/${poi.poi_id}/content/${locale}/audio`, body, version: poi.content_version, action: 'poi.audio_upload', target: poi.poi_id, demo: state => state })
      toast.success('Đã lưu audio. Có thể nghe thử bên dưới.')
    } catch (error) { toast.error((error as Error).message) }
  }
  async function regenerate() {
    try {
      if (dirty) throw new Error('Lưu nội dung trước khi tạo audio.')
      const replace = current?.audio_source === 'UPLOADED'
      if (replace && !await confirmAction(`Audio ${locale.toUpperCase()} hiện là file đã tải lên. Bạn có muốn thay bằng audio tạo tự động không?`)) return
      const result = await mutate<{ tasks_created: string[]; skipped: { locale: string; reason: string }[] }>({ permission: 'audio.trigger_regenerate', path: `/admin/pois/${poi.poi_id}/audio/regenerate`, body: { locales: [locale], replace_uploaded_audio: replace }, action: 'audio.regenerate', target: poi.poi_id, demo: state => state })
      toast.success(`Đã xếp hàng ${result?.tasks_created.length || 0} tác vụ. ${result?.skipped.map(item => `${item.locale}: ${item.reason}`).join('; ') || ''}`)
    } catch (error) { toast.error((error as Error).message) }
  }
  return <div className="admin-form">
    {poi.status === 'archived' && <Notice>POI đang lưu trữ. Bạn có thể bổ sung nội dung tiếng Anh để khôi phục dữ liệu cũ; audio chỉ được tạo sau khi khôi phục.</Notice>}
    {dirty && baseVersion !== poi.content_version && <div className="admin-form"><Notice>POI đã thay đổi. So sánh dữ liệu trước khi tải lại.</Notice><DetailDialog title="Khác biệt giữa hai bản" actionLabel="So sánh" size="wide"><pre>{JSON.stringify({ local: draft, server: current }, null, 2)}</pre></DetailDialog><button type="button" className="secondary-button" onClick={async () => { if (await confirmAction('Bỏ nội dung chưa lưu và dùng bản mới?')) setDirty(false) }}>Dùng bản mới</button></div>}
    <Field label="Ngôn ngữ biên tập"><AdminSelect value={locale} onValueChange={async selectedValue => { const nextLocale = selectedValue; if (nextLocale === locale) return; if (dirty && !await confirmAction('Bỏ nội dung chưa lưu để đổi ngôn ngữ?')) return; cancelTranslation(); setDirty(false); setLocale(nextLocale); }}>{data.languages.map(language => <option key={language.code} value={language.code}>{language.native_name}{language.is_active ? '' : ' (đã tắt)'}</option>)}</AdminSelect></Field>
    
    {locale === 'en' && <Notice>Địa chỉ: {poi.content.en?.address || 'Chưa có'}. Chỉnh vị trí và địa chỉ tại tab Thông tin.</Notice>}
    {locale !== 'en' && <Notice>Kịch bản còn trống sẽ được dịch tự động từ bản tiếng Anh đã lưu. Kiểm tra bản dịch và tên địa điểm trước khi lưu; nội dung đã có được giữ nguyên.</Notice>}
    {translating && <p role="status">Đang dịch kịch bản sang {data.languages.find(language => language.code === locale)?.native_name || locale}… Bạn vẫn có thể nhập thủ công.</p>}
    {translationMessage && <div role="status"><Notice>{translationMessage}</Notice>{editable && mode === 'live' && !dirty && <button type="button" className="secondary-button" onClick={() => setTranslationAttempt(value => value + 1)}>Thử dịch lại</button>}</div>}
    {locale !== 'en' && mode === 'demo' && needsTranslation && <Notice>Dịch tự động cần kết nối backend thật.</Notice>}
    <form onSubmit={save}><fieldset disabled={!editable || busy}><ContentFields key={locale} addressReference={poi.administrative_address} hideAddress={locale === 'en'} value={draft} onChange={value => { cancelTranslation(); setTranslationMessage(''); setDraft(value); setDirty(true) }} />{editable && <button className="primary-button" disabled={translating}>Lưu nội dung {locale.toUpperCase()}{dirty ? ' *' : ''}</button>}</fieldset></form>
    <section className="regenerate-panel"><h3>Audio của {locale.toUpperCase()}</h3>
      {current?.audio_url ? <><p>Nguồn: {current.audio_source === 'UPLOADED' ? 'MP3 tải lên' : 'TTS'}</p>{unavailableAudio === current.audio_url
        ? <Notice>Không tải được MP3. Bạn có thể tải lại file gốc hoặc tạo lại bằng TTS.</Notice>
        : <audio key={current.audio_url} controls preload="metadata" src={assetUrl(current.audio_url)} onError={() => setUnavailableAudio(current.audio_url)} />}<DetailDialog title="Thông tin kỹ thuật" actionLabel="Xem"><p>Mã kiểm tra tính toàn vẹn của file âm thanh:</p><small className="checksum">SHA-256: {current.audio_sha256 || 'Chưa có'}</small></DetailDialog></> : <Notice>Chưa có audio cho ngôn ngữ này.</Notice>}
      {editable && poi.status !== 'archived' && <Field label="Tải hoặc thay MP3 tối đa 15 MB"><input type="file" accept="audio/mpeg,.mp3" disabled={busy || dirty || !current || mode !== 'live'} onChange={event => { void upload(event.target.files?.[0]); event.target.value = '' }} /></Field>}
    </section>
    {can('audio.trigger_regenerate') && poi.status !== 'archived' && <section className="regenerate-panel"><h3>Tạo lại bằng TTS</h3>
      {!capabilities.tts && <Notice>Chưa cấu hình dịch vụ TTS. Bạn vẫn có thể dịch và lưu kịch bản hoặc tải MP3; cấu hình TTS ở backend để bật tạo audio.</Notice>}
      <p className="audio-action-hint">Tạo audio cho ngôn ngữ đang chọn: <strong>{data.languages.find(language => language.code === locale)?.native_name || locale.toUpperCase()}</strong>.</p>
      <button className="secondary-button" disabled={busy || dirty || !capabilities.tts || mode !== 'live'} onClick={() => void regenerate()}>Tạo lại audio {locale.toUpperCase()}</button>
      {data.tasks.filter(task => task.poi_id === poi.poi_id).slice(0, 8).map(task => <p key={task.task_id}>{task.language_code} · <Status value={task.status} /> · {task.progress}% {task.error && <small className="admin-error">{task.error}</small>}</p>)}
    </section>}
  </div>
}
