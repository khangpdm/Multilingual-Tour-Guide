import json

from app.db.connection import database


def published_tours(eligible_stops):
    """Read the published snapshot, independently of changes to the draft."""
    if not eligible_stops:
        return []
    with database.connection() as connection, connection.cursor() as cursor:
        cursor.execute(
            """SELECT t.tour_id, t.published_version, t.published, z.name AS zone_name
               FROM guided_tours t JOIN zone z
                 ON z.id=JSON_UNQUOTE(JSON_EXTRACT(t.published, '$.zone_id'))
               WHERE z.is_active=1 AND t.published IS NOT NULL
               ORDER BY t.tour_id"""
        )
        tours = []
        for row in cursor.fetchall():
            snapshot = json.loads(row["published"])
            zone_id = snapshot["zone_id"]
            stops = snapshot["poi_ids"]
            if len(stops) < 2 or any(eligible_stops.get(stop) != zone_id for stop in stops):
                continue
            tours.append({
                "tour_id": row["tour_id"],
                "version": row["published_version"],
                "zone_id": zone_id,
                "zone_name": row["zone_name"],
                "name": snapshot["name"],
                "poi_ids": stops,
                **{field: snapshot[field] for field in ("description", "duration_minutes", "names", "stop_notes") if field in snapshot},
            })
        return tours
