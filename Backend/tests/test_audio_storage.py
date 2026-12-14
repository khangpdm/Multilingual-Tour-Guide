import shutil
from uuid import uuid4
import unittest
from pathlib import Path
from unittest.mock import patch

from app.modules.audio.storage import store_audio_bytes


class AudioStorageTests(unittest.TestCase):
    def test_audio_storage_writes_mp3_without_media_storage(self):
        directory = Path.cwd() / f".test-audio-storage-{uuid4().hex}"
        try:
            with patch("app.modules.audio.storage.AUDIO_DIR", directory):
                url, checksum = store_audio_bytes(b"audio-bytes")

            self.assertRegex(url, r"^/admin/assets/[a-f0-9]{32}\.mp3$")
            path = directory / url.rsplit("/", 1)[-1]
            self.assertEqual(path.read_bytes(), b"audio-bytes")
            self.assertEqual(len(checksum), 64)
        finally:
            shutil.rmtree(directory, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
