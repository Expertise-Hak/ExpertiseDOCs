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

## Автоматизированное тестирование

Для полного прогона нужны Docker с Compose v2, Node.js 22, npm, Bash, curl и openssl. Запускайте команды из корня репозитория.

```bash
npm ci --prefix frontend
(cd frontend && npx playwright install chromium)
bash scripts/test.sh
```

На Linux для установки системных зависимостей браузера используйте `npx playwright install --with-deps chromium` из каталога `frontend`. Для запуска девяти сценариев деморежима отдельно выполните `npm test --prefix frontend`. Playwright сам запускает Vite на порту 15173, который должен быть свободен. Проверка реальной сборки включается полным прогоном.

| Уровень | Что проверяется |
| --- | --- |
| Docker Compose | Сборка API и React, запуск PostgreSQL, миграции, ответы FastAPI и Nginx и проксирование OpenAPI |
| Pytest | Контракты файлового API через TestClient с подменой S3, описание OpenAPI и проверка применённых миграций в PostgreSQL |
| Playwright, демо | Существующие сценарии из `frontend/tests/`, включая пять кабинетов, два сценария председателя в интерфейсе, валидацию и адаптивность. У каждого теста свой браузерный контекст |
| Playwright, реальная сборка | OpenAPI через Nginx, ответы 401 при запросе загрузки без ключа и 503 при запросе с ключом без настроенного S3 |

Полный прогон создаёт отдельный проект Compose со случайным именем, случайными портами на loopback, временными секретами и чистыми томами. Миграции выполняются штатным entrypoint. Pytest запускается в одноразовом контейнере API. Тесты Pytest подменяют операции S3, а браузерная проверка запускает API с пустыми настройками S3. При завершении скрипт удаляет созданный им стек.

GitHub Actions выполняет тот же скрипт в обязательной проверке `integration`. При ошибке любой обязательной проверки job завершается ошибкой. Pytest и Playwright запускаются оба, если сборка и проверки доступности сервисов прошли. В артефакт `integration-test-results` попадают JUnit XML, журналы прогона, HTML-отчёт Playwright, снимки экрана и трассировки неудачных браузерных тестов и логи Compose при сбое. Локально результаты находятся в `test-results/`, `frontend/test-results/` и `frontend/playwright-report/`.

[Регламент веток и релизов](CONTRIBUTING.md) · [История переноса и данные PostgreSQL](docs/migration.md)
