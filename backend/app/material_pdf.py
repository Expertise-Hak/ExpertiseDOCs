import os
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from fastapi import HTTPException
from pypdf import PdfReader

from app.upload_limits import MIB, max_upload_size_mib


def validate_pdf(stream):
    try:
        reader = PdfReader(stream)
        if reader.is_encrypted or not len(reader.pages):
            raise ValueError("A readable PDF must have pages")
        return reader
    except Exception as exc:
        raise HTTPException(422, "Не удалось открыть PDF. Загрузите читаемый PDF без пароля.") from exc


def convert_to_pdf(content: bytes, suffix: str) -> bytes:
    if suffix == ".pdf":
        validate_pdf(BytesIO(content))
        return content

    endpoint = os.getenv("GOTENBERG_URL", "").strip()
    if not endpoint:
        raise HTTPException(503, "Конвертер не настроен: в API отсутствует GOTENBERG_URL. Можно загрузить готовый PDF.")
    boundary = uuid4().hex
    header = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="files"; '
        f'filename="material{suffix}"\r\nContent-Type: application/octet-stream\r\n\r\n'
    ).encode("ascii")
    request = Request(
        endpoint.rstrip("/") + "/forms/libreoffice/convert",
        data=header + content + f"\r\n--{boundary}--\r\n".encode("ascii"),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=50) as result:
            limit = max_upload_size_mib() * MIB
            pdf = result.read(limit + 1)
    except HTTPError as exc:
        with exc:
            if 400 <= exc.code < 500 and exc.code != 429:
                raise HTTPException(422, "Не удалось преобразовать документ. Экспортируйте его в PDF и загрузите снова.") from exc
        raise HTTPException(503, "Конвертация временно недоступна. Повторите попытку или загрузите PDF.") from exc
    except (URLError, OSError) as exc:
        raise HTTPException(503, "Конвертация временно недоступна. Повторите попытку или загрузите PDF.") from exc
    if len(pdf) > limit:
        raise HTTPException(422, "После конвертации PDF слишком велик. Уменьшите файл и загрузите его снова.")
    validate_pdf(BytesIO(pdf))
    return pdf


def prepared_path(original: Path) -> Path:
    return original.with_name(original.name + ".review.pdf")


def material_pdf_path(original: Path) -> Path:
    if not original.is_file():
        raise HTTPException(404, "Материал отсутствует в хранилище")
    suffix = original.suffix.casefold()
    if suffix == ".pdf":
        return original
    target = prepared_path(original)
    if not target.is_file():
        pdf = convert_to_pdf(original.read_bytes(), suffix)
        # Existing materials can be first opened concurrently. Keep the first PDF
        # that becomes available so subsequent drafts always use the same pages.
        with NamedTemporaryFile(dir=original.parent) as temp:
            temp.write(pdf)
            temp.flush()
            try:
                os.link(temp.name, target)
            except FileExistsError:
                pass
    return target
