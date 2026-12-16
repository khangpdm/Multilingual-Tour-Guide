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
    def test_network_failure_and_cooldown_use_fallback(self):
        for code in ('GEOCODING_NETWORK', 'GEOCODING_PROVIDER', 'GEOCODING_COOLDOWN'):
            result = {'features': [], 'provider': 'photon'}
            with patch.dict(geo.settings, {'PHOTON_ENABLED': 'true'}), patch.object(geo, 'fetch_provider', side_effect=[HTTPException(503, {'code': code}), result]) as fetch:
                self.assertEqual(geo.fetch_with_fallback('reverse', {'lat': '10', 'lon': '106'}), result)
                self.assertEqual(fetch.call_args.kwargs, {'provider': 'photon'})

    def test_disabled_or_busy_does_not_switch_provider(self):
        for code in ('GEOCODING_DISABLED', 'GEOCODING_BUSY'):
            with patch.object(geo, 'fetch_provider', side_effect=HTTPException(503, {'code': code})) as fetch:
                with self.assertRaises(HTTPException):
                    geo.fetch_with_fallback('reverse', {})
                fetch.assert_called_once()

    def test_photon_normalizes_vietnam_address_and_filters_foreign_results(self):
        item = {'geometry': {'coordinates': [106.7056785, 10.7879816]}, 'properties': {'countrycode': 'VN', 'city': 'Thành phố Hồ Chí Minh', 'district': 'Sài Gòn', 'street': 'Nguyễn Bỉnh Khiêm'}}
        result = geo.photon_features({'features': [item]})
        self.assertEqual(result['features'][0]['properties']['context']['locality']['name'], 'Sài Gòn')
        self.assertEqual(result['features'][0]['properties']['detail'], 'Nguyễn Bỉnh Khiêm')
        item['properties']['countrycode'] = 'US'
        self.assertEqual(geo.photon_features({'features': [item]})['features'], [])

    def test_street_detail_excludes_administrative_names(self):
        sample = {**SAMPLE, 'address': {**SAMPLE['address'], 'house_number': '2', 'road': 'Đường Nguyễn Bỉnh Khiêm'}}
        self.assertEqual(geo.features(sample)['features'][0]['properties']['detail'], '2 Đường Nguyễn Bỉnh Khiêm')
        self.assertEqual(geo.features(SAMPLE)['features'][0]['properties']['detail'], '')

    def test_transient_network_error_retries_and_returns_address(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(SAMPLE).encode()
        with patch.object(geo.urllib.request, 'urlopen', side_effect=[TimeoutError(), response]) as request, patch.object(geo.time, 'sleep') as sleep:
            result = geo.read_provider(urllib.request.Request('https://example.test/reverse'))
        self.assertEqual(result['features'][0]['properties']['context']['locality']['name'], 'Phường Sài Gòn')
        self.assertEqual(request.call_count, 2)
        sleep.assert_called_once_with(1.1)

    def test_persistent_network_error_stops_after_one_retry(self):
        with patch.object(geo.urllib.request, 'urlopen', side_effect=TimeoutError()) as request, patch.object(geo.time, 'sleep'):
            with self.assertRaises(TimeoutError):
                geo.read_provider(urllib.request.Request('https://example.test/reverse'))
        self.assertEqual(request.call_count, 2)

    def test_http_rate_limit_is_not_retried(self):
        error = urllib.error.HTTPError('https://example.test', 429, 'limited', {}, None)
        with patch.object(geo.urllib.request, 'urlopen', side_effect=error) as request, patch.object(geo.time, 'sleep') as sleep:
            with self.assertRaises(urllib.error.HTTPError):
                geo.read_provider(urllib.request.Request('https://example.test/reverse'))
        request.assert_called_once()
        sleep.assert_not_called()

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
        self.enterContext(patch.dict(geo.settings, {'PHOTON_ENABLED': 'false'}))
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
