from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.files import router


app = FastAPI(
    title="ExpertiseDOCs",
    description="REST API для хранения файлов в Timeweb S3.",
    version="1.0.0",
    openapi_tags=[
        {
            "name": "Файлы",
            "description": "Загрузка, скачивание, замена и удаление файлов. "
            "Сервисный ключ даёт доступ ко всем файлам этого API.",
        },
    ],
)


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    errors = [
        f"{'.'.join(map(str, error['loc']))}: {error['msg']}"
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": "; ".join(errors)})


app.include_router(router)
