import unittest
import json
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from pydantic import ValidationError

from app.modules.tours import routes
from app.modules.tours.publication import published_tours


class AdminTourTests(unittest.TestCase):
    def test_publication_keeps_snapshot_order_and_hides_unavailable_stops(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = [{
            "tour_id": "walk",
            "published_version": 3,
            "published": json.dumps({"name": "Released route", "zone_id": "centre",
                                     "poi_ids": ["b", "a"], "duration_minutes": 30}),
            "zone_name": "Centre",
        }]
        with patch.object(routes.database, "connection") as connect:
            connect.return_value.__enter__.return_value = connection
            tours = published_tours({"a": "centre", "b": "centre"})
            self.assertEqual(tours[0]["poi_ids"], ["b", "a"])
            self.assertEqual(tours[0]["version"], 3)
            self.assertEqual(tours[0]["duration_minutes"], 30)
            self.assertEqual(published_tours({"a": "centre", "b": "different-zone"}), [])

    def test_order_is_preserved_and_duplicates_are_rejected(self):
        values = {"name": "Walk", "zone_id": "centre"}
        draft = routes.TourInput(**values, poi_ids=["b", "a"])
        self.assertEqual(draft.poi_ids, ["b", "a"])
        for ids in (["a", "a"], ["a"]):
            with self.subTest(ids=ids), self.assertRaises(ValidationError):
                routes.TourInput(**values, poi_ids=ids, publish=True)

    def test_each_stop_must_be_active_and_in_the_selected_zone(self):
        cursor = MagicMock()
        cursor.fetchone.return_value = {"is_active": True}
        stop = {"id": "a", "zone_id": "centre", "status": "active", "is_archived": False}
        for change in ({"zone_id": "west"}, {"is_archived": True}, {"status": "inactive"}):
            cursor.fetchall.return_value = [{**stop, **change}]
            with self.subTest(change=change), self.assertRaises(HTTPException) as caught:
                routes.validate_stops(cursor, routes.TourInput(name="Walk", zone_id="centre", poi_ids=["a"]))
            self.assertEqual(caught.exception.detail["code"], "INVALID_TOUR_STOP")

    def test_missing_audio_allows_drafting_but_blocks_publication(self):
        cursor = MagicMock()
        cursor.fetchone.return_value = {"is_active": True}
        stop = {"zone_id": "centre", "status": "active", "is_archived": False, "name": "A", "text": "Story"}
        cursor.fetchall.return_value = [{**stop, "id": "a", "audio_url": "a.mp3"}, {**stop, "id": "b", "audio_url": None}]
        draft = routes.TourInput(name="Walk", zone_id="centre", poi_ids=["b", "a"])
        routes.validate_stops(cursor, draft)
        with self.assertRaises(HTTPException) as caught:
            routes.validate_stops(cursor, draft.model_copy(update={"publish": True}))
        self.assertEqual(caught.exception.detail["code"], "TOUR_AUDIO_MISSING")
        self.assertIn("1", caught.exception.detail["message"])

    def test_publication_checks_permissions_and_revision(self):
        draft = routes.TourInput(name="Walk", zone_id="centre", poi_ids=["a", "b"], publish=True)
        with patch.object(routes, "user_permissions", return_value=["tour.manage"]), self.assertRaises(HTTPException) as caught:
            routes.save_tour(draft, {})
        self.assertEqual(caught.exception.status_code, 403)
        with self.assertRaises(HTTPException) as caught:
            routes.check_revision({"revision": 3}, 2)
        self.assertEqual(caught.exception.status_code, 409)
