import io
import socket
import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from PIL import Image

from app.modules.media import remote, routes


def dns_result(address="93.184.216.34"):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443))]


def image_bytes():
    buffer = io.BytesIO()
    Image.new("RGB", (8, 6), "red").save(buffer, format="PNG")
    return buffer.getvalue()


def response_for(data, *, status=200, headers=None):
    response = MagicMock()
    response.__enter__.return_value = response
    response.status = status
    values = {"Content-Type": "image/png", **(headers or {})}
    response.getheader.side_effect = lambda key, default=None: values.get(key, default)
    response.read1.side_effect = [data, b""]
    response.isclosed.return_value = False
    return response


class ImageImportTests(unittest.TestCase):
    def setUp(self):
        self.dns = patch.object(remote.socket, "getaddrinfo", return_value=dns_result()).start()
        self.connection = patch.object(remote, "image_connection").start()
        self.addCleanup(patch.stopall)

    def download(self, response):
        self.connection.return_value.getresponse.return_value = response
        return remote.download_image("https://images.example/photo.png")

    def test_download_normalizes_image_without_browser_cors(self):
        result = self.download(response_for(image_bytes()))
        with Image.open(io.BytesIO(result)) as image:
            self.assertEqual(image.format, "JPEG")
            self.assertEqual(image.size, (8, 6))
        self.connection.return_value.close.assert_called_once()

    def test_rejects_unsafe_urls_before_connecting(self):
        for url in ["file:///etc/passwd", "https://user:pass@example.com/a", "https://example.com:8000/a",
                    "https://example.com:0/a", "https://example.com/a\n", "https://example.com\\@localhost/a"]:
            with self.subTest(url=url), self.assertRaises(HTTPException):
                remote.download_image(url)
        self.connection.assert_not_called()

    def test_completed_response_does_not_read_a_closed_socket(self):
        response = response_for(image_bytes())
        response.isclosed.return_value = True
        result = self.download(response)
        self.assertTrue(result.startswith(b"\xff\xd8"))
        response.read1.assert_called_once()

    def test_rejects_non_public_dns_including_mixed_answers(self):
        for address in ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fc00::1", "224.0.0.1", "::ffff:127.0.0.1"]:
            self.dns.return_value = dns_result() + dns_result(address)
            with self.subTest(address=address), self.assertRaises(HTTPException) as caught:
                remote.download_image("https://images.example/a")
            self.assertEqual(caught.exception.detail["code"], "INVALID_IMAGE_URL")
        self.connection.assert_not_called()

    def test_redirect_rechecks_dns_and_blocks_internal_destination(self):
        self.dns.side_effect = [dns_result(), dns_result("127.0.0.1")]
        response = response_for(b"", status=302, headers={"Location": "http://localhost/private"})
        with self.assertRaises(HTTPException):
            self.download(response)
        self.assertEqual(self.connection.call_count, 1)

    def test_relative_redirect_is_followed_and_loops_are_bounded(self):
        redirect = response_for(b"", status=302, headers={"Location": "/final.png"})
        self.connection.return_value.getresponse.side_effect = [redirect, response_for(image_bytes())]
        result = remote.download_image("https://images.example/start")
        self.assertTrue(result.startswith(b"\xff\xd8"))
        self.assertEqual(self.connection.return_value.request.call_args.args[1], "/final.png")
        self.connection.return_value.getresponse.side_effect = None
        self.connection.return_value.getresponse.return_value = redirect
        with self.assertRaises(HTTPException):
            remote.download_image("https://images.example/start")

    def test_rejects_oversize_header_and_stream(self):
        responses = [response_for(b"", headers={"Content-Length": str(remote.IMAGE_LIMIT + 1)}),
                     response_for(b"x" * (remote.IMAGE_LIMIT + 1))]
        for response in responses:
            with self.subTest(response=response), self.assertRaises(HTTPException) as caught:
                self.download(response)
            self.assertEqual(caught.exception.detail["code"], "INVALID_IMAGE")

    def test_rejects_non_images_even_when_content_type_claims_image(self):
        for response in [response_for(b"<html>oops</html>"),
                         response_for(b"html", headers={"Content-Type": "text/html"}),
                         response_for(b"", status=403)]:
            with self.subTest(response=response), self.assertRaises(HTTPException):
                self.download(response)

    def test_network_failure_and_timeout_are_readable_errors(self):
        for error, code in [(TimeoutError(), "IMAGE_DOWNLOAD_TIMEOUT"), (OSError(), "IMAGE_DOWNLOAD_FAILED")]:
            self.connection.return_value.request.side_effect = error
            with self.subTest(error=error), self.assertRaises(HTTPException) as caught:
                self.download(response_for(b""))
            self.assertEqual(caught.exception.detail["code"], code)

class ImageConnectionTests(unittest.TestCase):
    def test_connection_pins_validated_ip_and_keeps_tls_hostname(self):
        with patch.object(remote.http.client, "HTTPSConnection") as constructor, patch.object(remote.socket, "create_connection") as connect:
            connection = remote.image_connection("https", "images.example", 443, "93.184.216.34", 10)
            constructor.assert_called_once_with("images.example", port=443, timeout=10)
            connection._create_connection(("images.example", 443), 10, None)
            connect.assert_called_once_with(("93.184.216.34", 443), 10, None)


class ImageRouteTests(unittest.TestCase):
    def test_version_is_rechecked_after_download_before_writing(self):
        with patch.object(routes.database, "transaction"), patch.object(routes, "editable_poi") as editable, patch.object(routes, "download_image", return_value=b"jpg") as download, patch.object(routes, "store_bytes") as store:
            editable.side_effect = [{"images": []}, HTTPException(409, {"code": "VERSION_CONFLICT"})]
            with self.assertRaises(HTTPException) as caught:
                routes.import_image("poi", routes.ImageLink(url="https://images.example/a"), 2, {"user_id": "admin"})
            self.assertEqual(caught.exception.status_code, 409)
            download.assert_called_once()
            store.assert_not_called()

    def test_full_gallery_rejected_before_download(self):
        with patch.object(routes.database, "transaction"), patch.object(routes, "editable_poi", return_value={"images": list(range(10))}), patch.object(routes, "download_image") as download:
            with self.assertRaises(HTTPException) as caught:
                routes.import_image("poi", routes.ImageLink(url="https://images.example/a"), 2, {})
            self.assertEqual(caught.exception.detail["code"], "IMAGE_LIMIT")
            download.assert_not_called()


if __name__ == "__main__":
    unittest.main()
