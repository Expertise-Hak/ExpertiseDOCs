# Экспертиза-Сириус

`backend/` содержит API FastAPI и SQL-миграции PostgreSQL. `frontend/` содержит клиент React и браузерные тесты.

## Деморежим

Требуется Node.js 22 и npm. Выполните из корня проекта.

```bash
npm ci --prefix frontend
npm run dev --prefix frontend
```

Откройте [http://localhost:5173](http://localhost:5173). В деморежиме роли и заявки доступны на демонстрационных данных в браузере.

## Запуск с FastAPI

Скопируйте `.env.example` в `.env` и задайте отдельные случайные значения для `POSTGRES_PASSWORD`, `SECRET_KEY` и `FILES_API_KEY`, например с помощью `openssl rand -hex 24`. Для подключения к бакету Timeweb из SiriusDOCS перенесите `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY` и `S3_SECRET_KEY` из `SiriusDOCS/file_service/.env` в локальный `.env`. Если значения хранятся в исходном файле окружения, передавайте его вторым параметром `--env-file` при каждом запуске Compose с API.

```bash
docker compose up -d --build --wait api
```

В [Swagger UI](http://localhost:8000/docs) откройте группу «Файлы» и введите `FILES_API_KEY` через **Authorize**. HTTP-клиент передаёт этот ключ в заголовке `X-Files-API-Key`. Ключ предназначен для доверенных клиентов и даёт доступ ко всем объектам API под префиксом `expertisedocs/files/`.

| Метод и путь | Действие |
|---|---|
| `POST /files` | Принимает `multipart/form-data` с полем `file` до 30 МиБ и возвращает метаданные с UUID. |
| `GET /files/{file_id}` | Возвращает содержимое файла с именем в заголовке `Content-Disposition`. |
| `PUT /files/{file_id}` | Принимает новое поле `file`, заменяет содержимое, имя и MIME-тип с сохранением UUID и возвращает метаданные. |
| `DELETE /files/{file_id}` | Удаляет файл и возвращает его UUID. |

Бэкенд применяет SQL-миграции перед запуском и использует PostgreSQL для координации одновременных изменений файла. Старые прикладные маршруты удалены, поэтому сценарии React, которые обращаются к ним, доступны только в деморежиме.

## HTTPS

Порядок такой же, как в `med-sanatoriums-search`. Укажите домен, направленный на сервер, и откройте порты 80 и 443. В `.env` установите `DOMAIN`, `COMPOSE_PROFILES=web` и `NGINX_CONF=bootstrap`.

```bash
docker compose up -d --build
curl -I http://expertise.example.org
docker compose run --rm --entrypoint certbot certbot certonly \
  --webroot -w /var/www/certbot -d expertise.example.org \
  --email admin@example.org --agree-tos --no-eff-email --staging
```

Подставьте свой домен и email. После успешной проверки выпуска повторите выпуск с `--force-renewal` вместо `--staging`, установите `NGINX_CONF=templates` и пересоздайте внешний Nginx.

```bash
docker compose up -d --force-recreate nginx
docker compose run --rm --entrypoint certbot certbot renew --dry-run
```

Контейнер Certbot проверяет продление раз в шесть часов. Nginx перечитывает сертификаты с таким же интервалом.

## Сборка и тесты

```bash
npm run build --prefix frontend
docker compose config --quiet
cd backend
python -m pip install -r requirements-test.txt
python -m pytest -q
```

Для запуска существующих браузерных проверок откройте деморежим в чистом профиле браузера. Например, выполните в консоли страницы:

```js
await (await import('/tests/admin.browser.js')).testAdmin()
```

Этот сценарий включает проверки автора, секретаря, эксперта, председателя, администратора и валидации. Для отдельного прогона интерфейса откройте новый чистый профиль и выполните `await (await import('/tests/chair-ui.browser.js')).testChairUI(true)`.

Для проверки адаптивной вёрстки выполните в отдельном чистом профиле `await (await import('/tests/layout.browser.js')).testLayout()`.

[Регламент веток и релизов](CONTRIBUTING.md) · [История переноса и данные PostgreSQL](docs/migration.md)
