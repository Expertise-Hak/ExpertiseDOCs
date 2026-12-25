# Staging. Переход на серверные сессии

Миграция 04 добавляет таблицу сессий и индекс, сохраняя строки пользователей
и заявок. API применяет её при запуске в одной транзакции с записью в
`schema_migrations`. Пользователям старого выпуска потребуется новый вход.

## Доверенная конфигурация

До первого автоматического развёртывания администратор обновляет
`/etc/expertisedocs/staging` из проверенного среза релиза. Согласуйте окно
без параллельного деплоя и сохраните предыдущие файлы в закрытом каталоге.

| Файл в доверенном каталоге | Изменение |
|---|---|
| `docker-compose.yaml` | `FORWARDED_ALLOW_IPS` по умолчанию доверяет loopback. Если API нужны IP клиента и исходная схема, разрешите только точные IP фактических доверенных прокси и проверьте HTTPS и перенаправления. |
| `nginx/templates/default.conf.template` | Внешний HTTPS-шаблон проксирует `/logout` в API. |
| `nginx/bootstrap/default.conf.template` | То же правило для профиля первичной настройки. |

Обновите оба шаблона, включая выбранный через `NGINX_CONF`. Внутренний
Nginx и миграция поставляются в образах. Доверенные `scripts/deploy.sh`,
overlay и SSH-обёртка в этом выпуске прежние. Сохраните локальные настройки,
`.env`, имя Compose-проекта, сертификаты и тома.

В административной оболочке Bash используйте действующий проект и его
текущий полный SHA. После проверки обычный reload недостаточен. Для
рендеринга шаблона entrypoint должен отработать при пересоздании Nginx.

```bash
cd /etc/expertisedocs/staging
umask 077
read -r COMPOSE_PROJECT_NAME < compose-project
read -r RELEASE_SHA previous < .deploy/releases
export COMPOSE_PROJECT_NAME RELEASE_SHA
compose() {
  docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web "$@"
}
compose config --quiet
compose run --rm --no-deps nginx nginx -t
compose up -d --force-recreate --no-deps --no-build --pull never nginx
compose exec -T nginx nginx -t
```

Пересоздание внешнего Nginx может кратко прервать HTTPS. Проверьте штатные
маршруты после запуска. Затем разрешите обычному CD обновить образы.

## Резервная копия до миграции

Deployment script создаёт `pg_dump -Fc` до запуска нового API, когда
обнаруживает новую миграцию. Он сверяет оглавление архива через
`pg_restore --list` и сохраняет файл в `.deploy/backups/`. Проверка
оглавления не заменяет пробное восстановление.

Для согласованной точки восстановления базы и файлов остановите API и
других писателей, оставив PostgreSQL работающим. Проверьте свободное место
для копий и пробного восстановления. Следующие команды выполняются в той
же административной оболочке. Контейнер API нужен для чтения тома, он
может быть остановлен.

```bash
set -euo pipefail
umask 077
mkdir -p .deploy/backups
backup_dir=$(mktemp -d .deploy/backups/pre-04.XXXXXXXX)
api_container=$(compose ps -aq api)
db_container=$(compose ps -q db)
test -n "$api_container" && test -n "$db_container"
backup_image=$(docker inspect --format '{{.Image}}' "$db_container")

compose exec -T db sh -ec   'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$backup_dir/database.dump"
test -s "$backup_dir/database.dump"
compose exec -T db pg_restore --list < "$backup_dir/database.dump" > /dev/null

docker run --rm --pull=never --network none --volumes-from "$api_container":ro   --entrypoint tar "$backup_image" -C /app/storage -cf - . > "$backup_dir/uploads.tar"
test -s "$backup_dir/uploads.tar"
tar -tf "$backup_dir/uploads.tar" > /dev/null
(cd "$backup_dir" && sha256sum database.dump uploads.tar > SHA256SUMS)
```

Храните обе копии вместе. Запишите время и SHA до обновления. Не помещайте
дамп, архив uploads и их содержимое в Git или общие журналы.

## Применение и критерии успеха

Используйте обычный доверенный деплой с полным SHA целевого образа.
Миграция выполняется через entrypoint API. Не запускайте файл SQL отдельно
на рабочей БД и не исправляйте журнал вручную. После деплоя проверьте HTTPS,
работу API, новый вход и выход на разрешённой тестовой учётной записи.
В журнале миграция должна появиться ровно один раз.

```bash
compose exec -T db sh -ec   'exec psql -X -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT filename FROM public.schema_migrations WHERE filename = '04_auth_sessions.sql';
SQL
```

## Восстановление

Если обновление остановилось, удерживайте окно развёртывания закрытым.
Сверьте `.deploy/attempt`, логи API и журнал миграций. Когда 04 есть в
журнале, прежний образ без неё не пройдёт проверку обычного `--rollback`.
Предпочтителен совместимый исправленный выпуск с той же миграцией.
Для возврата к прежней схеме восстановите копии до миграции отдельно и
согласуйте возможную потерю записей, сделанных после копии.

Предпочтительное место проверки — отдельный PostgreSQL без host-портов и
новый том uploads. На том же сервере допустима новая БД для пробного
восстановления, если хватает места и операция не мешает работающим сервисам.
Команды ниже создают только отдельную БД. Переменная `backup_dir` и функция
`compose` должны указывать на проверенную копию и действующий проект.

```bash
(cd "$backup_dir" && sha256sum -c SHA256SUMS)
restore_db="expertise_restore_$(date -u +%Y%m%d%H%M%S)"
compose exec -T db sh -ec   'test "$1" != "$POSTGRES_DB"; exec createdb -U "$POSTGRES_USER" "$1"' sh "$restore_db"
compose exec -T db sh -ec   'test "$1" != "$POSTGRES_DB"; exec pg_restore --exit-on-error --single-transaction      --no-owner --no-privileges -U "$POSTGRES_USER" -d "$1"' sh "$restore_db" < "$backup_dir/database.dump"
compose exec -T db sh -ec   'exec psql -X -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1"      -c "SELECT filename FROM public.schema_migrations ORDER BY filename"' sh "$restore_db"
```

Распакуйте uploads в новый пустой том после проверки оглавления. В
изолированном экземпляре подтвердите доступ к данным, ссылки на вложения
и работу ожидаемого API. Перед ручным переключением согласуйте SHA обоих
образов, подключение к новой БД, том uploads, роли и права. Оригинальные
БД и тома сохраните до приёмки.
