import http.client
import ipaddress
import socket
import time
from urllib.parse import quote, urljoin, urlsplit

from app.core.utils import fail
from app.modules.media.storage import IMAGE_LIMIT, checked_image


def public_image_target(url):
    try:
        parsed = urlsplit(url)
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname
                or parsed.username is not None or parsed.password is not None
                or parsed.port == 0 or port not in {80, 443}
                or any(character.isspace() or ord(character) < 32 for character in url)
                or "\\" in url or len(url) > 4096):
            raise ValueError()
        host = parsed.hostname.encode("idna").decode("ascii")
    except (ValueError, UnicodeError):
        fail(422, "INVALID_IMAGE_URL", "Use a public HTTP or HTTPS image link on port 80 or 443.")
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not addresses:
        raise OSError("No address for image host")
    for address in addresses:
        ip = ipaddress.ip_address(address[4][0])
        if not ip.is_global or ip.is_multicast or ip.is_unspecified or getattr(ip, "ipv4_mapped", None):
            fail(422, "INVALID_IMAGE_URL", "Image links must not point to private or local addresses.")
    return parsed, host, port, addresses[0][4][0]


def image_connection(scheme, host, port, address, timeout):
    cls = http.client.HTTPSConnection if scheme == "https" else http.client.HTTPConnection
    connection = cls(host, port=port, timeout=timeout)
    # Pin the validated IP while preserving the hostname for Host, TLS SNI and certificate checks.
    connection._create_connection = lambda target, timeout, source_address: socket.create_connection(
        (address, port), timeout, source_address
    )
    return connection


def download_image(url):
    deadline = time.monotonic() + 15

    def remaining():
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError()
        return seconds

    try:
        for redirect in range(4):
            parsed, host, port, address = public_image_target(url)
            connection = image_connection(parsed.scheme, host, port, address, remaining())
            try:
                path = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
                if parsed.query:
                    path += "?" + quote(parsed.query, safe="/%?:@!$&'()*+,;=-._~")
                connection.request("GET", path, headers={
                    "Accept": "image/jpeg,image/png,image/webp",
                    "Accept-Encoding": "identity",
                    "User-Agent": "TourGuide-ImageImport/1.0",
                })
                transport = connection.sock
                transport.settimeout(remaining())
                with connection.getresponse() as response:
                    if response.status in {301, 302, 303, 307, 308}:
                        location = response.getheader("Location")
                        if not location or redirect == 3:
                            fail(422, "IMAGE_DOWNLOAD_FAILED", "The image link redirects too many times.")
                        url = urljoin(url, location)
                        continue
                    if response.status != 200:
                        fail(422, "IMAGE_DOWNLOAD_FAILED", "Cannot download this image. Check the link or upload a file.")
                    content_type = (response.getheader("Content-Type") or "").split(";")[0].strip().lower()
                    if content_type not in {"", "application/octet-stream", "image/jpeg", "image/png", "image/webp"}:
                        fail(422, "INVALID_IMAGE", "Use a direct JPG, PNG or WebP image link.")
                    if response.getheader("Content-Encoding", "identity").lower() != "identity":
                        fail(422, "INVALID_IMAGE", "Use a direct JPG, PNG or WebP image link.")
                    length = response.getheader("Content-Length")
                    if length is not None and int(length) > IMAGE_LIMIT:
                        fail(422, "INVALID_IMAGE", "Images must be between 1 byte and 5 MB.")
                    chunks = bytearray()
                    # read1 returns after each network read so a slow stream cannot reset the deadline.
                    while True:
                        timeout = remaining()
                        transport.settimeout(timeout)
                        chunk = response.read1(min(64 * 1024, IMAGE_LIMIT + 1 - len(chunks)))
                        if not chunk:
                            break
                        chunks.extend(chunk)
                        if len(chunks) > IMAGE_LIMIT:
                            fail(422, "INVALID_IMAGE", "Images must be between 1 byte and 5 MB.")
                        if response.isclosed():
                            break
                    return checked_image(bytes(chunks))
            finally:
                connection.close()
    except TimeoutError:
        fail(422, "IMAGE_DOWNLOAD_TIMEOUT", "Image download timed out. Try again or upload a file.")
    except (OSError, ValueError, http.client.HTTPException):
        fail(422, "IMAGE_DOWNLOAD_FAILED", "Cannot download this image. Check the link or upload a file.")
