"""User-triggered Nominatim lookups with a database-wide cache and rate gate."""
import hashlib
import json
import logging
import math
import re
import time
import urllib.error
import urllib.parse
import urllib.request

from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.config import settings
from app.core.security import require
from app.core.utils import fail
from app.db.connection import database

router = APIRouter()
BASE_URL = (settings.get('NOMINATIM_BASE_URL') or 'https://nominatim.openstreetmap.org').rstrip('/')
USER_AGENT = settings.get('NOMINATIM_USER_AGENT') or 'MultilingualTourGuide/1.0 (+https://github.com/khangpdm/Multilingual-Tour-Guide)'
ATTRIBUTION = '© OpenStreetMap contributors · ODbL'
logger = logging.getLogger(__name__)


def read_provider(request, normalize=None):
    attempts = 1 if normalize is photon_features else 2
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(request, timeout=6 if normalize is photon_features else 8) as response:
                raw = response.read(1048577)
                if len(raw) > 1048576:
                    raise ValueError('Oversize geocoding response')
                return (normalize or features)(json.loads(raw))
        except urllib.error.HTTPError:
            raise
        except OSError:
            if attempt == attempts - 1:
                raise
            # Called while holding the shared rate lock; space out the retry too.
            time.sleep(1.1)


def features(payload):
    items = payload if isinstance(payload, list) else [payload]
    result = []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('Invalid geocoding result')
        address = item.get('address', {})
        if address.get('country_code') != 'vn':
            continue
        try:
            lat, lng = float(item['lat']), float(item['lon'])
            if not math.isfinite(lat) or not math.isfinite(lng) or not -90 <= lat <= 90 or not -180 <= lng <= 180:
                continue
        except (KeyError, TypeError, ValueError):
            continue
        province = address.get('state') or address.get('city')
        # District/county and neighbourhood are deliberately excluded. Require an
        # explicit administrative prefix even for suburb/quarter/village fields.
        wards = {address[key].strip() for key in ('suburb', 'quarter', 'village', 'municipality')
                 if isinstance(address.get(key), str) and re.match(r'^(phường|xã|đặc khu)\s+', address[key].strip(), re.I)}
        ward = next(iter(wards)) if len(wards) == 1 else None
        result.append({'id': str(item.get('place_id', '')), 'geometry': {'coordinates': [lng, lat]},
                       'properties': {'name': item.get('name', ''), 'full_address': item.get('display_name', ''),
                                      'detail': ' '.join(str(address.get(key) or '').strip() for key in ('house_number', 'road')).strip(),
                                      'context': {'region': {'name': province}, 'locality': {'name': ward}}}})
    return {'features': result, 'attribution': ATTRIBUTION}


def photon_features(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get('features'), list):
        raise ValueError('Invalid Photon result')
    result = []
    for item in payload['features']:
        properties = item.get('properties') or {}
        coordinates = (item.get('geometry') or {}).get('coordinates')
        if str(properties.get('countrycode', '')).lower() != 'vn':
            continue
        if not isinstance(coordinates, list) or len(coordinates) != 2:
            continue
        lng, lat = coordinates
        if not all(isinstance(value, (int, float)) and math.isfinite(value) for value in coordinates) or not -90 <= lat <= 90 or not -180 <= lng <= 180:
            continue
        province = properties.get('state') or properties.get('city')
        detail = ' '.join(str(properties.get(key) or '').strip() for key in ('housenumber', 'street')).strip()
        # Photon omits administrative prefixes; the client must match the
        # district name exactly and uniquely against the current province catalog.
        ward = properties.get('district')
        full_address = ', '.join(str(value) for value in (properties.get('name'), detail, ward, province) if value)
        result.append({'id': f"photon-{properties.get('osm_type', '')}-{properties.get('osm_id', '')}",
                       'geometry': {'coordinates': coordinates}, 'properties': {
                           'name': properties.get('name', ''), 'detail': detail, 'full_address': full_address,
                           'provider': 'photon', 'context': {'region': {'name': province}, 'locality': {'name': ward}}}})
    return {'features': result, 'attribution': ATTRIBUTION, 'provider': 'photon'}


def fetch_with_fallback(direction, params):
    try:
        return fetch_provider(direction, params)
    except HTTPException as error:
        code = error.detail.get('code') if isinstance(error.detail, dict) else None
        if code not in {'GEOCODING_NETWORK', 'GEOCODING_PROVIDER', 'GEOCODING_COOLDOWN'} or settings.get('PHOTON_ENABLED', 'true').lower() not in {'true', '1'}:
            raise
        return fetch_provider(direction, params, provider='photon')


