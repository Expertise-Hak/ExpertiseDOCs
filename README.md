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

Требуются Docker с Compose и Node.js 22. Создайте локальный `.env` из шаблона и заполните `POSTGRES_PASSWORD` и `SECRET_KEY` случайными значениями. Для пароля PostgreSQL используйте символы, допустимые в URL без экранирования, например шестнадцатеричную строку.

```bash
cp .env.example .env
openssl rand -hex 24 # Значение POSTGRES_PASSWORD
openssl rand -hex 32 # Значение SECRET_KEY
```

После заполнения файла запустите API и клиент из корня проекта.

```bash
docker compose up --build --wait
npm ci --prefix frontend
VITE_USE_MOCK=false npm run dev --prefix frontend
```

- Клиент доступен по адресу [http://localhost:5173](http://localhost:5173).
- Через [Swagger UI](http://localhost:8000/docs) можно зарегистрировать автора запросом `POST /register`, затем войти с этой учётной записью из клиента.
- Для другого адреса API задайте `VITE_API_PROXY_TARGET` при запуске Vite. Для сборки под реальный API задайте `VITE_USE_MOCK=false` также при сборке. При развёртывании статических файлов нужен прокси к API на том же origin.
- Чистая база содержит начальные роли. Для заполнения заявки в реальном интерфейсе администратору базы нужно загрузить утверждённые направления в справочник `fields`.
- Покрытие реального API уже, чем у деморежима. Часть операций секретаря и эксперта, кабинет председателя и операции расширенной админ-панели остаются доступны только в демосценариях.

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

[История импорта, проверка Git и данные PostgreSQL](docs/migration.md).
