"""Validate uploaded images and store only sanitized, private PNG files."""

import logging
import os
from io import BytesIO
from uuid import uuid4

from fastapi import HTTPException, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image, ImageOps
from starlette.types import ASGIApp, Receive, Scope, Send


MAX_PHOTO_BYTES = 2 * 1024 * 1024
MAX_UPLOAD_BYTES = MAX_PHOTO_BYTES + 64 * 1024  # Includes multipart fields and headers.
MAX_SOURCE_PIXELS = 16_000_000
AVATAR_SIZE = (512, 512)
IMAGE_TYPES = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
logger = logging.getLogger(__name__)


class AvatarUploadLimit:
    """Bound the upload body before the multipart parser can spool files."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if (
            scope["type"] != "http"
            or scope["method"] != "PUT"
            or scope["path"].rstrip("/") != "/me/avatar/photo"
        ):
            await self.app(scope, receive, send)
            return

        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > MAX_UPLOAD_BYTES:
                await JSONResponse(
                    status_code=413, content={"detail": "The upload exceeds the request size limit."}
                )(scope, receive, send)
                return
            body.extend(chunk)
            if not message.get("more_body", False):
                break

        async def replay():
            nonlocal body
            if body is None:
                return await receive()
            data = bytes(body)
            body = None
            return {"type": "http.request", "body": data}

        await self.app(scope, replay, send)


def sanitized_photo(file: UploadFile) -> bytes:
    image_format = IMAGE_TYPES.get(file.content_type)
    if image_format is None:
        raise HTTPException(status_code=415, detail="Choose a JPEG, PNG or WebP image.")
    data = file.file.read(MAX_PHOTO_BYTES + 1)
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(status_code=413, detail="The photo must be at most 2 MiB.")

    try:
        with Image.open(BytesIO(data), formats=[image_format]) as source:
            if (
                source.width > 4096
                or source.height > 4096
                or source.width * source.height > MAX_SOURCE_PIXELS
            ):
                raise HTTPException(status_code=422, detail="The photo dimensions are too large.")
            if getattr(source, "is_animated", False):
                raise HTTPException(status_code=422, detail="Animated photos are not supported.")
            source.verify()
        with Image.open(BytesIO(data), formats=[image_format]) as source:
            source.load()
            with ImageOps.exif_transpose(source) as oriented:
                oriented.thumbnail(AVATAR_SIZE)
                with Image.new("RGBA", oriented.size) as clean:
                    with oriented.convert("RGBA") as pixels:
                        clean.paste(pixels)
                    output = BytesIO()
                    clean.save(output, format="PNG")
                    return output.getvalue()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(status_code=422, detail="Invalid photo or image type mismatch.") from None


def photo_path(directory, key):
    return directory / f"{key}.png"


def store_photo(directory, data: bytes) -> str:
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    key = uuid4().hex
    path = photo_path(directory, key)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
    descriptor = os.open(path, flags, 0o600)
    try:
        with os.fdopen(descriptor, "wb") as destination:
            destination.write(data)
    except Exception:
        discard_photo(directory, key)
        raise
    return key


def discard_photo(directory, key):
    try:
        photo_path(directory, key).unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not remove a retired profile photo.")
