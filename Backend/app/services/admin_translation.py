"""On-demand draft translations; never persist content or create audio here."""
from functools import lru_cache
from html import unescape
from threading import BoundedSemaphore
import json
import time
import urllib.parse
import urllib.request

from app.core.utils import fail

_slots = BoundedSemaphore(2)


def script_chunks(text):
    # MyMemory accepts at most 500 UTF-8 bytes, not 500 characters.
    while text:
        piece = text.encode('utf-8')[:450].decode('utf-8', errors='ignore')
        if len(piece) < len(text):
            boundary = max(piece.rfind('\n'), piece.rfind('. '), piece.rfind(' '))
            if boundary > 0:
                piece = piece[:boundary + 1]
        yield piece
        text = text[len(piece):].lstrip()


@lru_cache(maxsize=512)
def translate_chunk(chunk, target, timeout):
    query = urllib.parse.urlencode({'langpair': f'en|{target}', 'q': chunk})
    request = urllib.request.Request('https://api.mymemory.translated.net/get?' + query, headers={'User-Agent': 'MultilingualTourGuide/1.0'})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        raw = response.read(1048577)
    if len(raw) > 1048576:
        raise ValueError('Oversize translation response')
    payload = json.loads(raw)
    if str(payload.get('responseStatus')) != '200' or payload.get('quotaFinished'):
        fail(503, 'TRANSLATION_QUOTA', 'Dịch vụ dịch đang giới hạn hoặc chưa hỗ trợ ngôn ngữ này. Vui lòng thử lại sau hoặc nhập thủ công.')
    result = payload.get('responseData', {}).get('translatedText')
    if not isinstance(result, str) or not result.strip():
        raise ValueError('Missing translation')
    return unescape(result).strip()


@lru_cache(maxsize=128)
def translate_script(text, locale):
    target = {'zh': 'zh-CN'}.get(locale, locale)
    if not _slots.acquire(blocking=False):
        fail(429, 'TRANSLATION_BUSY', 'Đang có nhiều yêu cầu dịch. Vui lòng thử lại sau.')
    try:
        deadline = time.monotonic() + 45
        translated = []
        for chunk in script_chunks(text):
            if time.monotonic() >= deadline:
                raise TimeoutError('Translation deadline exceeded')
            translated.append(translate_chunk(chunk, target, 8))
        result = '\n'.join(translated)
        if len(result) > 5000:
            fail(422, 'TRANSLATION_TOO_LONG', 'Bản dịch vượt quá 5.000 ký tự. Hãy rút gọn kịch bản tiếng Anh rồi thử lại.')
        return result
    except (OSError, ValueError, TypeError, AttributeError):
        fail(503, 'TRANSLATION_UNAVAILABLE', 'Chưa dịch được kịch bản. Vui lòng thử lại hoặc nhập thủ công.')
    finally:
        _slots.release()
