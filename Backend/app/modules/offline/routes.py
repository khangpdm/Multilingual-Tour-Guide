import hashlib
import json
import os
import re
import zipfile
import zlib
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from fastapi.responses import FileResponse
from pydantic import Field

from app.core.config import LANG_SHARD_MAX_LANGS, MEDIA_ROOT
from app.core.security import require, user_permissions
from app.core.state import mutation_lock
from app.core.utils import audit, fail, get_record, identifier, public
from app.db.connection import database
from app.modules.media.storage import asset_path
from app.modules.audio.queue import enqueue
from app.modules.offline.distribution import extract_map, map_source, upload_release
from app.modules.pois.readiness import readiness
from app.modules.pois.routes import poi_public
from app.modules.tours.publication import published_tours
from app.schemas.base import Input

router = APIRouter()
PACK_ROOT = MEDIA_ROOT / "packs"
PACK_LIMIT = 250 * 1024 * 1024


class ReleaseCreate(Input):
    zone_id: str = Field(min_length=1, max_length=100)
    version: int = Field(ge=1)


class BuildPack(Input):
    zone_id: str = Field(min_length=1, max_length=100)
    locales: list[str] = Field(min_length=1, max_length=30)


def query(statement, parameters=(), one=False):
    with database.connection() as connection, connection.cursor() as cursor:
        cursor.execute(statement, parameters)
        return cursor.fetchone() if one else cursor.fetchall()


def release_record(release_id):
    release = query("SELECT * FROM offline_pack_releases WHERE id=%s", (release_id,), one=True)
    if not release:
        fail(404, "NOT_FOUND", "Offline release not found.")
    counts = release.get("audio_fallback_counts")
    if isinstance(counts, str):
        release["audio_fallback_counts"] = json.loads(counts) if counts else None
    release["languages"] = query("SELECT * FROM offline_pack_languages WHERE release_id=%s ORDER BY language_code", (release_id,))
    release["outdated"] = False
    if release["status"] in {"ready", "published"} and release.get("audio_fallback_counts") is not None:
        try:
            _, checksum = snapshot(release["zone_id"], [item["language_code"] for item in release["languages"]])
            release["outdated"] = checksum != release["source_hash"]
        except HTTPException:
            release["outdated"] = True
    elif release["status"] in {"ready", "published"} and release["common_sha256"]:
        try:
            checksum = snapshot_common(release["zone_id"])["source_hash"]
            release["outdated"] = checksum != release["source_hash"]
        except HTTPException:
            release["outdated"] = True
    for language in release["languages"]:
        language["outdated"] = False
        if release["status"] in {"ready", "published"} and language["status"] == "ready" and language.get("source_hash"):
            try:
                checksum = snapshot_language(release["zone_id"], language["language_code"])["source_hash"]
                language["outdated"] = checksum != language["source_hash"]
            except HTTPException:
                language["outdated"] = True
            release["outdated"] = release["outdated"] or language["outdated"]
    return release


def published_release(zone_id):
    return query(
        "SELECT r.*, z.name AS zone_name, z.min_lng, z.min_lat, z.max_lng, z.max_lat, "
        "z.min_zoom, z.max_zoom, z.is_active AS zone_is_active "
        "FROM offline_pack_releases r JOIN zone z ON z.id=r.zone_id "
        "WHERE r.zone_id=%s AND r.status='published' AND z.is_active=TRUE "
        "LIMIT 1",
        (zone_id,),
        one=True,
    )


def checked_artifact(release_id, part, checksum, size):
    if not checksum or not re.fullmatch(r"[a-f0-9]{64}", checksum) or not size or size <= 0:
        fail(409, "PACK_MISSING", "Pack metadata is invalid.")
    path = verify_bundle(release_id, part, checksum)
    if path.stat().st_size != size:
        fail(409, "PACK_MISSING", "Pack size does not match its metadata.")
    return path


def artifact_is_valid(release_id, part, checksum, size):
    if not checksum or not re.fullmatch(r"[a-f0-9]{64}", checksum) or not size or size <= 0:
        return False
    try:
        path = verify_bundle(release_id, part, checksum)
    except HTTPException:
        return False
    return path.stat().st_size == size


def mobile_artifact(zone_id, version, part):
    return f"/offline-packs/{zone_id}/v{version}/{part}.zip"


