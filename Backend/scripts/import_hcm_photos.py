"""Import the user's ordered landmark photos into managed storage."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import urllib.request

from PIL import Image, ImageDraw
from seed_hcm_demo import CATALOG, OUTPUT, MEDIA_ROOT, backup, database, key, rows, update_record, offline, audit
from app.modules.media.storage import checked_image, asset_path, IMAGE_LIMIT

SOURCES = json.loads(Path(__file__).with_name('hcm_photo_sources.json').read_text(encoding='utf-8'))
MANIFEST = OUTPUT / 'photos.json'


def download():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    previous = json.loads(MANIFEST.read_text(encoding='utf-8')) if MANIFEST.exists() else {}
    def fetch(item):
        name, url = item
        try:
            cached = previous.get(name)
            if cached and cached.get('source') == url and cached.get('asset'):
                asset_path(cached['asset'])
                return name, cached
            request = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'image/*'})
            with urllib.request.urlopen(request, timeout=40) as response:
                data = checked_image(response.read(IMAGE_LIMIT + 1))
            digest = hashlib.sha256(data).hexdigest()
            target = MEDIA_ROOT / (digest[:32] + '.jpg')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            print('DOWNLOADED', name, len(data), flush=True)
            return name, {'source': url, 'asset': '/admin/assets/' + target.name, 'sha256': digest}
        except Exception as error:
            print('FAILED', name, str(error), flush=True)
            return name, {'source': url, 'error': str(error)}
    with ThreadPoolExecutor(max_workers=4) as pool:
        result = dict(pool.map(fetch, SOURCES.items()))
    MANIFEST.write_text(json.dumps(result, indent=2), encoding='utf-8')
    sheet = Image.new('RGB', (1000, 6 * 190), 'white')
    draw = ImageDraw.Draw(sheet)
    for i, (name, item) in enumerate(result.items()):
        x, y = (i % 3) * 333, (i // 3) * 190
        if item.get('asset'):
            with Image.open(asset_path(item['asset'])) as image:
                image.thumbnail((325, 158))
                sheet.paste(image, (x, y))
        draw.text((x + 4, y + 163), f'{i+1}. {name}', fill='black')
    sheet.save(OUTPUT / 'photo-sheet.jpg')
    print('DOWNLOAD RESULT', sum('asset' in v for v in result.values()), '/', len(SOURCES), flush=True)


def apply():
    photos = json.loads(MANIFEST.read_text(encoding='utf-8'))
    assert all(photos.get(name, {}).get('asset') for name in SOURCES), 'Resolve failed downloads first'
    print('BACKUP', backup(), flush=True)
    actor_id = rows("SELECT id FROM users WHERE role_id='super_admin' AND status='ACTIVE' ORDER BY created_at LIMIT 1")[0]['id']
    actor = database.fetch_one('users', {'_id': actor_id})
    with database.transaction():
        for name, item in photos.items():
            poi_id = key('poi-archived' if name in ['turtle-lake', 'book-street'] else 'poi', name)
            asset_path(item['asset'])
            poi = database.fetch_one('pois', {'_id': poi_id})
            assert poi, name
            if poi.get('cover_image') != item['asset'] or poi.get('images') != [item['asset']]:
                update_record('pois', poi_id, {'cover_image': item['asset'], 'images': [item['asset']]}, actor, 'poi.update')
                rows('UPDATE poi SET cover_image=%s WHERE id=%s', (item['asset'], poi_id))
        for zone in CATALOG['zones']:
            first = next(p for p in CATALOG['places'] if p['zone'] == zone['key'])
            update_record('zones', key('zone', zone['key']), {'cover_image': photos[first['key']]['asset']}, actor, 'zone.update')
    for index, zone in enumerate(CATALOG['zones']):
        zone_id = key('zone', zone['key'])
        release_id = key('release-photos', zone['key'])
        if not rows('SELECT id FROM offline_pack_releases WHERE id=%s', (release_id,)):
            version = rows('SELECT COALESCE(MAX(version),0)+1 AS n FROM offline_pack_releases WHERE zone_id=%s', (zone_id,))[0]['n']
            rows("INSERT INTO offline_pack_releases(id,zone_id,version,status,created_by) VALUES (%s,%s,%s,'building',%s)", (release_id, zone_id, version, actor_id))
            audit(actor, 'offline_pack.release.create', release_id, None, {'zone_id': zone_id, 'version': version})
        release = offline.release_record(release_id)
        if release['status'] in ['building', 'failed']:
            offline.build_common_endpoint(release_id, actor)
        for locale in ['en', 'vi']:
            release = offline.release_record(release_id)
            if not any(p['language_code'] == locale and p['status'] == 'ready' for p in release['languages']):
                offline.build_language_endpoint(release_id, locale, actor)
        if index < 2:
            offline.publish_prd_release_endpoint(release_id, actor)
        release = offline.release_record(release_id)
        assert not release['outdated']
        for part, checksum, size in [('common', release['common_sha256'], release['common_size_bytes'])] + [(p['language_code'], p['sha256'], p['size_bytes']) for p in release['languages']]:
            assert offline.artifact_is_valid(release_id, part, checksum, size)
        print('PACK VALID', zone['key'], release['version'], release['status'], flush=True)
    print('APPLIED 18 PHOTOS', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    apply() if args.apply else download()
