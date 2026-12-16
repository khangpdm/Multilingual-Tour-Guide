"""Add two archived HCMC locations for archive/restore presentation."""
from datetime import datetime, timedelta, timezone
from seed_hcm_demo import backup, database, key, illustration, audit, rows


def main():
    print('BACKUP', backup(), flush=True)
    actor_id = rows("SELECT id FROM users WHERE role_id='super_admin' AND status='ACTIVE' ORDER BY created_at LIMIT 1")[0]['id']
    actor = database.fetch_one('users', {'_id': actor_id})
    places = [
        {'key': 'turtle-lake', 'zone': 'museums', 'vi': 'Hồ Con Rùa', 'en': 'Turtle Lake', 'lat': 10.7825, 'lng': 106.6958, 'category': 'park',
         'address': 'Công trường Quốc tế, TP. Hồ Chí Minh',
         'vi_text': 'Hồ Con Rùa là không gian công cộng tại Công trường Quốc tế. Khu vực xung quanh có nhiều quán cà phê và là điểm dừng chân quen thuộc ở trung tâm thành phố.',
         'en_text': 'Turtle Lake is a public space at International Square. Nearby cafes and shaded streets make it a familiar stop in central Ho Chi Minh City.'},
        {'key': 'book-street', 'zone': 'heritage', 'vi': 'Đường sách Nguyễn Văn Bình', 'en': 'Nguyen Van Binh Book Street', 'lat': 10.7801, 'lng': 106.6996, 'category': 'park',
         'address': 'Đường Nguyễn Văn Bình, TP. Hồ Chí Minh',
         'vi_text': 'Đường sách Nguyễn Văn Bình nằm gần Bưu điện Thành phố. Tuyến phố tập trung các gian sách và không gian đọc, phù hợp để kết hợp trong hành trình khám phá trung tâm.',
         'en_text': 'Nguyen Van Binh Book Street is close to the Central Post Office. Its book stalls and reading spaces offer a quiet stop on a walk through the city centre.'},
    ]
    now = datetime.now(timezone.utc)
    with database.transaction():
        for number, place in enumerate(places, 1):
            poi_id = key('poi-archived', place['key'])
            if database.fetch_one('pois', {'_id': poi_id}):
                rows("UPDATE poi SET is_archived=TRUE,status='inactive' WHERE id=%s", (poi_id,))
                continue
            image = illustration(place, 16 + number)
            content = {locale: {'name': place[locale], 'address': place['address'], 'description': place[locale + '_text'], 'text': place[locale + '_text'], 'introduction': place[locale + '_text'], 'is_edited': False} for locale in ['vi', 'en']}
            document = {'_id': poi_id, 'poi_id': poi_id, 'zone_id': key('zone', place['zone']), 'category': place['category'],
                        'location': {'type': 'Point', 'coordinates': [place['lng'], place['lat']]}, 'geofence_radius_m': 30,
                        'status': 'inactive', 'is_archived': True, 'qr_code': 'hcm-' + poi_id.replace('-', '')[:24],
                        'content': content, 'images': [image], 'cover_image': image, 'last_modified_by': actor_id,
                        'created_at': now - timedelta(days=20 + number * 4), 'updated_at': now, 'content_version': 1}
            database.insert_record('pois', document)
            rows("UPDATE poi SET is_archived=TRUE,status='inactive' WHERE id=%s", (poi_id,))
            audit(actor, 'poi.archive', poi_id, None, {'name': place['vi'], 'synthetic': True, 'source': 'hcm-report-archive-v1'})
    totals = rows('SELECT is_archived,COUNT(*) AS n FROM poi GROUP BY is_archived')
    assert rows('SELECT COUNT(*) AS n FROM poi WHERE id IN (%s,%s) AND is_archived=TRUE', tuple(key('poi-archived', p['key']) for p in places))[0]['n'] == 2
    print(totals, flush=True)


if __name__ == '__main__':
    main()