@router.get("/offline-packs/zones")
def mobile_zones(response: Response):
    response.headers["Cache-Control"] = "public, max-age=600"
    rows = query(
        "SELECT r.id, r.zone_id, z.name, r.version, "
        "(SELECT COUNT(*) FROM poi p WHERE p.zone_id=r.zone_id AND p.status='active' AND p.is_archived=FALSE) AS poi_count, "
        "r.common_sha256, r.common_size_bytes, "
        "z.min_lng, z.min_lat, z.max_lng, z.max_lat, z.min_zoom, z.max_zoom "
        "FROM offline_pack_releases r JOIN zone z ON z.id=r.zone_id "
        "WHERE r.status='published' AND z.is_active=TRUE "
        "ORDER BY z.name"
    )
    zones = []
    for row in rows:
        if not artifact_is_valid(row["id"], "common", row["common_sha256"], row["common_size_bytes"]):
            continue
        ready_shards = query(
            "SELECT language_code, sha256, size_bytes FROM offline_pack_languages "
            "WHERE release_id=%s AND status='ready'",
            (row["id"],),
        )
        if not any(
            artifact_is_valid(row["id"], shard["language_code"], shard["sha256"], shard["size_bytes"])
            for shard in ready_shards
        ):
            continue
        zones.append(
            {
                "zone_id": row["zone_id"],
                "name": row["name"],
                "release_id": row["id"],
                "version": row["version"],
                "poi_count": row.get("poi_count", 0),
                "available_languages": [item["language_code"] for item in ready_shards if artifact_is_valid(row["id"], item["language_code"], item["sha256"], item["size_bytes"])],
                "estimated_size_bytes": int(row["common_size_bytes"] or 0) + sum(item["size_bytes"] or 0 for item in ready_shards if item["language_code"] == "vi" and artifact_is_valid(row["id"], item["language_code"], item["sha256"], item["size_bytes"])),
                "map_region": {
                    "bbox": [
                        float(row["min_lng"]),
                        float(row["min_lat"]),
                        float(row["max_lng"]),
                        float(row["max_lat"]),
                    ],
                    "min_zoom": row["min_zoom"],
                    "max_zoom": row["max_zoom"],
                },
            }
        )
    return {"zones": zones}


@router.get("/offline-packs/{zone_id}/manifest")
def mobile_manifest(zone_id: str, langs: str = Query("vi")):
    requested = [item.strip() for item in langs.split(",") if item.strip()]
    if not 1 <= len(requested) <= LANG_SHARD_MAX_LANGS or len(set(requested)) != len(requested):
        fail(422, "INVALID_LANGUAGE", "Request between one and three distinct languages.")

    active_languages = {
        row["code"]
        for row in query("SELECT code FROM languages WHERE is_active=TRUE")
    }
    invalid = [language for language in requested if language not in active_languages]
    if invalid:
        fail(422, "INVALID_LANGUAGE", f"Language {invalid[0]} is not active.")

    release = published_release(zone_id)
    if not release:
        fail(404, "PACK_NOT_PUBLISHED", "This zone has no published offline pack.")

    common_path = checked_artifact(
        release["id"],
        "common",
        release["common_sha256"],
        release["common_size_bytes"],
    )
    shards = []
    for language in requested:
        shard = query(
            "SELECT language_code, sha256, size_bytes, status "
            "FROM offline_pack_languages WHERE release_id=%s AND language_code=%s",
            (release["id"], language),
            one=True,
        )
        if not shard or shard["status"] != "ready":
            fail(409, "LANGUAGE_SHARD_NOT_READY", f"Language shard {language} is not ready.")
        checked_artifact(release["id"], language, shard["sha256"], shard["size_bytes"])
        shards.append(
            {
                "language_code": language,
                "url": mobile_artifact(zone_id, release["version"], language),
                "sha256": shard["sha256"],
                "size_bytes": shard["size_bytes"],
            }
        )

    return {
        "zone_id": zone_id,
        "release_id": release["id"],
        "version": release["version"],
        "common_pack": {
            "url": mobile_artifact(zone_id, release["version"], "common"),
            "sha256": release["common_sha256"],
            "size_bytes": common_path.stat().st_size,
        },
        "language_shards": shards,
    }


