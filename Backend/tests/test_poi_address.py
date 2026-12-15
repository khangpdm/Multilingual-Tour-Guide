import copy
import json
import os
from pathlib import Path
import re
import unittest
from unittest.mock import MagicMock, patch

from fastapi import BackgroundTasks
from pydantic import ValidationError
from app.modules.pois import routes
from app.modules.pois.schemas import AdministrativeAddress, PoiPatch
from app.db.mysql_store import Collection


ADDRESS = dict(province_code='79', province_name='Thành phố Hồ Chí Minh', ward_code='26734', ward_name='Phường Bến Thành', detail='12 Example Street')


class PoiAddressTests(unittest.TestCase):
    def test_address_column_is_inside_each_create_statement(self):
        for name in ('admin_mysql.sql', 'voice_travel.sql'):
            schema = (Path(__file__).resolve().parents[1] / 'app' / 'db' / name).read_text(encoding='utf-8')
            statement = re.search(r'CREATE TABLE(?: IF NOT EXISTS)? poi \(.*?;', schema, re.S).group()
            self.assertIn('administrative_address JSON NULL', statement, name)

    @unittest.skipUnless(os.getenv('RUN_MYSQL_TESTS') == '1', 'Opt in to MySQL SQL parsing checks')
    def test_mysql_parses_fresh_install_schema_without_executing_it(self):
        from app.db.connection import database
        with database.connection() as connection, connection.cursor() as cursor:
            for name in ('admin_mysql.sql', 'voice_travel.sql'):
                schema = (Path(__file__).resolve().parents[1] / 'app' / 'db' / name).read_text(encoding='utf-8')
                statement = re.search(r'CREATE TABLE(?: IF NOT EXISTS)? poi \(.*?;', schema, re.S).group()
                cursor.execute('PREPARE poi_address_schema_check FROM %s', (statement,))
                cursor.execute('DEALLOCATE PREPARE poi_address_schema_check')

    def test_address_validation_and_display(self):
        value = AdministrativeAddress(**ADDRESS)
        self.assertEqual(value.model_dump(), ADDRESS)
        self.assertEqual(value.display(), '12 Example Street, Phường Bến Thành, Thành phố Hồ Chí Minh')
        for changes in [dict(province_code=None), dict(ward_name=None), dict(province_code='invalid'), dict(detail='a' * 500)]:
            with self.assertRaises(ValidationError):
                AdministrativeAddress(**{**ADDRESS, **changes})

    def test_explicit_save_preserves_content_and_legacy_edits(self):
        original = dict(poi_id='poi', category='heritage', zone_id='zone', location={'coordinates': [106.69, 10.77]},
                        geofence_radius_m=30, priority=0, content={'en': {'name': 'Existing name', 'address': 'Legacy address', 'text': 'Keep this script', 'description': 'Keep description', 'audio_url': '/assets/sound.mp3'}})
        database = MagicMock()
        with patch.object(routes, 'database', database), patch.object(routes, 'editable_poi', return_value=original), patch.object(routes, 'validate_zone'), patch.object(routes, 'enqueue', return_value=[]), patch.object(routes, 'poi_public', side_effect=lambda item: item), patch.object(routes, 'update_record', return_value=original) as update:
            routes.edit_poi('poi', PoiPatch(priority=2), BackgroundTasks(), version=1, user={'user_id': 'admin'})
            self.assertNotIn('content.en', update.call_args.args[2])
            routes.edit_poi('poi', PoiPatch(administrative_address=ADDRESS), BackgroundTasks(), version=1, user={'user_id': 'admin'})
            changes = update.call_args.args[2]
            self.assertEqual(changes['administrative_address'], ADDRESS)
            expected = {**original['content']['en'], 'address': AdministrativeAddress(**ADDRESS).display()}
            self.assertEqual(changes['content.en'], expected)

    def test_mysql_persists_and_reopens_codes(self):
        database = MagicMock()
        cursor = database.connection.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
        doc = dict(_id='poi', zone_id='zone', category='heritage', location={'coordinates': [106.69, 10.77]}, geofence_radius_m=30,
                   content_version=2, last_modified_by='admin', administrative_address=copy.deepcopy(ADDRESS))
        store = Collection(database, 'pois')
        with patch.object(store, 'find_one', return_value=doc):
            store.update_one({'_id': 'poi'}, {'$set': {}})
        writes = [call.args for call in cursor.execute.call_args_list if 'administrative_address=%s' in call.args[0]]
        self.assertEqual(json.loads(writes[0][1][2]), ADDRESS)
        cursor.fetchall.side_effect = [[dict(_id='poi', images='[]', lng=106.69, lat=10.77, administrative_address=json.dumps(ADDRESS))], []]
        reopened = store._all()[0]
        self.assertEqual(reopened['administrative_address'], ADDRESS)


if __name__ == '__main__':
    unittest.main()
