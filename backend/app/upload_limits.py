import os

from fastapi import HTTPException, Request
from fastapi.routing import APIRoute
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.formparsers import MultiPartException


MIB = 1024 * 1024
MULTIPART_OVERHEAD_MIB = 2


def max_upload_size_mib() -> int:
    value = os.getenv("MAX_UPLOAD_SIZE_MIB", "30")
    if not value.isascii() or not value.isdecimal() or value.startswith("0"):
        raise ValueError("MAX_UPLOAD_SIZE_MIB must be a positive integer in MiB")
    return int(value)


def validate_file_size(size: int, limit_mib: int):
    if size > limit_mib * MIB:
        raise HTTPException(413, f"Размер файла превышает {limit_mib} МиБ")


class UploadLimitRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handle_limited(request: Request):
            if request.method not in {"POST", "PUT"}:
                return await handle(request)

            limit = max_upload_size_mib() + MULTIPART_OVERHEAD_MIB
            limit_bytes = limit * MIB
            too_large = f"Размер multipart-запроса превышает {limit} МиБ"
            try:
                content_length = int(request.headers.get("content-length", "0"))
            except ValueError as exc:
                raise HTTPException(400, "Недопустимый Content-Length") from exc
            if content_length > limit_bytes:
                raise HTTPException(413, too_large)

            received = 0

            async def receive():
                nonlocal received
                message = await request.receive()
                received += len(message.get("body", b""))
                if received > limit_bytes:
                    # The multipart parser closes its temporary files on this exception.
                    raise MultiPartException(too_large)
                return message

            try:
                return await handle(Request(request.scope, receive))
            except StarletteHTTPException as exc:
                if received > limit_bytes:
                    raise HTTPException(413, too_large) from exc
                raise

        return handle_limited
