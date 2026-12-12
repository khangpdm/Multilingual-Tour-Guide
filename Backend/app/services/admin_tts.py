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
        last_error = None
        for attempt in range(3):
            audio = bytearray()
            try:
                async with asyncio.timeout(60):
                    async for chunk in edge_tts.Communicate(text, voice).stream():
                        if chunk["type"] == "audio":
                            audio.extend(chunk["data"])
                            if len(audio) > limit:
                                raise ValueError("Generated MP3 exceeds the audio size limit.")
                if audio:
                    return bytes(audio)
                last_error = RuntimeError("Edge TTS returned no audio.")
            except ValueError:
                raise
            except Exception as error:
                last_error = error
            if attempt < 2:
                await asyncio.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"Edge TTS did not return audio after 3 attempts: {last_error}")

    return asyncio.run(collect_audio())
