# backend
The server‑side part of the project

## Запуск

Скопируйте `.env.example` в `.env` и задайте `POSTGRES_PASSWORD` и `SECRET_KEY`. Затем выполните `docker compose up --build`. SQL-миграции применяются автоматически при первом создании тома PostgreSQL.

Документация API: `http://localhost:8000/docs`.