@router.get("/offline-packs/{zone_id}/v{version}/{part}.zip")
def mobile_download(zone_id: str, version: int, part: str):
    if not re.fullmatch(r"common|[a-z]{2,3}(?:-[A-Z]{2})?", part):
        fail(404, "NOT_FOUND", "Pack not found.")
    release = query(
        "SELECT id, version, common_sha256, common_size_bytes "
        "FROM offline_pack_releases "
        "WHERE zone_id=%s AND version=%s AND status='published'",
        (zone_id, version),
        one=True,
    )
    if not release:
        fail(404, "PACK_NOT_PUBLISHED", "This offline pack is not published.")

    if part == "common":
        checksum = release["common_sha256"]
        size = release["common_size_bytes"]
    else:
        shard = query(
            "SELECT sha256, size_bytes, status FROM offline_pack_languages "
            "WHERE release_id=%s AND language_code=%s",
            (release["id"], part),
            one=True,
        )
        if not shard or shard["status"] != "ready":
            fail(404, "NOT_FOUND", "Pack not found.")
        checksum = shard["sha256"]
        size = shard["size_bytes"]

    path = checked_artifact(release["id"], part, checksum, size)
    return FileResponse(
        path,
        media_type="application/zip",
        filename=f"{part}.zip",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


def active_zone_pois(zone_id):
    zone = get_record("zones", zone_id)
    if not zone.get("is_active"):
        fail(422, "INACTIVE_ZONE", "Select an active zone.")
    pois = []
    for record in database.fetch_all("pois", {"zone_id": zone_id}):
        if record.get("status") not in {"active", "published"} or record.get("is_archived"):
            continue
        poi = poi_public(record)
        pois.append(poi)
    if not pois:
        fail(422, "EMPTY_ZONE", "This zone has no published POIs.")
    return zone, sorted(pois, key=lambda poi: poi["poi_id"])


def source_digest(value):
    encoded = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def snapshot_common(zone_id):
    zone, full_pois = active_zone_pois(zone_id)
    assets = {}
    common = []
    common_fields = ("poi_id", "zone_id", "category", "location", "geofence_radius_m", "priority", "qr_code", "status", "images", "cover_image")
    for poi in full_pois:
        images = poi.get("images") or []
        if not images or not poi.get("cover_image") or poi["cover_image"] not in images:
            fail(422, "INCOMPLETE_COMMON_PACK", f"{poi['poi_id']}: add images and choose a cover image before building the common pack.")
        for image in images:
            path = asset_path(image)
            if not path.is_file():
                fail(422, "ASSET_MISSING", "A common image is missing from storage.")
            assets[image] = hashlib.sha256(path.read_bytes()).hexdigest()
        common.append({**{key: poi.get(key) for key in common_fields}, "images": ["assets/" + Path(image).name for image in images], "cover_image": "assets/" + Path(poi["cover_image"]).name})
    region = {key: zone.get(key) for key in ("name", "map_region", "min_lng", "min_lat", "max_lng", "max_lat", "min_zoom", "max_zoom", "boundary")}
    fingerprint = source_digest({"zone": region, "pois": common, "assets": assets})
    return {"zone": zone, "pois": full_pois, "common": common, "assets": assets, "source_hash": fingerprint}


def snapshot_language(zone_id, locale):
    if not re.fullmatch(r"[a-z]{2,3}(?:-[A-Z]{2})?", locale) or not database.fetch_one("languages", {"_id": locale, "is_active": True}):
        fail(422, "INVALID_LANGUAGE", "Choose an active language.")
    zone, pois = active_zone_pois(zone_id)
    assets = {}
    audio_urls = []
    content_rows = []
    for poi in pois:
        localized = poi.get("content", {}).get(locale) or {}
        if not localized.get("name") or not localized.get("text"):
            fail(422, "INCOMPLETE_LANGUAGE_CONTENT", f"{poi['poi_id']}: {locale} name and narration text are required before building this shard.")
        audio_locale = locale
        audio = localized.get("audio_url")
        if not audio:
            audio_locale = "en"
            audio = (poi.get("content", {}).get("en") or {}).get("audio_url")
        if not audio:
            fail(422, "AUDIO_MISSING", f"{poi['poi_id']}: no audio is available for {locale} or English fallback.")
        path = asset_path(audio)
        if not path.is_file():
            fail(422, "AUDIO_MISSING", f"{poi['poi_id']}: the selected audio file is missing from storage.")
        checksum = hashlib.sha256(path.read_bytes()).hexdigest()
        expected = (poi.get("content", {}).get(audio_locale) or {}).get("audio_sha256")
        if expected and checksum != expected:
            fail(422, "ASSET_CHANGED", "Audio checksum does not match. Upload it again.")
        assets[audio] = checksum
        audio_urls.append(audio)
        content_rows.append({"poi_id": poi["poi_id"], "name": localized.get("name"), "address": localized.get("address"), "description": localized.get("description"), "introduction": localized.get("introduction"), "text": localized.get("text"), "audio_url": "assets/" + Path(audio).name, "audio_sha256": checksum, "audio_source": (poi.get("content", {}).get(audio_locale) or {}).get("audio_source"), "audio_fallback_locale": audio_locale if audio_locale != locale else None})
    fingerprint = source_digest({"zone_id": zone_id, "language": locale, "content": content_rows, "assets": assets})
    return {"zone": zone, "content": content_rows, "assets": assets, "audio_urls": audio_urls, "source_hash": fingerprint, "poi_count": len(pois)}


def snapshot(zone_id, locales):
    """Create the combined source snapshot used by the background build flow."""
    locales = sorted(set(["en", *locales]))
    zone = get_record("zones", zone_id)
    if not zone.get("is_active"):
        fail(422, "INACTIVE_ZONE", "Select an active zone.")
    for locale in locales:
        if not database.fetch_one("languages", {"_id": locale, "is_active": True}):
            fail(422, "INACTIVE_LANGUAGE", f"Language {locale} is not active.")

    pois = []
    assets = {}
    for record in database.fetch_all("pois", {"zone_id": zone_id}):
        if record.get("status") not in {"active", "published"} or record.get("is_archived"):
            continue
        checks = readiness(record)
        if not checks["ready"]:
            name = record.get("content", {}).get("vi", {}).get("name", record["poi_id"])
            fail(422, "INCOMPLETE_CONTENT", name + ": " + "; ".join(issue["message"] for issue in checks["issues"]))

        poi = poi_public(record)
        for field in ("readiness", "content_status", "tasks", "default_audio_missing"):
            poi.pop(field, None)
        default = poi["content"]["en"]
        localized = {}
        for locale in locales:
            content = poi["content"].get(locale, {})
            missing_audio = not content.get("audio_url")
            if not missing_audio and locale != "en":
                try:
                    asset_path(content["audio_url"])
                except HTTPException as error:
                    if not isinstance(error.detail, dict) or error.detail.get("code") != "MISSING_ASSET":
                        raise
                    missing_audio = True
            if missing_audio:
                content = {
                    **default,
                    **content,
                    "audio_url": default["audio_url"],
                    "audio_sha256": default["audio_sha256"],
                    "audio_source": default.get("audio_source"),
                    "audio_fallback_locale": "en",
                }
            localized[locale] = content
        poi["content"] = localized

        for image in poi.get("images") or []:
            path = asset_path(image)
            assets[image] = hashlib.sha256(path.read_bytes()).hexdigest()
        for content in localized.values():
            path = asset_path(content["audio_url"])
            checksum = hashlib.sha256(path.read_bytes()).hexdigest()
            if checksum != content.get("audio_sha256"):
                fail(422, "ASSET_CHANGED", "Audio checksum does not match. Upload it again.")
            assets[content["audio_url"]] = checksum
        pois.append(poi)

    if not pois:
        fail(422, "EMPTY_ZONE", "This zone has no published POIs.")
    if zone.get("cover_image"):
        cover = zone["cover_image"]
        assets[cover] = hashlib.sha256(asset_path(cover).read_bytes()).hexdigest()

    basemap = map_source()
    result = {
        "schema_version": 1,
        "zone": public(zone),
        "locales": locales,
        "pois": sorted(pois, key=lambda poi: poi["poi_id"]),
        "assets": assets,
    }
    tours = published_tours({poi["poi_id"]: zone_id for poi in pois})
    if tours:
        result["tours"] = tours
    if basemap:
        result["map_source_version"] = basemap[1]
    encoded = json.dumps(result, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return result, hashlib.sha256(encoded).hexdigest()


def zip_bundle(path, manifest, urls, expected_assets, basemap=None):
    resources = [(url, asset_path(url)) for url in sorted(set(urls))]
    map_size = basemap.stat().st_size if basemap else 0
    if map_size + sum(resource.stat().st_size for _, resource in resources) > PACK_LIMIT:
        fail(422, "PACK_TOO_LARGE", "A pack part may not exceed 250 MB. Split the zone.")
    manifest = {**manifest, "asset_sha256": {"assets/" + resource.name: expected_assets[url] for url, resource in resources}}
    if basemap:
        manifest["map"] = {"path": "map.pmtiles", "sha256": hashlib.sha256(basemap.read_bytes()).hexdigest(), "size_bytes": map_size}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        if basemap:
            archive.write(basemap, "map.pmtiles", compress_type=zipfile.ZIP_STORED)
        total_size = map_size
        for url, resource in resources:
            data = resource.read_bytes()
            total_size += len(data)
            if total_size > PACK_LIMIT:
                fail(422, "PACK_TOO_LARGE", "A pack part may not exceed 250 MB. Split the zone.")
            if hashlib.sha256(data).hexdigest() != expected_assets[url]:
                fail(409, "ASSET_CHANGED", "Source resources changed. Build a new version.")
            archive.writestr("assets/" + resource.name, data)
    return hashlib.sha256(path.read_bytes()).hexdigest(), path.stat().st_size


def build_common(release_id, user):
    try:
        release = query("SELECT * FROM offline_pack_releases WHERE id=%s", (release_id,), one=True)
        if not release:
            return
        data = snapshot_common(release["zone_id"])
        PACK_ROOT.mkdir(parents=True, exist_ok=True)
        final = PACK_ROOT / f"{release_id}-common.zip"
        temporary = PACK_ROOT / f".{release_id}-common-{identifier('tmp')}.zip"
        base = {"schema_version": 1, "release_id": release_id, "version": release["version"], "source_hash": data["source_hash"], "zone": public(data["zone"])}
        checksum, size = zip_bundle(temporary, {**base, "pois": data["common"]}, [image for poi in data["pois"] for image in poi["images"]], data["assets"])
        os.replace(temporary, final)
        with database.transaction():
            query("UPDATE offline_pack_releases SET status='ready',common_file_url=%s,common_sha256=%s,common_size_bytes=%s,source_hash=%s,poi_count=%s,built_at=UTC_TIMESTAMP(3),error=NULL WHERE id=%s", (f"/admin/offline-packs/{release_id}/files/common", checksum, size, data["source_hash"], len(data["common"]), release_id))
            audit(user, "offline_pack.release.build_common", release_id, None, {"sha256": checksum, "size_bytes": size, "poi_count": len(data["common"])})
    except Exception as error:
        message = str(error.detail.get("message", "Pack build failed.")) if isinstance(error, HTTPException) and isinstance(error.detail, dict) else "Pack build failed. Check storage and source assets, then retry."
        query("UPDATE offline_pack_releases SET status='failed',error=%s WHERE id=%s", (message[:1000], release_id))
    finally:
        for path in PACK_ROOT.glob(f".{release_id}-common-*.zip") if PACK_ROOT.exists() else []:
            path.unlink(missing_ok=True)


def build_language(release_id, locale, user):
    try:
        release = query("SELECT * FROM offline_pack_releases WHERE id=%s", (release_id,), one=True)
        if not release:
            return
        data = snapshot_language(release["zone_id"], locale)
        PACK_ROOT.mkdir(parents=True, exist_ok=True)
        final = PACK_ROOT / f"{release_id}-{locale}.zip"
        temporary = PACK_ROOT / f".{release_id}-{locale}-{identifier('tmp')}.zip"
        base = {"schema_version": 1, "release_id": release_id, "version": release["version"], "source_hash": data["source_hash"], "zone": public(data["zone"])}
        checksum, size = zip_bundle(temporary, {**base, "language": locale, "content": data["content"]}, data["audio_urls"], data["assets"])
        os.replace(temporary, final)
        with database.transaction():
            query("UPDATE offline_pack_languages SET status='ready',file_url=%s,sha256=%s,size_bytes=%s,source_hash=%s,error=NULL,built_at=UTC_TIMESTAMP(3) WHERE release_id=%s AND language_code=%s", (f"/admin/offline-packs/{release_id}/files/{locale}", checksum, size, data["source_hash"], release_id, locale))
            audit(user, "offline_pack.release.build_language", release_id, None, {"language_code": locale, "sha256": checksum, "size_bytes": size})
    except Exception as error:
        message = str(error.detail.get("message", "Shard build failed.")) if isinstance(error, HTTPException) and isinstance(error.detail, dict) else "Shard build failed. Check storage and source assets, then retry."
        query("UPDATE offline_pack_languages SET status='failed',error=%s WHERE release_id=%s AND language_code=%s", (message[:1000], release_id, locale))
    finally:
        for path in PACK_ROOT.glob(f".{release_id}-{locale}-*.zip") if PACK_ROOT.exists() else []:
            path.unlink(missing_ok=True)




def build_release(release_id, data, publisher=None):
    """Build Common Pack and all requested language shards in the background."""
    try:
        PACK_ROOT.mkdir(parents=True, exist_ok=True)
        release = release_record(release_id)
        base = {"schema_version": 1, "release_id": release_id, "version": release["version"], "source_hash": release["source_hash"], "zone": data["zone"]}
        common = []
        images = []
        for poi in data["pois"]:
            common.append({
                **{key: value for key, value in poi.items() if key != "content"},
                "images": ["assets/" + Path(image).name for image in poi.get("images", [])],
                "cover_image": "assets/" + Path(poi["cover_image"]).name if poi.get("cover_image") else None,
            })
            images.extend(poi.get("images", []))

        zone = base["zone"]
        if zone.get("cover_image"):
            images.append(zone["cover_image"])
            base["zone"] = {**zone, "cover_image": "assets/" + Path(zone["cover_image"]).name}
        common_path = PACK_ROOT / f"{release_id}-common.zip"
        manifest = {**base, "pois": common, "tours": data.get("tours", [])}
        if data.get("map_source_version"):
            source = map_source()
            if not source or source[1] != data["map_source_version"]:
                fail(409, "OFFLINE_MAP_CHANGED", "Nguồn PMTiles đã thay đổi. Hãy build phiên bản mới.")
            temporary = PACK_ROOT / f"map-{uuid4().hex}"
            temporary.mkdir()
            basemap = temporary / "zone.pmtiles"
            try:
                extract_map(zone, source[0], basemap)
                checksum, size = zip_bundle(common_path, manifest, images, data["assets"], basemap)
            finally:
                basemap.unlink(missing_ok=True)
                basemap.with_suffix(".geojson").unlink(missing_ok=True)
                temporary.rmdir()
        else:
            checksum, size = zip_bundle(common_path, manifest, images, data["assets"])

        for locale in data["locales"]:
            audio = [poi["content"][locale]["audio_url"] for poi in data["pois"]]
            content = [
                {"poi_id": poi["poi_id"], **poi["content"][locale], "audio_url": "assets/" + Path(poi["content"][locale]["audio_url"]).name}
                for poi in data["pois"]
            ]
            locale_hash, locale_size = zip_bundle(
                PACK_ROOT / f"{release_id}-{locale}.zip",
                {**base, "language": locale, "content": content},
                audio,
                data["assets"],
            )
            query(
                "UPDATE offline_pack_languages SET status='ready',file_url=%s,sha256=%s,size_bytes=%s,built_at=UTC_TIMESTAMP(3) WHERE release_id=%s AND language_code=%s",
                (f"/admin/offline-packs/{release_id}/files/{locale}", locale_hash, locale_size, release_id, locale),
            )
        query(
            "UPDATE offline_pack_releases SET status='ready',common_file_url=%s,common_sha256=%s,common_size_bytes=%s,built_at=UTC_TIMESTAMP(3),error=NULL WHERE id=%s",
            (f"/admin/offline-packs/{release_id}/files/common", checksum, size, release_id),
        )
    except Exception as error:
        detail = error.detail.get("message") if isinstance(error, HTTPException) and isinstance(error.detail, dict) else None
        message = detail or "Packaging failed. Check storage and resources, then create a new version."
        query("UPDATE offline_pack_releases SET status='failed',error=%s WHERE id=%s", (message[:1000], release_id))
        query("UPDATE offline_pack_languages SET status='failed' WHERE release_id=%s AND status='building'", (release_id,))
        return

    if publisher:
        try:
            publish_release(release_id, publisher)
        except Exception as error:
            detail = error.detail.get("message") if isinstance(error, HTTPException) and isinstance(error.detail, dict) else None
            message = "Tự động phát hành thất bại. " + (detail or "Hãy thử phát hành lại.")
            query("UPDATE offline_pack_releases SET error=%s WHERE id=%s AND status='ready'", (message[:1000], release_id))


@router.get("/admin/offline-packs")
def releases(page: int = Query(1, ge=1), page_size: int = Query(100, ge=1, le=100), latest_per_zone: bool = False, user=Depends(require("offline.view"))):
    offset = (page - 1) * page_size
    if latest_per_zone:
        records = query(
            """SELECT r.id, (SELECT MAX(built_at) FROM offline_pack_releases WHERE zone_id = r.zone_id) AS latest_built_at
               FROM offline_pack_releases AS r
               JOIN (SELECT zone_id, MAX(version) AS version FROM offline_pack_releases GROUP BY zone_id) AS latest
                 ON latest.zone_id = r.zone_id AND latest.version = r.version
               ORDER BY r.zone_id LIMIT %s OFFSET %s""",
            (page_size, offset),
        )
        total = query("SELECT COUNT(DISTINCT zone_id) AS total FROM offline_pack_releases", one=True)["total"]
        items = [public({**release_record(row["id"]), "latest_built_at": row["latest_built_at"]}) for row in records]
        return {"items": items, "total": total}
    records = query("SELECT id FROM offline_pack_releases ORDER BY created_at DESC, id DESC LIMIT %s OFFSET %s", (page_size, offset))
    return {"items": [public(release_record(record["id"])) for record in records], "total": query("SELECT COUNT(*) AS total FROM offline_pack_releases", one=True)["total"]}


@router.get("/admin/offline-packs/releases")
def list_zone_releases(zone_id: str = Query(min_length=1, max_length=100), user=Depends(require("offline_pack.manage"))):
    get_record("zones", zone_id)
    records = query("SELECT id FROM offline_pack_releases WHERE zone_id=%s ORDER BY version DESC", (zone_id,))
    return {"releases": [public(release_record(record["id"])) for record in records]}


@router.post("/admin/offline-packs/releases", status_code=201)
def create_release(body: ReleaseCreate, user=Depends(require("offline_pack.manage"))):
    with mutation_lock, database.transaction():
        zone = get_record("zones", body.zone_id)
        if not zone.get("is_active"):
            fail(422, "INACTIVE_ZONE", "Select an active zone.")
        release_id = identifier("release")
        with database.connection() as connection, connection.cursor() as cursor:
            cursor.execute("SELECT id FROM zone WHERE id=%s FOR UPDATE", (body.zone_id,))
            if not cursor.fetchone():
                fail(404, "ZONE_NOT_FOUND", "Zone was not found.")
            cursor.execute("SELECT id FROM offline_pack_releases WHERE zone_id=%s AND version=%s", (body.zone_id, body.version))
            if cursor.fetchone():
                fail(409, "VERSION_EXISTS", "This version already exists for the zone.")
            cursor.execute("INSERT INTO offline_pack_releases (id,zone_id,version,status,created_by) VALUES (%s,%s,%s,'building',%s)", (release_id, body.zone_id, body.version, user["user_id"]))
        audit(user, "offline_pack.release.create", release_id, None, {"zone_id": body.zone_id, "version": body.version})
    return public(release_record(release_id))


@router.post("/admin/offline-packs/zones/{zone_id}/queue-english")
def queue_zone_english(zone_id: str, background: BackgroundTasks, user=Depends(require("offline.manage"))):
    from app.modules.audio.routes import configured

    configured()
    with mutation_lock, database.transaction():
        zone = get_record("zones", zone_id)
        if not zone.get("is_active"):
            fail(422, "INACTIVE_ZONE", "Hãy chọn khu vực đang hoạt động.")
        tasks = []
        for poi in database.fetch_all("pois", {"zone_id": zone_id, "status": "active", "is_archived": False}):
            database.lock_poi(poi["poi_id"])
            current = get_record("pois", poi["poi_id"])
            if current["is_archived"] or current["zone_id"] != zone_id:
                continue
            tasks.extend(enqueue(current, ["en"], user, background))
        if tasks:
            audit(user, "offline.queue_english", zone_id, None, {"tasks_created": len(tasks)})
    return {"tasks_created": tasks}


@router.post("/admin/offline-packs", status_code=201)
def create_background_release(body: BuildPack, background: BackgroundTasks, user=Depends(require("offline.manage"))):
    with mutation_lock, database.transaction():
        locales = sorted(set(["en", *body.locales]))
        data, checksum = snapshot(body.zone_id, locales)
        fallback_counts = {
            locale: sum(bool(poi["content"][locale].get("audio_fallback_locale")) for poi in data["pois"])
            for locale in locales if locale != "en"
        }
        publisher = user if "offline.publish" in user_permissions(user) else None
        release_id = identifier("release")
        with database.connection() as connection, connection.cursor() as cursor:
            cursor.execute("SELECT id FROM zone WHERE id=%s FOR UPDATE", (body.zone_id,))
            if not cursor.fetchone():
                fail(404, "ZONE_NOT_FOUND", "Zone was not found.")
            cursor.execute("SELECT COALESCE(MAX(version),0)+1 AS version FROM offline_pack_releases WHERE zone_id=%s", (body.zone_id,))
            version = cursor.fetchone()["version"]
            cursor.execute(
                "INSERT INTO offline_pack_releases (id,zone_id,version,created_by,source_hash,poi_count,audio_fallback_counts) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (release_id, body.zone_id, version, user["user_id"], checksum, len(data["pois"]), json.dumps(fallback_counts)),
            )
            for locale in locales:
                cursor.execute(
                    "INSERT INTO offline_pack_languages (id,release_id,language_code) VALUES (%s,%s,%s)",
                    (identifier("language"), release_id, locale),
                )
        audit(user, "offline.build", release_id, None, {"zone_id": body.zone_id, "version": version, "locales": locales})
        background.add_task(build_release, release_id, data, publisher)
    return public(release_record(release_id))


@router.post("/admin/offline-packs/releases/{release_id}/build-common")
def build_common_endpoint(release_id: str, user=Depends(require("offline_pack.manage"))):
    with mutation_lock, database.transaction():
        release = release_record(release_id)
        if release["status"] not in {"building", "failed"}:
            fail(409, "INVALID_STATE", "Common Pack can only be built for a new or failed release.")
        query("UPDATE offline_pack_releases SET status='building',error=NULL WHERE id=%s", (release_id,))
    build_common(release_id, user)
    built = release_record(release_id)
    if built["status"] != "ready" or not artifact_is_valid(release_id, "common", built["common_sha256"], built["common_size_bytes"]):
        fail(500, "PACK_BUILD_FAILED", built.get("error") or "Common Pack build failed.")
    return {"release": public(built), "common_pack": {"url": built["common_file_url"], "sha256": built["common_sha256"], "size_bytes": built["common_size_bytes"], "built_at": public({"built_at": built["built_at"]})["built_at"]}}


@router.post("/admin/offline-packs/releases/{release_id}/languages/{language_code}/build")
def build_language_endpoint(release_id: str, language_code: str, user=Depends(require("offline_pack.manage"))):
    if not re.fullmatch(r"[a-z]{2,3}(?:-[A-Z]{2})?", language_code) or not database.fetch_one("languages", {"_id": language_code, "is_active": True}):
        fail(422, "INVALID_LANGUAGE", "Choose an active language.")
    with mutation_lock, database.transaction():
        release = release_record(release_id)
        if release["status"] not in {"ready", "published"}:
            fail(409, "INVALID_STATE", "Build the Common Pack before language shards.")
        if not artifact_is_valid(release_id, "common", release["common_sha256"], release["common_size_bytes"]):
            fail(409, "RELEASE_NOT_READY", "A valid Common Pack is required before building language shards.")
        with database.connection() as connection, connection.cursor() as cursor:
            cursor.execute("INSERT INTO offline_pack_languages (id,release_id,language_code,status) VALUES (%s,%s,%s,'building') ON DUPLICATE KEY UPDATE status='building',error=NULL", (identifier("language"), release_id, language_code))
    build_language(release_id, language_code, user)
    built = release_record(release_id)
    shard = next((item for item in built["languages"] if item["language_code"] == language_code), None)
    if not shard or shard["status"] != "ready" or not artifact_is_valid(release_id, language_code, shard["sha256"], shard["size_bytes"]):
        fail(500, "PACK_BUILD_FAILED", (shard or {}).get("error") or "Language Shard build failed.")
    return {"release": public(built), "language_shard": public(shard)}


@router.get("/admin/offline-packs/releases/{release_id}")
def release_detail(release_id: str, user=Depends(require("offline_pack.manage"))):
    return public(release_record(release_id))


@router.post("/admin/offline-packs/releases/{release_id}/publish")
def publish_prd_release_endpoint(release_id: str, user=Depends(require("offline_pack.manage"))):
    with mutation_lock, database.transaction():
        release = release_record(release_id)
        if release["status"] == "published":
            return public(release)
        if release["status"] != "ready" or not artifact_is_valid(release_id, "common", release["common_sha256"], release["common_size_bytes"]):
            fail(409, "RELEASE_NOT_READY", "Release needs a valid Common Pack and at least one ready Language Shard.")
        shards = [item for item in release["languages"] if item["status"] == "ready" and artifact_is_valid(release_id, item["language_code"], item["sha256"], item["size_bytes"])]
        if not shards:
            fail(409, "RELEASE_NOT_READY", "Release needs a valid Common Pack and at least one ready Language Shard.")
        common_hash = snapshot_common(release["zone_id"])["source_hash"]
        if common_hash != release["source_hash"]:
            fail(409, "STALE_PACK", "Common source changed. Rebuild the Common Pack before publishing.")
        for shard in shards:
            shard_hash = snapshot_language(release["zone_id"], shard["language_code"])["source_hash"]
            if shard.get("source_hash") and shard_hash != shard["source_hash"]:
                fail(409, "STALE_PACK", f"The {shard['language_code']} source changed. Rebuild that shard before publishing.")
        with database.connection() as connection, connection.cursor() as cursor:
            cursor.execute("SELECT id FROM zone WHERE id=%s FOR UPDATE", (release["zone_id"],))
            cursor.fetchone()
            cursor.execute("UPDATE offline_pack_releases SET status='superseded' WHERE zone_id=%s AND status='published'", (release["zone_id"],))
            cursor.execute("UPDATE offline_pack_releases SET status='published',published_by=%s,published_at=UTC_TIMESTAMP(3),error=NULL WHERE id=%s", (user["user_id"], release_id))
        audit(user, "offline_pack.release.publish", release_id, None, {"version": release["version"]})
    return public(release_record(release_id))


def verify_bundle(release_id, part, checksum):
    if not re.fullmatch(r"[a-f0-9-]{36}", release_id) or not re.fullmatch(r"common|[a-z]{2,3}(-[A-Z]{2})?", part):
        fail(404, "NOT_FOUND", "Pack not found.")
    path = PACK_ROOT / f"{release_id}-{part}.zip"
    if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
        fail(409, "PACK_MISSING", "Pack is missing or changed. Build a new version.")
    try:
        with zipfile.ZipFile(path) as archive:
            if archive.testzip() is not None:
                fail(409, "PACK_INVALID", "Pack is damaged. Build a new version.")
            if "manifest.json" not in archive.namelist():
                fail(409, "PACK_INVALID", "Pack manifest is missing. Build a new version.")
            manifest = json.loads(archive.read("manifest.json"))
            if not isinstance(manifest, dict) or manifest.get("release_id") != release_id:
                fail(409, "PACK_INVALID", "Pack manifest does not match this release.")
    except (zipfile.BadZipFile, OSError, RuntimeError, EOFError, zlib.error, ValueError):
        fail(409, "PACK_INVALID", "Pack is damaged. Build a new version.")
    return path


def publish_release(release_id, user):
    """Publish an automatically built release and upload its artifacts to the CDN."""
    zone = query("SELECT zone_id FROM offline_pack_releases WHERE id=%s", (release_id,), one=True)
    if not zone:
        fail(404, "NOT_FOUND", "Offline release not found.")
    with mutation_lock, database.transaction():
        database.lock_zone(zone["zone_id"])
        release = release_record(release_id)
        if release["status"] == "published":
            return release
        if release["status"] != "ready":
            fail(409, "INVALID_STATE", "Only ready releases may be published.")
        newer = query(
            "SELECT id FROM offline_pack_releases WHERE zone_id=%s AND version>%s AND published_at IS NOT NULL LIMIT 1 FOR UPDATE",
            (release["zone_id"], release["version"]),
            one=True,
        )
        if newer:
            fail(409, "NEWER_PACK_PUBLISHED", "Một phiên bản mới hơn đã được phát hành. Hãy tạo gói mới.")
        _, checksum = snapshot(release["zone_id"], [item["language_code"] for item in release["languages"]])
        if checksum != release["source_hash"]:
            fail(409, "STALE_PACK", "Source content changed. Build a new version before publishing.")
        common = checked_artifact(release_id, "common", release.get("common_sha256"), release.get("common_size_bytes"))
        files = [common]
        for item in release["languages"]:
            if item["status"] != "ready":
                fail(409, "NOT_READY", "A language pack is not ready.")
            files.append(checked_artifact(release_id, item["language_code"], item.get("sha256"), item.get("size_bytes")))
        cdn_base = upload_release(files)
        with database.connection() as connection, connection.cursor() as cursor:
            cursor.execute("UPDATE offline_pack_releases SET status='superseded' WHERE zone_id=%s AND status='published'", (release["zone_id"],))
            cursor.execute(
                "UPDATE offline_pack_releases SET status='published',published_by=%s,published_at=UTC_TIMESTAMP(3),cdn_base_url=%s,error=NULL WHERE id=%s",
                (user["user_id"], cdn_base, release_id),
            )
        audit(user, "offline.publish", release_id, None, {"version": release["version"]})
    return release_record(release_id)


@router.post("/admin/offline-packs/{release_id}/publish")
def publish(release_id: str, user=Depends(require("offline.publish"))):
    return public(publish_release(release_id, user))


@router.post("/admin/offline-packs/{release_id}/withdraw")
def withdraw(release_id: str, user=Depends(require("offline.publish"))):
    with mutation_lock, database.transaction():
        release = release_record(release_id)
        if release["status"] != "published":
            fail(409, "INVALID_STATE", "Only published packs may be withdrawn.")
        query("UPDATE offline_pack_releases SET status='superseded' WHERE id=%s", (release_id,))
        audit(user, "offline.withdraw", release_id, None, {"status": "superseded"})
    return public(release_record(release_id))


@router.get("/admin/offline-packs/{release_id}/files/{part}")
def download(release_id: str, part: str, user=Depends(require("offline.view"))):
    release = release_record(release_id)
    if release["status"] not in {"ready", "published", "superseded"}:
        fail(409, "NOT_READY", "The pack is not ready for download.")
    record = next((item for item in release["languages"] if item["language_code"] == part), None)
    if part != "common" and not record:
        fail(404, "NOT_FOUND", "Language pack not found.")
    checksum = release["common_sha256"] if part == "common" else record["sha256"]
    path = verify_bundle(release_id, part, checksum)
    return FileResponse(path, media_type="application/zip", filename=path.name, headers={"Cache-Control": "private, no-store"})