def fetch_provider(direction, params, provider='nominatim'):
    if settings.get('NOMINATIM_ENABLED', 'true').lower() not in {'true', '1'}:
        fail(503, 'GEOCODING_DISABLED', 'Tra cứu địa chỉ đang tắt. Vui lòng chọn thủ công.')
    base_url = (settings.get('PHOTON_BASE_URL') or 'https://photon.komoot.io').rstrip('/') if provider == 'photon' else BASE_URL
    if not base_url.startswith('https://'):
        fail(503, 'GEOCODING_CONFIG', 'Dịch vụ địa chỉ chưa được cấu hình HTTPS.')
    if provider == 'photon':
        path = 'reverse' if direction == 'reverse' else 'api'
        arguments = {'lat': params['lat'], 'lon': params['lon'], 'limit': 1} if direction == 'reverse' else {'q': params['q'], 'limit': 5, 'countrycode': 'VN'}
    else:
        path = direction
        arguments = {**params, 'format': 'jsonv2', 'addressdetails': 1, 'accept-language': 'vi'}
    query = urllib.parse.urlencode(arguments)
    key = hashlib.sha256(f'v3:{provider}:{base_url}/{path}?{query}'.encode()).hexdigest()
    gate = f'{provider}-rate-gate'
    lock = ('tour-geocoding-' if provider == 'nominatim' else 'tour-photon-') + hashlib.sha256(database.name.encode()).hexdigest()[:32]
    with database.connection() as connection, connection.cursor() as cursor:
        def cached():
            cursor.execute('SELECT payload FROM admin_geocoding_cache WHERE cache_key=%s AND expires_at>UTC_TIMESTAMP(3)', (key,))
            row = cursor.fetchone()
            return json.loads(row['payload']) if row and isinstance(row['payload'], str) else row['payload'] if row else None

        hit = cached()
        if hit is not None:
            return hit
        # MySQL named locks coordinate all workers and instances sharing this DB.
        cursor.execute('SELECT GET_LOCK(%s, 0) AS acquired', (lock,))
        if cursor.fetchone()['acquired'] != 1:
            fail(429, 'GEOCODING_BUSY', 'Đang có lượt tra cứu khác. Vui lòng chờ vài giây rồi chọn lại vị trí.')
        try:
            hit = cached()
            if hit is not None:
                return hit
            cursor.execute('SELECT payload FROM admin_geocoding_cache WHERE cache_key=%s', (gate,))
            row = cursor.fetchone()
            state = json.loads(row['payload']) if row and isinstance(row['payload'], str) else row['payload'] if row else {}
            cursor.execute('SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP(3)) AS now_seconds')
            now = float(cursor.fetchone()['now_seconds'])
            delay = float(state.get('next_at', 0)) - now
            if delay > 1.1:
                fail(429, 'GEOCODING_COOLDOWN', 'Dịch vụ địa chỉ đang tạm giới hạn. Hãy thử lại sau hoặc chọn thủ công.')
            if delay > 0:
                time.sleep(delay)

            def cooldown(seconds):
                cursor.execute("INSERT INTO admin_geocoding_cache(cache_key,payload,expires_at) VALUES (%s,JSON_OBJECT('next_at',UNIX_TIMESTAMP(UTC_TIMESTAMP(3))+%s),'2100-01-01') ON DUPLICATE KEY UPDATE payload=VALUES(payload)", (gate, seconds))

            cooldown(1.1)
            request = urllib.request.Request(f'{base_url}/{path}?{query}', headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'})
            try:
                result = read_provider(request, photon_features) if provider == 'photon' else read_provider(request)
                cooldown(1.1)
            except urllib.error.HTTPError as error:
                if direction == 'reverse' and error.code == 404:
                    result = features([])
                else:
                    retry_after = error.headers.get('Retry-After', '60')
                    cooldown(max(60, min(3600, int(retry_after))) if retry_after.isdigit() else 60)
                    fail(503, 'GEOCODING_PROVIDER', 'Dịch vụ địa chỉ chưa khả dụng. Vui lòng thử lại sau hoặc chọn thủ công.')
            except (OSError, ValueError, TypeError, AttributeError) as error:
                logger.warning('%s lookup failed (%s): %s', provider, type(error).__name__, error)
                cooldown(10)
                fail(503, 'GEOCODING_NETWORK', 'Không kết nối được dịch vụ địa chỉ. Vui lòng chọn thủ công.')
            cursor.execute('DELETE FROM admin_geocoding_cache WHERE expires_at<=UTC_TIMESTAMP(3)')
            cursor.execute('INSERT INTO admin_geocoding_cache(cache_key,payload,expires_at) VALUES (%s,%s,UTC_TIMESTAMP(3)+INTERVAL 7 DAY) ON DUPLICATE KEY UPDATE payload=VALUES(payload),expires_at=VALUES(expires_at)', (key, json.dumps(result)))
            return result
        finally:
            cursor.execute('SELECT RELEASE_LOCK(%s)', (lock,))


@router.get('/admin/geocoding/reverse')
def reverse(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180), user=Depends(require('poi.view'))):
    return fetch_with_fallback('reverse', {'lat': f'{lat:.6f}', 'lon': f'{lng:.6f}', 'zoom': 18})


@router.get('/admin/geocoding/search')
def search(q: str = Query(min_length=2, max_length=200), user=Depends(require('poi.view'))):
    query = ' '.join(q.split())
    if len(query) < 2:
        fail(422, 'GEOCODING_QUERY', 'Nhập ít nhất 2 ký tự để tìm địa chỉ.')
    return fetch_with_fallback('search', {'q': query, 'countrycodes': 'vn', 'limit': 5})
