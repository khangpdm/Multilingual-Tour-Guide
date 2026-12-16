-- Read-only presentation queries. Select the application's local database first.
-- Analytics and presence data added by the demo seed are synthetic.

SELECT z.name AS khu_vuc, COUNT(p.id) AS so_dia_diem
FROM zone z LEFT JOIN poi p ON p.zone_id=z.id
GROUP BY z.id,z.name ORDER BY z.name;

SELECT z.name AS khu_vuc, en.name AS ten_tieng_anh, vi.name AS ten_tieng_viet,
       p.category, ST_Latitude(p.location) AS vi_do, ST_Longitude(p.location) AS kinh_do,
       p.content_version, en.audio_source, CHAR_LENGTH(en.audio_sha256) AS do_dai_sha256
FROM poi p JOIN zone z ON z.id=p.zone_id
LEFT JOIN poi_content en ON en.poi_id=p.id AND en.language_code='en'
LEFT JOIN poi_content vi ON vi.poi_id=p.id AND vi.language_code='vi'
WHERE z.id IN ('a19e3d59-c4c0-5b96-a87c-c15d13c46024','692611f9-dd2b-5b1d-bd88-87cc99301103','f8bc29ee-ed47-56b1-8d87-844ba6b59291','5b778560-4c59-58f3-aac4-c384ccaa1064')
ORDER BY z.name,en.name;

SELECT z.name AS khu_vuc,t.name AS tour,JSON_LENGTH(t.poi_ids) AS so_diem_dung,
       t.revision,t.published_version,
       CASE WHEN t.published IS NULL THEN 'Ban nhap' ELSE 'Da phat hanh' END AS trang_thai
FROM guided_tours t JOIN zone z ON z.id=t.zone_id
WHERE z.id IN ('a19e3d59-c4c0-5b96-a87c-c15d13c46024','692611f9-dd2b-5b1d-bd88-87cc99301103','f8bc29ee-ed47-56b1-8d87-844ba6b59291','5b778560-4c59-58f3-aac4-c384ccaa1064') ORDER BY z.name,t.name;

SELECT z.name AS khu_vuc,r.version,r.status,r.poi_count,
       ROUND(r.common_size_bytes/1024/1024,2) AS zip_chung_mb,
       l.language_code,l.status AS ngon_ngu_status,ROUND(l.size_bytes/1024/1024,2) AS zip_ngon_ngu_mb
FROM offline_pack_releases r JOIN zone z ON z.id=r.zone_id
LEFT JOIN offline_pack_languages l ON l.release_id=r.id
WHERE z.id IN ('a19e3d59-c4c0-5b96-a87c-c15d13c46024','692611f9-dd2b-5b1d-bd88-87cc99301103','f8bc29ee-ed47-56b1-8d87-844ba6b59291','5b778560-4c59-58f3-aac4-c384ccaa1064') ORDER BY z.name,r.version,l.language_code;

SELECT e.event_type,e.language_code,COUNT(*) AS so_su_kien_gia_lap
FROM analytics_events e LEFT JOIN poi p ON p.id=e.poi_id
JOIN zone z ON z.id=COALESCE(e.zone_id,p.zone_id)
WHERE z.id IN ('a19e3d59-c4c0-5b96-a87c-c15d13c46024','692611f9-dd2b-5b1d-bd88-87cc99301103','f8bc29ee-ed47-56b1-8d87-844ba6b59291','5b778560-4c59-58f3-aac4-c384ccaa1064')
GROUP BY e.event_type,e.language_code;

-- Safe account projection: do not SELECT password hashes, tokens or OTP tables for slides.
SELECT u.full_name,u.email,r.name AS vai_tro,
       CASE WHEN u.invite_token_hash IS NOT NULL THEN 'Cho kich hoat' ELSE u.status END AS trang_thai
FROM users u JOIN roles r ON r.id=u.role_id
WHERE u.email LIKE '%@example.invalid' ORDER BY u.full_name;

SELECT r.name AS vai_tro,COUNT(rp.permission_id) AS so_quyen
FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id
WHERE r.id LIKE 'demo_hcm_%' GROUP BY r.id,r.name;
