"""Populate synthetic HCMC reporting history from last month through today."""
from datetime import datetime, timedelta, timezone
import json

from seed_hcm_demo import CATALOG, OUTPUT, backup, database, encoded, key, rows, table_counts

LOCAL = timezone(timedelta(hours=7))


def main():
    current = datetime.now(LOCAL)
    start = (current.replace(day=1) - timedelta(days=1)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    days = (current.date() - start.date()).days + 1
    before = table_counts()
    saved = backup()
    print('BACKUP', saved, flush=True)
    places = CATALOG['places']
    created = {}
    for index, place in enumerate(places):
        # Keep all synthetic activity after its location's historical creation.
        offset = index * max(0, days - 3) // (len(places) - 1)
        created[place['key']] = (start + timedelta(days=offset, hours=7)).astimezone(timezone.utc).replace(tzinfo=None)
    utc_now = current.astimezone(timezone.utc).replace(tzinfo=None)
    metadata = {'synthetic': True, 'source': 'hcm-report-history-v1'}
    with database.transaction():
        for zone in CATALOG['zones']:
            first = min(created[p['key']] for p in places if p['zone'] == zone['key'])
            rows('UPDATE zone SET created_at=%s WHERE id=%s', (first - timedelta(hours=1), key('zone', zone['key'])))
        for place in places:
            poi_id = key('poi', place['key'])
            at = created[place['key']]
            rows('UPDATE poi SET created_at=%s WHERE id=%s', (at, poi_id))
            rows('UPDATE poi_content SET created_at=%s WHERE poi_id=%s', (at, poi_id))
        for day in range(days):
            local_day = start + timedelta(days=day)
            stamp = local_day.date().isoformat()
            day_start = local_day.astimezone(timezone.utc).replace(tzinfo=None)
            finish = min(day_start + timedelta(hours=21), utc_now - timedelta(minutes=2))
            begin = day_start + timedelta(hours=8)
            if begin >= finish:
                begin = day_start + timedelta(minutes=1)
            available = [p for p in places if created[p['key']] <= begin]
            if not available:
                continue
            def moment(index, total):
                return begin + (finish - begin) * ((index + 1) / (total + 1))
            for number in range(3 + day % 3):
                place = available[(day + number) % len(available)]
                poi_id = key('poi', place['key'])
                locale = 'vi' if number % 2 else 'en'
                content = rows('SELECT audio_url,audio_sha256 FROM poi_content WHERE poi_id=%s AND language_code=%s', (poi_id, locale))[0]
                at = moment(number, 5)
                actor_id = key('user', number % 4)
                task_id = key('history-task', stamp + '-' + str(number))
                options = {**metadata, **content}
                rows("INSERT IGNORE INTO audio_tasks(id,poi_id,language_code,state,progress,options,created_by,created_at,started_at,finished_at,updated_at) VALUES (%s,%s,%s,'COMPLETED',100,%s,%s,%s,%s,%s,%s)",
                     (task_id, poi_id, locale, encoded(options), actor_id, at, at + timedelta(seconds=2), at + timedelta(seconds=35), at + timedelta(seconds=35)))
            for number in range(10 + day % 5):
                place = available[(day + number) % len(available)]
                poi_id = key('poi', place['key'])
                at = moment(number, 15)
                action = ['poi.update', 'audio.completed', 'poi.update'][number % 3]
                details = {**metadata, 'name': place['vi'], 'language_code': 'vi' if number % 2 else 'en'}
                rows('INSERT IGNORE INTO audit_logs(id,actor_user_id,action,target_id,after_data,created_at) VALUES (%s,%s,%s,%s,%s,%s)',
                     (key('history-audit', stamp + '-' + str(number)), key('user', number % 4), action, poi_id, encoded(details), at))
            for number in range(28 + day % 9):
                place = available[(day + number) % len(available)]
                event = 'QR_SCAN' if number % 4 == 0 else 'AUDIO_PLAY'
                at = moment(number, 38)
                rows('INSERT IGNORE INTO analytics_events(client_event_id,event_type,poi_id,language_code,trigger_source,audio_tier,duration_ms,device_id,occurred_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)',
                     (key('history-event', stamp + '-' + str(number)), event, key('poi', place['key']), 'vi' if number % 2 else 'en', 'qr_scan' if event == 'QR_SCAN' else 'manual_tap', None if event == 'QR_SCAN' else 'tier1', None if event == 'QR_SCAN' else 28000 + number * 700, key('device', number % 12), at))
        for place in places:
            rows("INSERT INTO poi_density_hourly(poi_id,hour_bucket,visit_count) SELECT poi_id,DATE_FORMAT(occurred_at,'%%Y-%%m-%%d %%H:00:00'),COUNT(DISTINCT device_id) FROM analytics_events WHERE poi_id=%s AND occurred_at>=%s AND occurred_at<=%s GROUP BY poi_id,DATE_FORMAT(occurred_at,'%%Y-%%m-%%d %%H:00:00') ON DUPLICATE KEY UPDATE visit_count=VALUES(visit_count)",
                 (key('poi', place['key']), start.astimezone(timezone.utc).replace(tzinfo=None), utc_now))
    after = table_counts()
    coverage = rows("SELECT DATE(created_at + INTERVAL 7 HOUR) AS day,COUNT(*) AS n FROM audit_logs WHERE JSON_UNQUOTE(JSON_EXTRACT(after_data,'$.source'))='hcm-report-history-v1' GROUP BY day ORDER BY day")
    assert len(coverage) >= days, 'Missing daily historical activity'
    assert all(row['n'] >= 10 for row in coverage)
    future = rows("SELECT COUNT(*) AS n FROM audio_tasks WHERE JSON_UNQUOTE(JSON_EXTRACT(options,'$.source'))='hcm-report-history-v1' AND finished_at>%s", (utc_now,))[0]['n']
    assert not future, 'Future audio task detected'
    report = {'synthetic': True, 'start': start.date().isoformat(), 'end': current.date().isoformat(), 'days': days, 'backup': saved,
              'added': {t: after[t] - before[t] for t in before}, 'daily_audit': coverage}
    (OUTPUT / 'history-report.json').write_text(json.dumps(report, ensure_ascii=False, default=str), encoding='utf-8')
    print(encoded(report), flush=True)


if __name__ == '__main__':
    main()
