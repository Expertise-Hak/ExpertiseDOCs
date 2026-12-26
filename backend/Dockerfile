FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY ./app ./app
COPY ./migrations ./migrations
COPY migrate.py entrypoint.sh create_admin.py ./
# Normalize the script and make the app readable by the runtime user even with a restrictive build-context umask.
RUN sed -i 's/\r$//' ./entrypoint.sh \
    && chmod -R a+rX ./app ./migrations \
    && chmod 0644 ./entrypoint.sh ./migrate.py ./create_admin.py \
    && mkdir -p /app/storage \
    && chown 10001:10001 /app/storage
VOLUME ["/app/storage"]
USER 10001:10001

ENTRYPOINT ["sh", "./entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
