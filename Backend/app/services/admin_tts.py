import asyncio

import edge_tts

from app.core.config import settings
from app.services.tts_voices import EDGE_VOICES


def uses_direct_edge_tts():
    return settings.get("TTS_PROVIDER", "").strip().lower() == "edge-tts"


def tts_available():
    return uses_direct_edge_tts() or bool(settings.get("TTS_ENDPOINT"))


def synthesize_edge_mp3(text, locale, limit):
    async def collect_audio():
        voice = EDGE_VOICES.get(locale)
        if not voice:
            raise ValueError("No Edge TTS voice is configured for this language.")
        audio = bytearray()
        async with asyncio.timeout(60):
            async for chunk in edge_tts.Communicate(text, voice).stream():
                if chunk["type"] == "audio":
                    audio.extend(chunk["data"])
                    if len(audio) > limit:
                        raise ValueError("Generated MP3 exceeds the audio size limit.")
        return bytes(audio)

    return asyncio.run(collect_audio())
