import logging
import os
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
REVIEW_PREFIX = "expertisedocs/reviews/"
MATERIAL_PREFIX = "expertisedocs/materials/"
DOWNLOAD_URL_TTL_SECONDS = 15 * 60


def object_key(owner_id: int, file_id: UUID, prefix: str = FILE_PREFIX) -> str:
    return f"{prefix}{owner_id}/{file_id}"


class FileStorage:
    def __init__(self, client, bucket: str, prefix: str = FILE_PREFIX):
        self.client = client
        self.bucket = bucket
        self.prefix = prefix

    def reviews(self):
        return FileStorage(self.client, self.bucket, REVIEW_PREFIX)

    def materials(self):
        return FileStorage(self.client, self.bucket, MATERIAL_PREFIX)

    def _call(self, operation: str, owner_id: int, file_id: UUID, **kwargs):
        try:
            return getattr(self.client, operation)(
                Bucket=self.bucket, Key=object_key(owner_id, file_id, self.prefix), **kwargs
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if operation in {"head_object", "get_object"} and code in {"NoSuchKey", "NotFound", "404"}:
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

    def head(self, owner_id: int, file_id: UUID):
        return self._call("head_object", owner_id, file_id)

    def get(self, owner_id: int, file_id: UUID):
        return self._call("get_object", owner_id, file_id)

    def download_url(self, owner_id: int, file_id: UUID) -> str:
        obj = self.head(owner_id, file_id)
        filename = obj.get("Metadata", {}).get("filename", str(file_id))
        try:
            return self.client.generate_presigned_url(
                "get_object",
                Params={
                    "Bucket": self.bucket,
                    "Key": object_key(owner_id, file_id, self.prefix),
                    "ResponseContentDisposition": f"inline; filename*=UTF-8''{filename}",
                },
                ExpiresIn=DOWNLOAD_URL_TTL_SECONDS,
            )
        except (BotoCoreError, ClientError) as exc:
            logger.warning("S3 URL generation failed for %s (%s)", file_id, type(exc).__name__)
            raise HTTPException(502, "Не удалось создать ссылку на файл") from exc

    def delete(self, owner_id: int, file_id: UUID):
        self._call("delete_object", owner_id, file_id)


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
