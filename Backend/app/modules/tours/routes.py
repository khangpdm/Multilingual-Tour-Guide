import json
from typing import Annotated

from fastapi import APIRouter, Depends, Header
from pydantic import Field, model_validator

from app.core.security import require, user_permissions
from app.core.utils import audit, fail, identifier, public
from app.db.connection import database
from app.schemas.base import Input

router = APIRouter(prefix="/admin/tours", tags=["Tours"])


class TourInput(Input):
    name: str = Field(min_length=1, max_length=100)
    zone_id: str = Field(min_length=1, max_length=36)
    poi_ids: list[Annotated[str, Field(min_length=1, max_length=36)]]
    description: str = Field(default="", max_length=1000)
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)
    names: dict[Annotated[str, Field(pattern=r"^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$")], Annotated[str, Field(max_length=100)]] = Field(default_factory=dict, max_length=20)
    stop_notes: dict[Annotated[str, Field(max_length=36)], Annotated[str, Field(max_length=300)]] = Field(default_factory=dict)
    publish: bool = False

    @model_validator(mode="after")
    def distinct_stops(self):
        if len(set(self.poi_ids)) != len(self.poi_ids):
            raise ValueError("Mỗi địa điểm chỉ xuất hiện một lần trong tour.")
        if self.publish and len(self.poi_ids) < 2:
            raise ValueError("Cần ít nhất hai địa điểm để phát hành tour.")
        if not self.stop_notes.keys() <= set(self.poi_ids):
            raise ValueError("Ghi chú phải thuộc một điểm dừng trong tour.")
        return self


def tour_record(row):
    details = json.loads(row.get("details") or "{}")
    return public({**{key: value for key, value in row.items() if key != "details"},
                   **details, "poi_ids": json.loads(row["poi_ids"]),
                   "published": json.loads(row["published"]) if row["published"] else None})


@router.get("")
def list_tours(user=Depends(require("poi.view"))):
    with database.connection() as conn, conn.cursor() as cursor:
        cursor.execute("SELECT * FROM guided_tours ORDER BY updated_at DESC, tour_id")
        return {"tours": [tour_record(row) for row in cursor.fetchall()]}


def get_tour(cursor, tour_id, *, lock=False):
    cursor.execute("SELECT * FROM guided_tours WHERE tour_id=%s" + (" FOR UPDATE" if lock else ""), (tour_id,))
    row = cursor.fetchone()
    if not row:
        fail(404, "TOUR_NOT_FOUND", "Không tìm thấy tour.")
    return tour_record(row)


def check_revision(tour, revision):
    if revision != tour["revision"]:
        fail(409, "TOUR_CHANGED", "Tour đã thay đổi. Mở lại tour để xem phiên bản mới.")


def validate_stops(cursor, body):
    cursor.execute("SELECT is_active FROM zone WHERE id=%s FOR UPDATE", (body.zone_id,))
    zone = cursor.fetchone()
    if not zone or not zone["is_active"]:
        fail(422, "INVALID_TOUR_ZONE", "Hãy chọn khu vực đang hoạt động.")
    if not body.poi_ids:
        return
    placeholders = ",".join(["%s"] * len(body.poi_ids))
    cursor.execute(
        f"""SELECT p.id, p.zone_id, p.status, p.is_archived, c.name, c.text, c.audio_url
            FROM poi p LEFT JOIN poi_content c ON c.poi_id=p.id AND c.language_code='en'
            WHERE p.id IN ({placeholders}) ORDER BY p.id FOR UPDATE""", body.poi_ids,
    )
    stops = {row["id"]: row for row in cursor.fetchall()}
    for index, poi_id in enumerate(body.poi_ids, 1):
        stop = stops.get(poi_id)
        if not stop or stop["zone_id"] != body.zone_id or stop["status"] != "active" or stop["is_archived"]:
            fail(422, "INVALID_TOUR_STOP", f"Điểm thứ {index} phải đang hoạt động và thuộc khu vực đã chọn.")
        if body.publish and not all((stop[field] or "").strip() for field in ("name", "text", "audio_url")):
            fail(422, "TOUR_AUDIO_MISSING", f"Điểm thứ {index} chưa đủ nội dung và audio tiếng Anh.")


