import io
import hashlib
from uuid import uuid4

from mutagen.mp3 import MP3, HeaderNotFoundError

from app.core.config import AUDIO_DIR
from app.core.utils import fail

AUDIO_LIMIT = 15 * 1024 * 1024


def checked_mp3(data):
    if not data or len(data) > AUDIO_LIMIT:
        fail(422, "INVALID_AUDIO", "MP3 must be between 1 byte and 15 MB.")
    try:
        audio = MP3(io.BytesIO(data))
        if audio.info.length <= 0:
            raise ValueError()
    except (HeaderNotFoundError, ValueError, EOFError):
        fail(422, "INVALID_AUDIO", "The uploaded file is not a readable MP3.")
    return data


def store_audio_bytes(data: bytes):
    """Persist an MP3 in the audio-owned storage directory.

    The public asset URL stays compatible with existing POI content. Audio
    storage no longer depends on the media module's generic image writer.
    """
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    path = AUDIO_DIR / f"{uuid4().hex}.mp3"
    path.write_bytes(data)
    return f"/admin/assets/{path.name}", hashlib.sha256(data).hexdigest()
