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

## Сборка и тесты

```bash
npm run build --prefix frontend
docker compose config --quiet
```

Для запуска существующих браузерных проверок откройте деморежим в чистом профиле браузера. Например, выполните в консоли страницы:

```js
await (await import('/tests/admin.browser.js')).testAdmin()
```

Этот сценарий включает проверки автора, секретаря, эксперта, председателя, администратора и валидации. Для отдельного прогона интерфейса откройте новый чистый профиль и выполните `await (await import('/tests/chair-ui.browser.js')).testChairUI(true)`.

Для проверки адаптивной вёрстки выполните в отдельном чистом профиле `await (await import('/tests/layout.browser.js')).testLayout()`.

[Регламент веток и релизов](CONTRIBUTING.md) · [История переноса и данные PostgreSQL](docs/migration.md)
