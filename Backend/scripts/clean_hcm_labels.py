"""Remove presentation labels from the seeded HCMC records and rebuild packs."""
import json
from seed_hcm_demo import (
    BATCH, CATALOG, OUTPUT, audit, backup, database, illustration, key,
    rows, seed_tours_packs, table_counts, update_record, validate,
)


def main():
    print('BACKUP', backup(), flush=True)
    actor_id = rows("SELECT id FROM users WHERE role_id='super_admin' AND status='ACTIVE' ORDER BY created_at LIMIT 1")[0]['id']
    actor = database.fetch_one('users', {'_id': actor_id})
    with database.transaction():
        for zone in CATALOG['zones']:
            zone_id = key('zone', zone['key'])
            first_index, first = next((i, p) for i, p in enumerate(CATALOG['places'], 1) if p['zone'] == zone['key'])
            cover = illustration(first, first_index)
            update_record('zones', zone_id, {'name': zone['name'], 'description': zone['description'], 'cover_image': cover}, actor, 'zone.update')
        for number, place in enumerate(CATALOG['places'], 1):
            poi_id = key('poi', place['key'])
            poi = database.fetch_one('pois', {'_id': poi_id})
            cover = illustration(place, number)
            qr = poi['qr_code'].removeprefix('demo-')
            if poi.get('images') != [cover] or qr != poi['qr_code']:
                update_record('pois', poi_id, {'images': [cover], 'cover_image': cover, 'qr_code': qr}, actor, 'poi.update')
        for role_id in ['demo_hcm_editor', 'demo_hcm_offline', 'demo_hcm_auditor']:
            old = rows('SELECT name FROM roles WHERE id=%s', (role_id,))[0]['name']
            name = old.split(' ', 2)[-1] if old.startswith('DEMO ') else old
            rows('UPDATE roles SET name=%s WHERE id=%s', (name, role_id))
            if name != old:
                audit(actor, 'role.update', role_id, {'name': old}, {'name': name})
        for index in range(6):
            user_id = key('user', index)
            old = rows('SELECT full_name,username,email FROM users WHERE id=%s', (user_id,))[0]
            name = old['full_name'].split(' ', 2)[-1] if old['full_name'].startswith('DEMO ') else old['full_name']
            new = {'full_name': name, 'username': f'hcm_{index+1}', 'email': f'hcm.{index+1}@example.invalid'}
            rows('UPDATE users SET full_name=%s,username=%s,email=%s WHERE id=%s', (name, new['username'], new['email'], user_id))
            if old != new:
                audit(actor, 'user.update', user_id, old, new)
    print('LABELS AND IMAGES UPDATED', flush=True)
    seed_tours_packs(actor)
    validate()
    for zone in CATALOG['zones']:
        record = database.fetch_one('zones', {'_id': key('zone', zone['key'])})
        assert 'demo' not in (record['name'] + record['description']).lower()
    report_path = OUTPUT / 'report.json'
    if report_path.exists():
        report = json.loads(report_path.read_text(encoding='utf-8'))
        report['after'] = table_counts()
        report['added'] = {table: count - report['before'][table] for table, count in report['after'].items()}
        report['release_ids'] = [key('release-clean', z['key']) for z in CATALOG['zones']]
        report['notes'] = [note.replace('demo illustrations', 'illustrations') for note in report['notes']]
        report_path.write_text(json.dumps(report, ensure_ascii=False), encoding='utf-8')
    print('VALIDATED: current labels, audio and 12 rebuilt ZIPs', flush=True)


if __name__ == '__main__':
    main()
