"""Add an idempotent local HCMC demonstration dataset, preserving existing rows.

Run with --apply. Backups and generated manifests stay in ignored .demo-data.
Tourism text is authored demo material; analytics are explicitly synthetic.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import gzip
import hashlib
import json
from pathlib import Path
import secrets
import sys
import textwrap
import time
from uuid import NAMESPACE_URL, uuid5

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from PIL import Image, ImageDraw, ImageFont
from app.core.config import MEDIA_ROOT, AUDIO_DIR
from app.core.security import password_hash
from app.core.utils import audit, now, update_record
from app.db.connection import database
from app.modules.audio.storage import checked_mp3, store_audio_bytes, AUDIO_LIMIT
from app.services.admin_tts import synthesize_edge_mp3
from app.modules.media.storage import asset_path
from app.modules.offline import routes as offline
from app.modules.pois.routes import radius_setting
from app.modules.pois.readiness import readiness
from app.modules.tours.routes import publish_draft

CATALOG = json.loads(Path(__file__).with_name('demo_hcm_catalog.json').read_text(encoding='utf-8'))
BATCH = CATALOG['batch']
OUTPUT = ROOT / '.demo-data' / BATCH


def key(kind, value):
    return str(uuid5(NAMESPACE_URL, f'{BATCH}/{kind}/{value}'))


def encoded(value):
    return json.dumps(value, ensure_ascii=False, default=str)


def rows(sql, args=()):
    with database.connection() as connection, connection.cursor() as cursor:
        cursor.execute(sql, args)
        return cursor.fetchall()


def counts():
    return {next(iter(row.values())): 0 for row in rows('SHOW TABLES')}


def table_counts():
    return {name: rows(f'SELECT COUNT(*) AS n FROM `{name}`')[0]['n'] for name in counts()}


def backup():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    path = OUTPUT / ('before-' + datetime.now().strftime('%Y%m%d-%H%M%S') + '.sql.gz')
    with database.connection() as connection, connection.cursor() as cursor, gzip.open(path, 'wt', encoding='utf-8') as out:
        cursor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        cursor.execute('START TRANSACTION WITH CONSISTENT SNAPSHOT')
        out.write('-- Restore ONLY into an empty database. Contains local account hashes; keep private.\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\n')
        cursor.execute('SHOW TABLES')
        names = [next(iter(row.values())) for row in cursor.fetchall()]
        for name in names:
            cursor.execute(f'SHOW CREATE TABLE `{name}`')
            out.write(cursor.fetchone()['Create Table'] + ';\n')
            cursor.execute(f'SHOW COLUMNS FROM `{name}`')
            columns = [row for row in cursor.fetchall() if 'VIRTUAL GENERATED' not in row['Extra'] and 'STORED GENERATED' not in row['Extra']]
            selections = [f"ST_AsWKB(`{col['Field']}`) AS `{col['Field']}`" if col['Type'] == 'point' else f"`{col['Field']}`" for col in columns]
            cursor.execute(f"SELECT {','.join(selections)} FROM `{name}`")
            for row in cursor.fetchall():
                values = []
                for col in columns:
                    value = row[col['Field']]
                    if col['Type'] == 'point' and value is not None:
                        values.append(f"ST_GeomFromWKB(UNHEX('{value.hex()}'),4326)")
                    elif isinstance(value, bytes):
                        values.append(f"X'{value.hex()}'")
                    else:
                        values.append(connection.escape(value))
                out.write(f"INSERT INTO `{name}` ({','.join('`'+c['Field']+'`' for c in columns)}) VALUES ({','.join(values)});\n")
        out.write('SET FOREIGN_KEY_CHECKS=1;\n')
        connection.rollback()
    return str(path)


def illustration(place, number):
    manifest = OUTPUT / 'photos.json'
    if manifest.exists():
        photo = json.loads(manifest.read_text(encoding='utf-8')).get(place['key'], {})
        if photo.get('asset'):
            asset_path(photo['asset'])
            return photo['asset']
    MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    path = MEDIA_ROOT / (uuid5(NAMESPACE_URL, f'{BATCH}/image-clean/{place["key"]}').hex + '.jpg')
    if not path.exists():
        image = Image.new('RGB', (1200, 750), '#eee9dc')
        draw = ImageDraw.Draw(image)
        font_path = 'C:/Windows/Fonts/segoeui.ttf'
        title = ImageFont.truetype(font_path, 48)
        body = ImageFont.truetype(font_path, 27)
        small = ImageFont.truetype(font_path, 21)
        accent = {'heritage': '#176b60', 'museums': '#3d617e', 'cholon': '#9e4836', 'river': '#276b89'}[place['zone']]
        for x in range(-100, 1300, 90):
            draw.line((x, 0, x + 400, 750), fill='#ddd6c7', width=2)
        draw.rectangle((0, 0, 1200, 160), fill=accent)
        draw.text((54, 40), 'SAIGON / CITY STORIES', font=title, fill='white')
        draw.text((1050, 58), f'{number:02d}', font=title, fill='white')
        y = 220
        for line in textwrap.wrap(place['vi'], width=35):
            draw.text((54, y), line, font=title, fill=accent)
            y += 65
        draw.text((54, y + 22), place['en'], font=body, fill='#333333')
        draw.text((54, 520), f"{place['lat']:.4f} N / {place['lng']:.4f} E", font=body, fill=accent)
        draw.text((54, 600), 'TP. HO CHI MINH - VIET NAM', font=body, fill=accent)
        draw.text((54, 685), 'Ảnh minh họa · Không phải ảnh chụp địa điểm', font=small, fill='#555555')
        image.save(path, quality=90)
    return '/admin/assets/' + path.name


def seed_core(actor):
    role_specs = {
        'demo_hcm_editor': ('Biên tập địa điểm', ['poi.view', 'poi.create', 'poi.edit', 'audio.view_tasks']),
        'demo_hcm_offline': ('Vận hành gói offline', ['poi.view', 'offline.view', 'offline.manage', 'offline_pack.manage', 'audio.view_tasks']),
        'demo_hcm_auditor': ('Theo dõi nhật ký', ['poi.view', 'audit.view']),
    }
    with database.transaction(), database.connection() as connection, connection.cursor() as cursor:
        for role_id, (name, permissions) in role_specs.items():
            cursor.execute('INSERT IGNORE INTO roles(id,name,level,is_system) VALUES (%s,%s,1,FALSE)', (role_id, name))
            for permission in permissions:
                cursor.execute('INSERT IGNORE INTO role_permissions(role_id,permission_id) VALUES (%s,%s)', (role_id, permission))
        for index, name in enumerate(['Minh Anh', 'Hoàng Nam', 'Thu Hà', 'Bảo Ngọc', 'Gia Huy', 'Thanh Trúc']):
            user_id = key('user', index)
            cursor.execute('SELECT id FROM users WHERE id=%s', (user_id,))
            if cursor.fetchone():
                continue
            role_id = list(role_specs)[index % 3]
            status = 'DEACTIVATED' if index >= 4 else 'ACTIVE'
            invite = hashlib.sha256(secrets.token_bytes(32)).hexdigest() if index < 4 else None
            cursor.execute('INSERT INTO users(id,username,email,password_hash,full_name,role_id,status,invite_token_hash,invite_expires_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)',
                           (user_id, f'hcm_{index+1}', f'hcm.{index+1}@example.invalid', password_hash(secrets.token_urlsafe(32)), f'{name}', role_id, status, invite, datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=7) if invite else None))
            cursor.execute('INSERT INTO auth_account_security(user_id) VALUES (%s)', (user_id,))
            audit(actor, 'user.invite' if invite else 'user.deactivate', user_id, None, {'demo_batch': BATCH, 'full_name': f'{name}', 'status': 'pending_activation' if invite else 'deactivated'})
        for code, name, native, order in [('fr', 'French', 'Français', 5), ('ja', 'Japanese', '日本語', 6)]:
            cursor.execute('INSERT IGNORE INTO languages(code,name,native_name,is_active,is_default,display_order) VALUES (%s,%s,%s,FALSE,FALSE,%s)', (code, name, native, order))
        for zone in CATALOG['zones']:
            zone_id = key('zone', zone['key'])
            if database.fetch_one('zones', {'_id': zone_id}):
                continue
            a, b, c, d = zone['bbox']
            doc = {'_id': zone_id, 'zone_id': zone_id, 'name': zone['name'], 'names': {'en': zone['en']}, 'description': zone['description'],
                   'map_region': {'bbox': zone['bbox'], 'min_zoom': 12, 'max_zoom': 17}, 'boundary': [[a,b],[c,b],[c,d],[a,d],[a,b]], 'is_active': True}
            database.insert_record('zones', doc)
            audit(actor, 'zone.create', zone_id, None, {**doc, 'demo_batch': BATCH})
        for number, place in enumerate(CATALOG['places'], 1):
            poi_id = key('poi', place['key'])
            if database.fetch_one('pois', {'_id': poi_id}):
                continue
            image = illustration(place, number)
            content = {}
            for locale in ['vi', 'en']:
                script = place[locale + '_text']
                content[locale] = {'name': place[locale], 'address': place['address'], 'description': script.split('. ')[0] + '.',
                                   'introduction': script, 'text': script, 'is_edited': False}
            doc = {'_id': poi_id, 'poi_id': poi_id, 'zone_id': key('zone', place['zone']), 'category': place['category'],
                   'location': {'type': 'Point', 'coordinates': [place['lng'], place['lat']]}, 'geofence_radius_m': radius_setting(),
                   'qr_code': 'hcm-' + uuid5(NAMESPACE_URL, poi_id).hex[:24], 'status': 'active', 'priority': number,
                   'images': [image], 'content': content, 'last_modified_by': actor['user_id']}
            database.insert_record('pois', doc)
            cursor.execute('UPDATE poi SET cover_image=%s WHERE id=%s', (image, poi_id))
            audit(actor, 'poi.create', poi_id, None, {'name': place['en'], 'zone_id': doc['zone_id'], 'demo_batch': BATCH})
        for zone in CATALOG['zones']:
            first = next(p for p in CATALOG['places'] if p['zone'] == zone['key'])
            image = '/admin/assets/' + uuid5(NAMESPACE_URL, f'{BATCH}/image-clean/{first["key"]}').hex + '.jpg'
            cursor.execute('UPDATE zone SET cover_image=%s WHERE id=%s AND cover_image IS NULL', (image, key('zone', zone['key'])))


def seed_audio(actor):
    jobs = [(place, locale) for place in CATALOG['places'] for locale in ['en', 'vi']]
    def run(job):
        place, locale = job
        poi_id = key('poi', place['key'])
        for attempt in range(60):
            active = rows("SELECT id FROM audio_tasks WHERE poi_id=%s AND language_code=%s AND state IN ('QUEUED','PROCESSING')", (poi_id, locale))
            if not active:
                break
            if attempt % 6 == 0:
                print('WAIT EXISTING AUDIO', place['key'], locale, flush=True)
            time.sleep(5)
        else:
            raise RuntimeError('An existing audio worker is still processing a demo item.')
        poi = database.fetch_one('pois', {'_id': poi_id})
        content = poi['content'][locale]
        if (content.get('audio_url') or '').startswith('/admin/assets/'):
            if hashlib.sha256(asset_path(content['audio_url']).read_bytes()).hexdigest() == content['audio_sha256']:
                return 'COMPLETED'
        task_id = key('managed-audio', place['key'] + '-' + locale)
        # Reserve this task as PROCESSING, so the app's polling worker cannot
        # claim it and write a mobile-only URL incompatible with Admin ZIPs.
        with database.transaction(), database.connection() as connection, connection.cursor() as cursor:
            options = {'demo_batch': BATCH, 'text_hash': hashlib.sha256(content['text'].encode()).hexdigest(), 'audio_sha256': content.get('audio_sha256')}
            cursor.execute("INSERT INTO audio_tasks(id,poi_id,language_code,state,progress,options,created_by,started_at) VALUES (%s,%s,%s,'PROCESSING',15,%s,%s,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE state='PROCESSING',progress=15,error=NULL,started_at=UTC_TIMESTAMP(3),finished_at=NULL,retry_count=retry_count+1", (task_id, poi_id, locale, encoded(options), actor['user_id']))
        try:
            audio = None
            if content.get('audio_url') == f'/audio/{poi_id}/{locale}.mp3':
                from app.services.audio_worker import AUDIO_ROOT_DIR
                source = AUDIO_ROOT_DIR / poi_id / f'{locale}.mp3'
                if source.is_file():
                    existing = source.read_bytes()
                    if hashlib.sha256(existing).hexdigest() == content.get('audio_sha256'):
                        audio = checked_mp3(existing)
            if audio is None:
                audio = checked_mp3(synthesize_edge_mp3(content['text'], locale, AUDIO_LIMIT))
            url, checksum = store_audio_bytes(audio)
            with database.transaction():
                latest = database.fetch_one('pois', {'_id': poi_id})['content'][locale]
                if latest['text'] != content['text']:
                    raise RuntimeError('Demo script changed during synthesis.')
                update_record('pois', poi_id, {'content.' + locale: {**latest, 'audio_url': url, 'audio_sha256': checksum, 'audio_source': 'TTS', 'updated_at': now()}}, actor, 'audio.completed')
                rows("UPDATE audio_tasks SET state='COMPLETED',progress=100,finished_at=UTC_TIMESTAMP(3) WHERE id=%s", (task_id,))
            print('AUDIO READY', place['key'], locale, flush=True)
            return 'COMPLETED'
        except Exception:
            rows("UPDATE audio_tasks SET state='FAILED',error='Demo synthesis failed; rerun the seed script.',finished_at=UTC_TIMESTAMP(3) WHERE id=%s", (task_id,))
            raise
    with ThreadPoolExecutor(max_workers=1) as pool:
        states = list(pool.map(run, jobs))
    if any(state != 'COMPLETED' for state in states):
        raise RuntimeError('Some TTS tasks failed; records retained. Rerun --apply to retry missing audio.')


def seed_tours_packs(actor):
    for index, zone in enumerate(CATALOG['zones']):
        zone_id = key('zone', zone['key'])
        stops = [key('poi', p['key']) for p in CATALOG['places'] if p['zone'] == zone['key']]
        for short in [False, True]:
            tour_id = key('tour', zone['key'] + ('-short' if short else '-full'))
            chosen = stops[:2] if short else stops
            details = {'description': zone['description'], 'duration_minutes': 60 if short else 150,
                       'names': {'en': zone['en'] + (' Express' if short else ' Discovery')},
                       'stop_notes': {stop: 'Dừng tham quan, nghe thuyết minh và kiểm tra điều kiện tiếp cận tại chỗ.' for stop in chosen}}
            with database.transaction(), database.connection() as connection, connection.cursor() as cursor:
                cursor.execute('SELECT tour_id FROM guided_tours WHERE tour_id=%s', (tour_id,))
                if not cursor.fetchone():
                    name = zone['name'] + (' · Tuyến ngắn' if short else ' · Khám phá')
                    cursor.execute('INSERT INTO guided_tours(tour_id,zone_id,name,poi_ids,details) VALUES (%s,%s,%s,%s,%s)', (tour_id, zone_id, name, encoded(chosen), encoded(details)))
                    audit(actor, 'tour.create', tour_id, None, {'name': name, 'demo_batch': BATCH})
            current = rows('SELECT revision,published_version FROM guided_tours WHERE tour_id=%s', (tour_id,))[0]
            if not short and not current['published_version']:
                publish_draft(tour_id, current['revision'], actor)
        release_id = key('release-clean', zone['key'])
        with database.transaction(), database.connection() as connection, connection.cursor() as cursor:
            cursor.execute('SELECT id FROM offline_pack_releases WHERE id=%s', (release_id,))
            if not cursor.fetchone():
                cursor.execute('SELECT COALESCE(MAX(version),0)+1 AS version FROM offline_pack_releases WHERE zone_id=%s', (zone_id,))
                version = cursor.fetchone()['version']
                cursor.execute("INSERT INTO offline_pack_releases(id,zone_id,version,status,created_by) VALUES (%s,%s,%s,'building',%s)", (release_id, zone_id, version, actor['user_id']))
                audit(actor, 'offline_pack.release.create', release_id, None, {'zone_id': zone_id, 'version': version, 'demo_batch': BATCH})
        release = offline.release_record(release_id)
        if not release.get('common_file_url'):
            offline.build_common_endpoint(release_id, actor)
        for locale in ['en', 'vi']:
            release = offline.release_record(release_id)
            if not any(part['language_code'] == locale and part['status'] == 'ready' for part in release['languages']):
                offline.build_language_endpoint(release_id, locale, actor)
        if index < 2 and offline.release_record(release_id)['status'] == 'ready':
            offline.publish_prd_release_endpoint(release_id, actor)
        print('PACK', zone['key'], offline.release_record(release_id)['status'], flush=True)


def seed_analytics():
    # Synthetic events are identifiable by deterministic IDs recorded in the manifest.
    today = datetime.now(timezone.utc).replace(tzinfo=None, hour=0, minute=0, second=0, microsecond=0)
    with database.transaction(), database.connection() as connection, connection.cursor() as cursor:
        for index, place in enumerate(CATALOG['places']):
            poi_id = key('poi', place['key'])
            for number in range(30):
                at = today - timedelta(days=1 + number % 14) + timedelta(hours=2 + number % 10, minutes=(number * 7) % 60)
                event_type = 'QR_SCAN' if number % 5 == 0 else 'AUDIO_PLAY'
                event_id = key('event', f'{place["key"]}-{number}')
                cursor.execute('INSERT IGNORE INTO analytics_events(client_event_id,event_type,poi_id,language_code,trigger_source,audio_tier,duration_ms,device_id,occurred_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)',
                               (event_id, event_type, poi_id, 'vi' if number % 2 else 'en', 'qr_scan' if event_type == 'QR_SCAN' else ['manual_tap','geofence'][number % 2], None if event_type == 'QR_SCAN' else 'tier1', None if event_type == 'QR_SCAN' else 25000 + number * 900, key('device', number % 12), at))
            for day in range(1, 15):
                at = today - timedelta(days=day)
                cursor.execute("INSERT INTO poi_density_hourly(poi_id,hour_bucket,visit_count) SELECT poi_id,DATE_FORMAT(occurred_at,'%%Y-%%m-%%d %%H:00:00'),COUNT(DISTINCT device_id) FROM analytics_events WHERE poi_id=%s AND occurred_at>=%s AND occurred_at<%s GROUP BY poi_id,DATE_FORMAT(occurred_at,'%%Y-%%m-%%d %%H:00:00') ON DUPLICATE KEY UPDATE visit_count=VALUES(visit_count)", (poi_id, at, at+timedelta(days=1)))
        for zone in CATALOG['zones']:
            for number in range(4):
                cursor.execute("INSERT IGNORE INTO analytics_events(client_event_id,event_type,zone_id,language_code,device_id,occurred_at) VALUES (%s,'PACK_DOWNLOAD',%s,'en',%s,%s)", (key('download', f'{zone["key"]}-{number}'), key('zone', zone['key']), key('device', number), today-timedelta(days=number+1)+timedelta(hours=4)))
        for number in range(12):
            cursor.execute('INSERT IGNORE INTO mobile_presence(installation_id,last_seen_at) VALUES (%s,%s)', (key('device', number), today-timedelta(hours=number+2)))


def validate():
    errors = []
    for place in CATALOG['places']:
        poi = database.fetch_one('pois', {'_id': key('poi', place['key'])})
        check = readiness(poi, ['en','vi'])
        if not check['ready']:
            errors.append({'poi': place['key'], 'issues': check['issues']})
        for locale in ['en', 'vi']:
            content = poi['content'][locale]
            if hashlib.sha256(asset_path(content['audio_url']).read_bytes()).hexdigest() != content['audio_sha256']:
                errors.append({'poi': place['key'], 'checksum': locale})
    for zone in CATALOG['zones']:
        latest = rows('SELECT id FROM offline_pack_releases WHERE zone_id=%s ORDER BY version DESC LIMIT 1', (key('zone', zone['key']),))[0]
        release = offline.release_record(latest['id'])
        if release['outdated']:
            errors.append({'pack': zone['key'], 'outdated': True})
        if not offline.artifact_is_valid(release['id'], 'common', release['common_sha256'], release['common_size_bytes']):
            errors.append({'pack': zone['key'], 'invalid_zip': 'common'})
        for part in release['languages']:
            if not offline.artifact_is_valid(release['id'], part['language_code'], part['sha256'], part['size_bytes']):
                errors.append({'pack': zone['key'], 'invalid_zip': part['language_code']})
    if errors:
        raise RuntimeError(encoded(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if not args.apply:
        print('Plan: 16 POIs, 4 zones, 32 vi/en scripts + real TTS, 8 tours, 4 offline releases, 496 synthetic events. Use --apply.')
        return
    for directory in (MEDIA_ROOT, AUDIO_DIR):
        if not directory.resolve().is_relative_to(ROOT):
            raise RuntimeError('Demo assets must stay inside Backend; check media configuration.')
    before = table_counts()
    original_backups = sorted(OUTPUT.glob('before-*.sql.gz')) if OUTPUT.exists() else []
    if original_backups:
        baseline = Counter()
        with gzip.open(original_backups[0], 'rt', encoding='utf-8') as saved:
            for line in saved:
                if line.startswith('INSERT INTO `'):
                    baseline[line.split('`')[1]] += 1
        before = {table: baseline[table] for table in before}
    backup_path = backup()
    print('BACKUP', backup_path, flush=True)
    actor_row = rows("SELECT id FROM users WHERE role_id='super_admin' AND status='ACTIVE' ORDER BY created_at LIMIT 1")
    if not actor_row:
        raise RuntimeError('An existing active Super Admin is needed for audited demo creation.')
    actor = database.fetch_one('users', {'_id': actor_row[0]['id']})
    seed_core(actor)
    print('CORE READY', flush=True)
    seed_audio(actor)
    seed_tours_packs(actor)
    seed_analytics()
    validate()
    after = table_counts()
    report = {'batch': BATCH, 'backup': backup_path, 'before': before, 'after': after,
              'added': {name: after[name]-before[name] for name in after},
              'poi_ids': [key('poi', p['key']) for p in CATALOG['places']],
              'zone_ids': [key('zone', z['key']) for z in CATALOG['zones']],
              'release_ids': [key('release-clean', z['key']) for z in CATALOG['zones']],
              'synthetic_device_ids': [key('device', n) for n in range(12)],
              'notes': ['Analytics are synthetic, not real visitors.', 'Images are labelled demo illustrations, not photographs.', 'Coordinates are approximate demonstration points.', 'New accounts cannot sign in: pending activation or deactivated; no emails sent.', 'Sessions, OTP challenges and existing permissions/settings were not fabricated.']}
    (OUTPUT / 'report.json').write_text(encoded(report), encoding='utf-8')
    print('VALIDATED', encoded(report['added']), flush=True)


if __name__ == '__main__':
    main()
