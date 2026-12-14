import os
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
settings = {**dotenv_values(ROOT / ".env"), **os.environ}
ORIGINS = settings.get("ADMIN_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
MOBILE_ORIGINS = settings.get("MOBILE_ORIGINS", "http://localhost:8081,http://127.0.0.1:8081").split(",")
COOKIE = "tour_admin_session"
COOKIE_SECURE = settings.get("ADMIN_COOKIE_SECURE", "false").lower() in {"true", "1"}
SESSION_TTL_SECONDS = int(settings.get("ADMIN_SESSION_TTL_SECONDS", "28800"))
if not 300 <= SESSION_TTL_SECONDS <= 86400:
    raise RuntimeError("ADMIN_SESSION_TTL_SECONDS must be between 300 and 86400.")
PERMISSIONS = ["poi.view", "poi.create", "poi.edit", "poi.delete", "poi.assign_qr", "content.unpublish", "content.restore", "system.manage_constants", "system.manage_languages", "audit.view"]
PERMISSIONS += ["audio.view_tasks", "audio.trigger_regenerate", "audio.cancel_task", "audio.retry_task", "offline.view", "offline.manage", "offline.publish", "offline_pack.manage", "tour.manage", "tour.publish"]
MANAGEMENT_PERMISSIONS = ["user.view", "user.create", "user.edit", "user.deactivate", "role.view", "role.create", "role.assign_permission"]
PERMISSIONS += MANAGEMENT_PERMISSIONS
MEDIA_ROOT = Path(settings.get("ADMIN_MEDIA_ROOT") or str(ROOT / "media")).resolve()
BASE_DIR = ROOT
STATIC_DIR = BASE_DIR / "static"
IMAGE_DIR = STATIC_DIR / "images"
AUDIO_DIR = STATIC_DIR / "audio"
LANG_SHARD_MAX_LANGS = 3
ZONE_CACHE_TTL = 600
