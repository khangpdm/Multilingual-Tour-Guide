import { AdminSelect } from '../../shared/AdminSelect'
import { useState } from 'react'
import { DetailDialog } from '../../shared/DetailDialog'
import { assetUrl } from '../../admin/api'
import { useAdmin } from '../../admin/store'
import type { Poi } from '../../admin/types'
import { Field, Notice } from '../../shared/ui'

export const categories: Record<string, string> = { heritage: 'Di tích', museum: 'Bảo tàng', religion: 'Tôn giáo', architecture: 'Kiến trúc', park: 'Công viên', food: 'Ẩm thực' }
export function publicationIssues(poi: Poi, locales = ['en']) {
  const issues: string[] = []
  if (!categories[poi.category]) issues.push('Chọn danh mục chuẩn.')
  if (!poi.images.length) issues.push('Thêm ít nhất một ảnh.')
  if (!poi.cover_image || !poi.images.includes(poi.cover_image)) issues.push('Chọn ảnh đại diện.')
  for (const locale of locales) {
    const content = poi.content[locale]
    for (const [field, label] of [['name', 'tên'], ['text', 'kịch bản'], ['audio_url', 'audio'], ['audio_sha256', 'mã kiểm tra audio']] as const) {
      if (!content?.[field]?.trim()) issues.push(`${locale}: thiếu ${label}.`)
    }
  }
  return issues
}

export function PoiReview({ poi }: { poi: Poi }) {
  const { data } = useAdmin()
  const [locale, setLocale] = useState('en')
  const content = poi.content[locale]
  const audio = content?.audio_url ? content : poi.content.en
  const issues = poi.readiness ? poi.readiness.issues.map(issue => issue.message) : publicationIssues(poi)
  if (!poi.readiness && !data.zones.some(zone => zone.zone_id === poi.zone_id && zone.is_active)) issues.push('Khu vực đang tắt.')
  return <div className="poi-review-grid">
    <section><h3>Kiểm tra nội dung và audio mặc định</h3><Notice>{issues.length ? `Còn ${issues.length} mục cần hoàn thiện.` : 'Đã có nội dung tiếng Anh, hình ảnh và audio mặc định.'}</Notice>
      <ul className="readiness-list">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
      <p>POI hoạt động ngay sau khi lưu. Audio tiếng Anh là mặc định khi ngôn ngữ được chọn chưa có audio; gói offline luôn có tiếng Anh.</p>
      <h3>Mức hoàn thiện theo ngôn ngữ</h3>{data.languages.filter(language => language.is_active).map(language => { const missing = publicationIssues(poi, [language.code]); return (missing.length ? <DetailDialog key={language.code} title={language.native_name} detail={`${missing.length} mục còn thiếu`} actionLabel="Xem các mục thiếu"><ul>{missing.map(issue => <li key={issue}>{issue}</li>)}</ul></DetailDialog> : <p key={language.code}>{language.native_name} · Sẵn sàng</p>) })}
    </section>
    <section><Field label="Ngôn ngữ xem trước"><AdminSelect value={locale} onValueChange={selectedValue => setLocale(selectedValue)}>{data.languages.map(language => <option key={language.code} value={language.code}>{language.native_name}</option>)}</AdminSelect></Field>
      <article className="poi-mobile-preview">{poi.cover_image ? <img className="poi-preview-cover" src={assetUrl(poi.cover_image)} alt={content?.name || 'Ảnh đại diện'} /> : <div className="poi-preview-placeholder">Chưa có ảnh đại diện</div>}
        <div className="poi-preview-body"><small>{categories[poi.category] || poi.category}</small><h2>{content?.name || 'Chưa có tên'}</h2><p>{content?.address || 'Chưa có địa chỉ'}</p><p className="poi-preview-summary">{content?.description || 'Chưa có mô tả ngắn'}</p><h3>Giới thiệu</h3><p className="preserve-lines">{content?.introduction || 'Chưa có bài giới thiệu'}</p><h3>Thuyết minh</h3>{!content?.audio_url && audio?.audio_url && <small>Dùng audio mặc định tiếng Anh.</small>}{audio?.audio_url ? <audio controls src={assetUrl(audio.audio_url)} preload="none" /> : <p>Chưa có audio</p>}<DetailDialog title="Kịch bản thuyết minh" actionLabel="Xem kịch bản"><p className="preserve-lines">{content?.text || 'Chưa có kịch bản'}</p></DetailDialog></div>
      </article><small>Bản xem trước nội dung đã lưu, không phải ứng dụng Enduser đang chạy.</small>
    </section>
  </div>
}
