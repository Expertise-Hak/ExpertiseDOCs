import logging
import os
from collections.abc import Iterator
from functools import lru_cache
from typing import BinaryIO
from urllib.parse import quote
from uuid import UUID

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException


logger = logging.getLogger(__name__)
FILE_PREFIX = "expertisedocs/files/"


class FileStorage:
    def __init__(self, client, bucket: str):
        self.client = client
        self.bucket = bucket

    def _call(self, operation: str, owner_id: int, file_id: UUID, **kwargs):
        try:
            return getattr(self.client, operation)(
                Bucket=self.bucket, Key=f"{FILE_PREFIX}{owner_id}/{file_id}", **kwargs
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if operation in {"get_object", "head_object"} and (
                code in {"NoSuchKey", "NotFound", "404"}
            ):
                raise HTTPException(404, "Файл не найден") from exc
            logger.warning("S3 %s failed for %s (%s)", operation, file_id, code)
        except BotoCoreError as exc:
            logger.warning("S3 %s failed for %s (%s)", operation, file_id, type(exc).__name__)
        raise HTTPException(502, "Ошибка обращения к файловому хранилищу")

    def put(self, owner_id: int, file_id: UUID, body: BinaryIO, filename: str, content_type: str, size: int):
        self._call(
            "put_object",
            owner_id,
            file_id,
            Body=body,
            ContentLength=size,
            ContentType=content_type,
            Metadata={"filename": quote(filename, safe="")},
        )

    def require_exists(self, owner_id: int, file_id: UUID):
        self._call("head_object", owner_id, file_id)

    def get(self, owner_id: int, file_id: UUID):
        return self._call("get_object", owner_id, file_id)

    def delete(self, owner_id: int, file_id: UUID):
        self._call("delete_object", owner_id, file_id)


def iter_body(body) -> Iterator[bytes]:
    try:
        yield from body.iter_chunks(chunk_size=64 * 1024)
    finally:
        body.close()


@lru_cache(maxsize=1)
def get_file_storage() -> FileStorage:
    bucket = os.getenv("S3_BUCKET")
    access_key = os.getenv("S3_ACCESS_KEY")
    secret_key = os.getenv("S3_SECRET_KEY")
    if not all((bucket, access_key, secret_key)):
        raise HTTPException(503, "Файловое хранилище не настроено")

    client = boto3.session.Session().client(
        "s3",
        endpoint_url=os.getenv("S3_ENDPOINT", "https://s3.twcstorage.ru"),
        region_name=os.getenv("S3_REGION", "ru-1"),
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            connect_timeout=5,
            read_timeout=30,
        ),
    )
    return FileStorage(client, bucket)
