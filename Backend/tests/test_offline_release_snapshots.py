import unittest
from contextlib import nullcontext
from copy import deepcopy
from unittest.mock import MagicMock, patch

from fastapi import HTTPException

from app.modules.offline import routes


class OfflineReleaseSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.release = {
            'id': 'release', 'zone_id': 'zone', 'version': 6, 'status': 'ready',
            'common_sha256': 'zip', 'common_size_bytes': 10, 'source_hash': 'common',
            'audio_fallback_counts': None,
        }
        self.shards = [{'language_code': 'en', 'status': 'ready', 'source_hash': 'english',
                        'sha256': 'audio-zip', 'size_bytes': 10}]
        self.common = self.enterContext(patch.object(routes, 'snapshot_common', return_value={
            'zone': {}, 'pois': [], 'common': [], 'assets': {}, 'source_hash': 'common'}))
        self.language = self.enterContext(patch.object(routes, 'snapshot_language', return_value={
            'zone': {}, 'content': [], 'assets': {}, 'audio_urls': [], 'source_hash': 'english', 'poi_count': 1}))

    def record(self):
        with patch.object(routes, 'query', side_effect=[deepcopy(self.release), deepcopy(self.shards)]):
            return routes.release_record('release')

    def test_current_dictionary_snapshots_are_not_outdated(self):
        result = self.record()
        self.assertFalse(result['outdated'])
        self.assertFalse(result['languages'][0]['outdated'])

    def test_changed_common_or_language_is_outdated(self):
        self.common.return_value['source_hash'] = 'changed'
        self.assertTrue(self.record()['outdated'])
        self.common.return_value['source_hash'] = 'common'
        self.language.return_value['source_hash'] = 'changed'
        result = self.record()
        self.assertTrue(result['outdated'])
        self.assertTrue(result['languages'][0]['outdated'])

    def test_publish_checks_dictionary_hashes_and_rejects_stale_sources(self):
        db = MagicMock()
        db.transaction.side_effect = nullcontext
        record = {**self.release, 'languages': self.shards}
        with patch.object(routes, 'database', db), patch.object(routes, 'release_record', return_value=record), patch.object(routes, 'artifact_is_valid', return_value=True), patch.object(routes, 'audit'):
            routes.publish_prd_release_endpoint('release', user={'user_id': 'tester'})
            self.common.return_value['source_hash'] = 'changed'
            with self.assertRaises(HTTPException) as caught:
                routes.publish_prd_release_endpoint('release', user={'user_id': 'tester'})
            self.assertEqual(caught.exception.detail['code'], 'STALE_PACK')
            self.common.return_value['source_hash'] = 'common'
            self.language.return_value['source_hash'] = 'changed'
            with self.assertRaises(HTTPException) as caught:
                routes.publish_prd_release_endpoint('release', user={'user_id': 'tester'})
            self.assertEqual(caught.exception.detail['code'], 'STALE_PACK')


if __name__ == '__main__':
    unittest.main()
