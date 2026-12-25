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

Скопируйте `.env.example` в `.env` и задайте случайные значения `POSTGRES_PASSWORD`, `MIGRATION_DB_PASSWORD`, `API_DB_PASSWORD` и `SECRET_KEY`. Для паролей БД используйте отдельные результаты `openssl rand -hex 32`, чтобы их можно было безопасно передавать в PostgreSQL URL.

```bash
docker compose up -d --build --wait
```

- Фронтенд доступен на [localhost:3000](http://localhost:3000) и обращается к FastAPI через свой Nginx.
- Отдельный одноразовый сервис `migrate` применяет ожидающие SQL-миграции ролью DDL без superuser. FastAPI работает с DML-пользователем PostgreSQL без прав superuser или `CREATE` и в контейнере с UID `10001`. Через [Swagger UI](http://localhost:3000/docs) можно зарегистрировать автора запросом `POST /register`.
- На новой пустой БД Compose создаёт `expertisedocs_migrator` и `expertisedocs_app`. Для уже существующего PostgreSQL volume один раз настройте обе роли и передачу ownership по [инструкции перехода staging](docs/staging-migration-04.md#роли-postgresql); не удаляйте volume.
- Для разработки с Vite используйте `VITE_USE_MOCK=false npm run dev --prefix frontend`. Адрес FastAPI при необходимости переопределяется через `VITE_API_PROXY_TARGET`.
- Чистая база содержит начальные роли. Для работы мастера заявок загрузите утверждённые направления в справочник `fields`. [Покрытие сценариев по ролям](docs/migration.md#покрытие-сценариев).

### Файлы в S3

В [Swagger UI](http://localhost:3000/docs) группа «Файлы S3» содержит загрузку через `POST /files/s3` и получение ссылки, замену и удаление через `GET`, `PUT` и `DELETE /files/s3/{file_id}`. Для доступа используйте JWT, полученный через `POST /login`. Каждый пользователь управляет своими файлами. `GET /files/s3/{file_id}` возвращает JSON с полем `url`. Подписанная ссылка ведёт в Timeweb S3 и действует 15 минут. Прежние маршруты загрузки файлов заявок, скачивания и авторских справок работают по прежним адресам.

Файл по ссылке отдаётся с `Content-Disposition: inline`. Если браузер поддерживает исходный формат и MIME-тип файла, он откроет его в окне просмотра.

Для подключения Timeweb возьмите `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY` и `S3_SECRET_KEY` из `SiriusDOCS/file_service/.env` и задайте их в локальном `.env`. Параметр `MAX_UPLOAD_SIZE_MIB` в `.env` задаёт максимальный размер файла для прежних загрузок и S3. Значение по умолчанию — 30 МиБ. FastAPI и Nginx добавляют к лимиту запроса 2 МиБ для multipart.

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

## Настройки комиссии на staging

| Маршрут | Минимальный состав | Кворум |
| --- | --- | --- |
| А — математическая робототехника | `COMMISSION_A_MINIMUM=3` | `COMMISSION_A_QUORUM=2` |
| Б — остальные направления | `COMMISSION_B_MINIMUM=3` | `COMMISSION_B_QUORUM=2` |

Это стартовые значения для staging. Для каждой пары требуется `1 ≤ кворум ≤ состав`.
При некорректной конфигурации сервер отклоняет новые назначения по этому маршруту.
Настройки на момент назначения фиксируются в истории. Для подготовки черновика ЭЗ
по-прежнему нужны все завершённые мнения. Проверка подписей и кворума при утверждении ЭЗ ещё не реализована.

Стандартные параметры работают и со старым Compose благодаря значениям по умолчанию в API.
Для переопределения администратор добавляет четыре строки `COMMISSION_*` из секции
`services.api.environment` в доверенный `/etc/expertisedocs/staging/docker-compose.yaml`,
задаёт значения в соседнем `.env` и проверяет конфигурацию с SHA релиза.
Новые значения применяются при пересоздании API. Обычный CD сам доверенный файл не обновляет.

## Развёртывание staging из GHCR

Автоматический запуск после публикации в dev настраивается администратором по [инструкции SSH для staging](docs/staging-ssh.md).

Сценарий рассчитан на существующий Compose-проект в `/root/ExpertiseDOCs` на Linux amd64. Нужны Docker Compose v2 с поддержкой `!reset`, Bash, curl, flock и штатные утилиты Ubuntu. Для pull используется текущая авторизация Docker в GHCR.

### Первый переход с локальной сборки

1. Сохраните копии текущего `.env`, конфигурации HTTPS и данных. Проверьте, что на сервере доступен тот же каталог проекта, из которого был запущен стек. Если стек запускали с `-p`, передайте то же имя через `COMPOSE_PROJECT_NAME`. Убедитесь, что `docker compose --profile web ps` показывает текущие контейнеры, а HTTPS на `dev.myfavteam.ru` уже работает.
2. Доставьте в этот каталог Compose-файлы, `scripts/deploy.sh`, `backend/db-init/10-runtime-role.sh`, шаблоны `nginx/` и скрипт `frontend/nginx/19-upload-limit.envsh` из ветки с изменениями. Сохраните профиль `web`, имя проекта, HTTPS, тома и текущие секреты. Добавьте новые отдельные `MIGRATION_DB_PASSWORD` и `API_DB_PASSWORD` в `.env`, затем один раз настройте DDL- и DML-роли по [инструкции](docs/staging-migration-04.md#роли-postgresql), не меняя пароль административной роли PostgreSQL. Для файлового API добавьте настройки S3 и лимит в `.env`. Выберите полный SHA из успешного прогона `publish`, в котором опубликованы оба образа.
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

Подставьте свой домен и email. Вход в приложение проверяйте после переключения на HTTPS. После успешной проверки выпуска повторите выпуск с `--force-renewal` вместо `--staging`, установите `NGINX_CONF=templates` и пересоздайте внешний Nginx.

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

На Linux для установки системных зависимостей браузера используйте `npx playwright install --with-deps chromium` из каталога `frontend`. Playwright запускает изолированные сценарии ролей, файловых адаптеров и демоинтерфейса, а при полном прогоне дополнительно проверяет реальную сборку с PostgreSQL. Playwright сам запускает Vite на порту 15173, который должен быть свободен.

| Уровень | Что проверяется |
| --- | --- |
| Docker Compose | Сборка API и React, запуск PostgreSQL, миграции, ответы FastAPI и Nginx и проксирование OpenAPI |
| Pytest | Контракты FastAPI через TestClient, настоящая PostgreSQL, регистрация и JWT, роли и владельцы, файлы и документы, возврат, повторная подача, назначения и мнения |
| Playwright, браузерные сценарии | Сценарии из `frontend/tests/`, включая пять кабинетов, два сценария председателя в интерфейсе, валидацию, адаптивность и real API adapters с проверкой доступа к файлам. У каждого теста свой браузерный контекст |
| Playwright, реальная сборка | Регистрация через Nginx, отказ при неверном пароле, вход через интерфейс, открытие сохранённого черновика после перезагрузки |

Полный прогон создаёт отдельный проект Compose со случайным именем, случайными портами на loopback, временными секретами и чистыми томами. Скрипт использует отдельный env-файл. Одноразовый сервис `migrate` применяет SQL отдельной DDL-ролью без superuser; Pytest и FastAPI подключаются только ограниченной runtime-ролью. Pytest запускается в одноразовом контейнере, данные отдельных тестов откатываются транзакцией PostgreSQL. Загружаемые тестовые файлы хранятся во временных каталогах. При завершении скрипт удаляет созданный им стек.

GitHub Actions выполняет тот же скрипт в обязательной проверке `integration`. При ошибке любой обязательной проверки job завершается ошибкой. Pytest и Playwright запускаются оба, если сборка и проверки доступности сервисов прошли. В артефакт `integration-test-results` попадают JUnit XML, журналы прогона, HTML-отчёт Playwright, снимки экрана и трассировки неудачных браузерных тестов и логи Compose при сбое. Локально результаты находятся в `test-results/`, `frontend/test-results/` и `frontend/playwright-report/`.

[Регламент веток и релизов](CONTRIBUTING.md) · [История переноса и данные PostgreSQL](docs/migration.md)
