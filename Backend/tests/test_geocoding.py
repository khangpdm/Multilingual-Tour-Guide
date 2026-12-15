import json
import os
import unittest
import urllib.error
from contextlib import nullcontext
from unittest.mock import MagicMock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.modules.system import geocoding as geo


SAMPLE = {'place_id': 123, 'lat': '10.780369', 'lon': '106.699167', 'display_name': 'Sample address',
          'address': {'city': 'Thành phố Hồ Chí Minh', 'suburb': 'Phường Sài Gòn', 'neighbourhood': 'Khu phố 3', 'country_code': 'vn'}}


class GeocodingTests(unittest.TestCase):
    def test_current_ward_is_extracted_from_suburb(self):
        result = geo.features(SAMPLE)
        context = result['features'][0]['properties']['context']
        self.assertEqual(context['region']['name'], 'Thành phố Hồ Chí Minh')
        self.assertEqual(context['locality']['name'], 'Phường Sài Gòn')
        self.assertIn('OpenStreetMap', result['attribution'])

    def test_district_neighbourhood_and_ambiguous_wards_are_not_used(self):
        for address in [
            {'city_district': 'Phường Sài Gòn', 'neighbourhood': 'Phường Sài Gòn'},
            {'suburb': 'Quận 1'},
            {'suburb': 'Phường Sài Gòn', 'quarter': 'Phường Bến Thành'},
        ]:
            result = geo.features({**SAMPLE, 'address': {'country_code': 'vn', **address}})
            self.assertIsNone(result['features'][0]['properties']['context']['locality']['name'])

    def test_special_zone_and_outside_vietnam(self):
        result = geo.features({**SAMPLE, 'address': {'country_code': 'vn', 'municipality': 'Đặc khu Côn Đảo'}})
        self.assertEqual(result['features'][0]['properties']['context']['locality']['name'], 'Đặc khu Côn Đảo')
        self.assertEqual(geo.features({**SAMPLE, 'address': {'country_code': 'us'}})['features'], [])
        self.assertEqual(geo.features([])['features'], [])

    def test_routes_require_permission_and_validate_inputs(self):
        app = FastAPI()
        app.include_router(geo.router)
        for route in geo.router.routes:
            self.assertTrue(route.dependant.dependencies)
            app.dependency_overrides[route.dependant.dependencies[0].call] = lambda: {}
        client = TestClient(app)
        with patch.object(geo, 'fetch_provider') as upstream:
            for url in ['/admin/geocoding/reverse?lat=91&lng=0', '/admin/geocoding/reverse?lat=nan&lng=0', '/admin/geocoding/search?q=x']:
                self.assertEqual(client.get(url).status_code, 422)
            upstream.assert_not_called()

    def test_cache_hit_does_not_call_provider_or_acquire_gate(self):
        db = MagicMock()
        db.name = 'geocoding-test'
        cursor = db.connection.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {'payload': json.dumps(geo.features(SAMPLE))}
        with patch.object(geo, 'database', db), patch.object(geo.urllib.request, 'urlopen') as request:
            self.assertEqual(geo.reverse(10.780369, 106.699167, user={}), geo.features(SAMPLE))
            request.assert_not_called()
        self.assertEqual(cursor.execute.call_count, 1)


@unittest.skipUnless(os.getenv('RUN_MYSQL_TESTS') == '1', 'Opt in to isolated MySQL cache tests')
class GeocodingCacheTests(unittest.TestCase):
    def setUp(self):
        from app.db.connection import database
        self.connection = database._connect()
        self.addCleanup(self.connection.close)
        with self.connection.cursor() as cursor:
            cursor.execute('CREATE TEMPORARY TABLE admin_geocoding_cache(cache_key VARCHAR(64) PRIMARY KEY,payload JSON NOT NULL,expires_at DATETIME(3) NOT NULL)')
        db = MagicMock(name='isolated')
        db.name = 'geocoding-test'
        db.connection.side_effect = lambda: nullcontext(self.connection)
        self.enterContext(patch.object(geo, 'database', db))
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(SAMPLE).encode()
        self.request = self.enterContext(patch.object(geo.urllib.request, 'urlopen', return_value=response))
        self.sleep = self.enterContext(patch.object(geo.time, 'sleep'))

    def test_cache_and_shared_rate_gate(self):
        first = geo.reverse(10.780369, 106.699167, user={})
        self.assertEqual(geo.reverse(10.780369, 106.699167, user={}), first)
        self.assertEqual(self.request.call_count, 1)
        geo.reverse(10.780370, 106.699167, user={})
        self.assertEqual(self.request.call_count, 2)
        delay = self.sleep.call_args.args[0]
        self.assertGreater(delay, 0)
        self.assertLessEqual(delay, 1.1)
        request = self.request.call_args.args[0]
        self.assertIn('MultilingualTourGuide', request.get_header('User-agent'))
        self.assertNotIn('access_token', request.full_url)

    def test_http_limit_persists_cooldown_and_releases_lock(self):
        self.request.side_effect = urllib.error.HTTPError('https://example.test', 429, 'limited', {'Retry-After': '120'}, None)
        with self.assertRaises(HTTPException) as error:
            geo.reverse(10, 106, user={})
        self.assertEqual(error.exception.status_code, 503)
        with self.assertRaises(HTTPException) as error:
            geo.reverse(11, 106, user={})
        self.assertEqual(error.exception.status_code, 429)
        self.assertEqual(self.request.call_count, 1)
        with self.connection.cursor() as cursor:
            cursor.execute('SELECT IS_USED_LOCK(%s) AS owner', ('tour-geocoding-' + geo.hashlib.sha256(b'geocoding-test').hexdigest()[:32],))
            self.assertIsNone(cursor.fetchone()['owner'])

    def test_empty_reverse_is_cached(self):
        self.request.side_effect = urllib.error.HTTPError('https://example.test', 404, 'missing', {}, None)
        self.assertEqual(geo.reverse(0, 0, user={})['features'], [])
        self.assertEqual(geo.reverse(0, 0, user={})['features'], [])
        self.assertEqual(self.request.call_count, 1)

    def test_network_error_releases_lock_and_backs_off(self):
        self.request.side_effect = TimeoutError()
        with self.assertRaises(HTTPException) as error:
            geo.reverse(10, 106, user={})
        self.assertEqual(error.exception.detail['code'], 'GEOCODING_NETWORK')
        with self.assertRaises(HTTPException) as error:
            geo.reverse(10, 106, user={})
        self.assertEqual(error.exception.detail['code'], 'GEOCODING_COOLDOWN')


if __name__ == '__main__':
    unittest.main()
