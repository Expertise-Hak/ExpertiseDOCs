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

## Образы в GitHub Container Registry

При push в `dev` или `master` CI собирает образы для `linux/amd64`, проверяет их в Compose и передаёт в job `publish`. Job публикует эти же образы с полным SHA коммита в качестве тега. Для pull request выполняется только `integration`.

Выберите полный SHA из успешного прогона `publish` и загрузите оба образа с этим тегом.

```bash
commit_sha='ПОДСТАВЬТЕ_ПОЛНЫЙ_SHA'
docker pull --platform linux/amd64 "ghcr.io/expertise-hak/expertisedocs-api:$commit_sha"
docker pull --platform linux/amd64 "ghcr.io/expertise-hak/expertisedocs-frontend:$commit_sha"
```

Если пакет закрыт, перед загрузкой войдите в GHCR с учётной записью, которой выдан доступ к пакету, и токеном GitHub с правом `read:packages`. Передавайте токен через стандартный ввод.

```bash
printf '%s' "$GHCR_READ_TOKEN" | docker login ghcr.io --username "$GHCR_USERNAME" --password-stdin
```

Публикация из CI использует встроенный `GITHUB_TOKEN`. Если пакеты уже созданы отдельно от репозитория, им нужен доступ GitHub Actions для `Expertise-Hak/ExpertiseDOCs`.

## Развёртывание staging из GHCR

Автоматический запуск после публикации в dev настраивается администратором по [инструкции SSH для staging](docs/staging-ssh.md).

Сценарий рассчитан на существующий Compose-проект в `/root/ExpertiseDOCs` на Linux amd64. Нужны Docker Compose v2 с поддержкой `!reset`, Bash, curl, flock и штатные утилиты Ubuntu. Для pull используется текущая авторизация Docker в GHCR.

### Первый переход с локальной сборки

1. Сохраните копии текущего `.env`, конфигурации HTTPS и данных. Проверьте, что на сервере доступен тот же каталог проекта, из которого был запущен стек. Если стек запускали с `-p`, передайте то же имя через `COMPOSE_PROJECT_NAME`. Убедитесь, что `docker compose --profile web ps` показывает текущие контейнеры, а HTTPS на `dev.myfavteam.ru` уже работает.
2. Доставьте в этот каталог `docker-compose.deploy.yaml` и `scripts/deploy.sh` из ветки с изменениями. Сохраните текущие `docker-compose.yaml`, `.env`, профиль `web`, имя проекта и каталоги Certbot. Выберите полный SHA из успешного прогона `publish`, в котором опубликованы оба образа.
3. Выполните на сервере из корня проекта.

```bash
cd /root/ExpertiseDOCs
release_sha='ПОДСТАВЬТЕ_ПОЛНЫЙ_SHA'
bash scripts/deploy.sh "$release_sha"
curl -fsS https://dev.myfavteam.ru/ -o /dev/null
curl -fsS https://dev.myfavteam.ru/openapi.json -o /dev/null
```

Сценарий загружает оба образа до переключения, контролирует архитектуру и оставляет запас минимум 1 ГиБ до и после загрузки на разделах Docker и проекта. Для копии БД проверяется дополнительное место по текущему размеру базы. При первом переходе и при наличии новых миграций сценарий создаёт `pg_dump -Fc`, проверяет читаемость оглавления через `pg_restore --list` и сохраняет файл в `.deploy/backups/` до запуска нового API.

Compose заменяет API и frontend в том же проекте и с теми же томами. Проверяются готовность API по OpenAPI и ответ frontend через его Nginx и API-прокси. Внешний Nginx перечитывает текущую конфигурацию, чтобы сбросить кеш старых адресов. Затем сценарий проверяет HTML и OpenAPI через опубликованный HTTPS-порт на loopback с доменным именем и проверкой сертификата. Во время замены двух контейнеров возможен краткий перерыв.

### Обновления и откат

Для последующих обновлений снова выполняйте `bash scripts/deploy.sh "$release_sha"`. Для ручных команд Compose передавайте оба файла конфигурации и SHA. Команда `docker compose up --build` без файла развёртывания вернёт локальную сборку. Файл `.deploy/releases` содержит текущий и предыдущий SHA, прошедшие проверки, в этом порядке. После первого перехода предыдущего SHA ещё нет. Чтобы вернуться к прежней локальной сборке на этом этапе, понадобится сохранённый локальный образ и отдельная проверка совместимости БД.

```bash
bash scripts/deploy.sh --rollback
```

Откат переключает оба образа. Сценарий сравнивает журнал PostgreSQL и контрольные суммы применённых SQL-файлов в текущем API и целевом образе. Если они расходятся либо прежний образ не содержит применённые миграции, откат блокируется. SQL-миграции должны быть неизменяемыми и добавляться в конец последовательности. Проверка файлов не определяет совместимость данных между версиями. Перед ручным откатом после миграции согласуйте дальнейшую миграцию либо восстановление в отдельную базу и потерю записей, появившихся после резервной копии. Оригинальный том базы в ходе восстановления сохраните.

При ошибке после начала обновления файл `.deploy/attempt` содержит SHA попытки и путь к копии, если она создавалась. Успешные SHA обновляются только после проверок HTTPS и журнала миграций. Автоматический откат при ошибке отключён. Изучите состояние и логи. Чтобы вернуться к последнему успешному выпуску после сбоя, передайте его SHA явно. Команда `--rollback` выбирает второй SHA из `.deploy/releases`.

```bash
RELEASE_SHA="$release_sha" docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web ps
RELEASE_SHA="$release_sha" docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web logs --tail=100 api frontend nginx
```

Отдельно переносите важные копии за пределы VPS. На диске 10 ГБ регулярно проверяйте `df -h` и `docker system df`. Удаляйте только конкретные старые архивы и образы после сверки текущего и предыдущего SHA. Скрипт сам их не очищает.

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
