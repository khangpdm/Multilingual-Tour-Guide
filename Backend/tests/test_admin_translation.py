import unittest
import json
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.modules.pois import routes
from app.services import admin_translation as translation


class TranslationTests(unittest.TestCase):
    def setUp(self):
        translation.translate_script.cache_clear()
        translation.translate_chunk.cache_clear()
        self.poi = {'content_version': 2, 'content': {'en': {'text': 'Welcome to the museum.'}}}
        app = FastAPI()
        app.include_router(routes.router)
        route = next(route for route in routes.router.routes if route.path.endswith('/translate'))
        app.dependency_overrides[route.dependant.dependencies[-1].call] = lambda: {'user_id': 'editor'}
        self.client = TestClient(app)
        self.record = self.enterContext(patch.object(routes, 'get_record', return_value=self.poi))
        self.db = self.enterContext(patch.object(routes, 'database'))
        self.db.fetch_one.return_value = {'code': 'vi', 'is_active': True}
        self.provider = self.enterContext(patch.object(routes, 'translate_script', return_value='Chào mừng đến bảo tàng.'))

    def request(self, locale='vi', headers=None):
        return self.client.post(f'/admin/pois/sample/content/{locale}/translate', headers=headers or {'If-Match': '2'})

    def test_preview_uses_saved_english_without_writing_or_enqueuing(self):
        response = self.request()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['source_version'], 2)
        self.provider.assert_called_once_with('Welcome to the museum.', 'vi')
        self.db.update_record.assert_not_called()
        self.db.insert_record.assert_not_called()

    def test_invalid_language_source_and_version_do_not_call_provider(self):
        self.assertEqual(self.request('en').status_code, 422)
        self.assertEqual(self.request(headers={'If-Match': '1'}).status_code, 409)
        self.assertEqual(self.client.post('/admin/pois/sample/content/vi/translate').status_code, 428)
        self.db.fetch_one.return_value = None
        self.assertEqual(self.request().status_code, 422)
        self.db.fetch_one.return_value = {'code': 'vi'}
        self.poi['content']['en']['text'] = ' '
        self.assertEqual(self.request().status_code, 422)
        self.provider.assert_not_called()

    def test_concurrent_source_change_rejects_stale_result(self):
        self.record.side_effect = [self.poi, {**self.poi, 'content_version': 3}]
        self.assertEqual(self.request().status_code, 409)

    def test_provider_cache_timeout_and_long_script(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps({'responseStatus': 200, 'responseData': {'translatedText': 'Bản dịch'}}).encode()
        with patch.object(translation.urllib.request, 'urlopen', return_value=response) as request:
            source = 'Welcome. ' * 550
            result = translation.translate_script(source, 'vi')
            self.assertEqual(len(result.splitlines()), len(list(translation.script_chunks(source))))
            count = request.call_count
            self.assertGreater(count, 0)
            self.assertEqual(request.call_args.kwargs['timeout'], 8)
            self.assertEqual(translation.translate_script(source, 'vi'), result)
            self.assertEqual(request.call_count, count)

    def test_unicode_chunks_fit_provider_byte_limit(self):
        text = 'Museum – café. ' * 400
        chunks = list(translation.script_chunks(text))
        self.assertTrue(all(len(chunk.encode('utf-8')) <= 450 for chunk in chunks))
        self.assertEqual(''.join(chunks).replace(' ', ''), text.replace(' ', ''))

    def test_quota_message_is_never_returned_as_translation(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps({'responseStatus': 429, 'quotaFinished': True, 'responseData': {'translatedText': 'LIMIT EXCEEDED'}}).encode()
        with patch.object(translation.urllib.request, 'urlopen', return_value=response):
            with self.assertRaises(Exception) as error:
                translation.translate_script('Welcome.', 'vi')
            self.assertEqual(error.exception.detail['code'], 'TRANSLATION_QUOTA')

    def test_provider_failure_is_retryable_and_not_cached(self):
        with patch.object(translation.urllib.request, 'urlopen', side_effect=TimeoutError()) as request:
            for _ in range(2):
                with self.assertRaises(Exception) as error:
                    translation.translate_script('Welcome.', 'vi')
                self.assertEqual(error.exception.status_code, 503)
            self.assertEqual(request.call_count, 2)


if __name__ == '__main__':
    unittest.main()