def save_tour(body, user, tour_id=None, revision=None):
    if body.publish and "tour.publish" not in user_permissions(user):
        fail(403, "FORBIDDEN", "Bạn không có quyền phát hành tour.")
    with database.transaction(), database.connection() as conn, conn.cursor() as cursor:
        before = get_tour(cursor, tour_id, lock=True) if tour_id else None
        if before:
            check_revision(before, revision)
        validate_stops(cursor, body)
        stops = json.dumps(body.poi_ids)
        details = json.dumps(body.model_dump(exclude={"publish", "name", "zone_id", "poi_ids"}), ensure_ascii=False)
        if before:
            cursor.execute("UPDATE guided_tours SET zone_id=%s, name=%s, poi_ids=%s, details=%s, revision=revision+1 WHERE tour_id=%s",
                           (body.zone_id, body.name, stops, details, tour_id))
        else:
            tour_id = identifier("tour")
            cursor.execute("INSERT INTO guided_tours(tour_id, zone_id, name, poi_ids, details) VALUES (%s,%s,%s,%s,%s)",
                           (tour_id, body.zone_id, body.name, stops, details))
        if body.publish:
            snapshot = json.dumps(body.model_dump(exclude={"publish"}), ensure_ascii=False)
            version = (before["published_version"] if before else 0) + 1
            cursor.execute("INSERT INTO guided_tour_versions (tour_id, version, snapshot) VALUES (%s,%s,%s)",
                           (tour_id, version, snapshot))
            cursor.execute("UPDATE guided_tours SET published=%s, published_version=published_version+1 WHERE tour_id=%s",
                           (snapshot, tour_id))
        after = get_tour(cursor, tour_id)
        action = "tour.publish" if body.publish else ("tour.update" if before else "tour.create")
        audit(user, action, tour_id, before, after)
        return after


@router.post("", status_code=201)
def create_tour(body: TourInput, user=Depends(require("tour.manage"))):
    return save_tour(body, user)


@router.put("/{tour_id}")
def edit_tour(tour_id: str, body: TourInput, if_match: int = Header(ge=1), user=Depends(require("tour.manage"))):
    return save_tour(body, user, tour_id, if_match)


@router.post("/{tour_id}/publish")
def publish_draft(tour_id: str, if_match: int = Header(ge=1), user=Depends(require("tour.publish"))):
    with database.transaction(), database.connection() as conn, conn.cursor() as cursor:
        tour = get_tour(cursor, tour_id, lock=True)
        check_revision(tour, if_match)
        if len(tour["poi_ids"]) < 2:
            fail(422, "TOUR_TOO_SHORT", "Cần ít nhất hai địa điểm để phát hành tour.")
        body = TourInput(**{key: tour[key] for key in TourInput.model_fields if key in tour}, publish=True)
        return save_tour(body, user, tour_id, if_match)


@router.post("/{tour_id}/withdraw")
def withdraw_tour(tour_id: str, if_match: int = Header(ge=1), user=Depends(require("tour.publish"))):
    with database.transaction(), database.connection() as conn, conn.cursor() as cursor:
        before = get_tour(cursor, tour_id, lock=True)
        check_revision(before, if_match)
        if not before["published"]:
            fail(409, "TOUR_NOT_PUBLISHED", "Tour chưa được phát hành.")
        cursor.execute("UPDATE guided_tours SET published=NULL, revision=revision+1 WHERE tour_id=%s", (tour_id,))
        after = get_tour(cursor, tour_id)
        audit(user, "tour.withdraw", tour_id, before, after)
        return after
