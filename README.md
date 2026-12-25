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

Скопируйте `.env.example` в `.env` и заполните `POSTGRES_PASSWORD` и `SECRET_KEY` случайными значениями. Для пароля PostgreSQL используйте символы, допустимые в URL без экранирования, например результат `openssl rand -hex 24`.

```bash
docker compose up -d --build --wait
```

- Фронтенд доступен на [localhost:3000](http://localhost:3000) и обращается к FastAPI через свой Nginx.
- Бэкенд применяет ожидающие SQL-миграции перед запуском FastAPI. Через [Swagger UI](http://localhost:3000/docs) можно зарегистрировать автора запросом `POST /register`.
- Для разработки с Vite используйте `VITE_USE_MOCK=false npm run dev --prefix frontend`. Адрес FastAPI при необходимости переопределяется через `VITE_API_PROXY_TARGET`.
- Чистая база содержит начальные роли. Для работы мастера заявок загрузите утверждённые направления в справочник `fields`. [Покрытие сценариев по ролям](docs/migration.md#покрытие-сценариев).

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

На Linux для установки системных зависимостей браузера используйте `npx playwright install --with-deps chromium` из каталога `frontend`. Для запуска девяти сценариев деморежима отдельно выполните `npm test --prefix frontend`. Playwright сам запускает Vite на порту 15173, который должен быть свободен. Проверка реальной сборки включается полным прогоном.

| Уровень | Что проверяется |
| --- | --- |
| Docker Compose | Сборка API и React, запуск PostgreSQL, миграции, ответы FastAPI и Nginx и проксирование OpenAPI |
| Pytest | Контракты FastAPI через TestClient, настоящая PostgreSQL, регистрация и JWT, роли и владельцы, файлы и документы, возврат, повторная подача, назначения и мнения |
| Playwright, демо | Существующие сценарии из `frontend/tests/`, включая пять кабинетов, два сценария председателя в интерфейсе, валидацию и адаптивность. У каждого теста свой браузерный контекст |
| Playwright, реальная сборка | Регистрация через Nginx, отказ при неверном пароле, вход через интерфейс, открытие сохранённого черновика после перезагрузки |

Полный прогон создаёт отдельный проект Compose со случайным именем, случайными портами на loopback, временными секретами и чистыми томами. Скрипт использует отдельный env-файл. Pytest запускается в одноразовом контейнере API. Миграции выполняются штатным entrypoint, аутентификация проходит через зависимости приложения, а данные отдельных тестов откатываются транзакцией PostgreSQL. Загружаемые тестовые файлы хранятся во временных каталогах. При завершении скрипт удаляет созданный им стек.

GitHub Actions выполняет тот же скрипт в обязательной проверке `integration`. При ошибке любой обязательной проверки job завершается ошибкой. Pytest и Playwright запускаются оба, если сборка и проверки доступности сервисов прошли. В артефакт `integration-test-results` попадают JUnit XML, журналы прогона, HTML-отчёт Playwright, снимки экрана и трассировки неудачных браузерных тестов и логи Compose при сбое. Локально результаты находятся в `test-results/`, `frontend/test-results/` и `frontend/playwright-report/`.

[Регламент веток и релизов](CONTRIBUTING.md) · [История переноса и данные PostgreSQL](docs/migration.md)
