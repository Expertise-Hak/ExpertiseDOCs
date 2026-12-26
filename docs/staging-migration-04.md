# Staging. Переход на серверные сессии и ограниченную роль БД

Миграция 04 добавляет таблицу сессий и индекс, сохраняя строки пользователей
и заявок. Сервис `migrate` применяет её в одной транзакции с записью в
`schema_migrations`. FastAPI подключается к PostgreSQL ограниченной DML-ролью;
миграции запускает отдельный одноразовый контейнер с отдельной DDL-ролью.
Пользователям старого
выпуска потребуется новый вход.

## Исправление deploy `b2a33cb`

По фактической read-only диагностике staging после двух попыток:

- API уже работает из образа `...:b2a33cb`, но ledger содержит только `01_init.sql`, `02_init.sql`, `03_init.sql`;
- `public.auth_sessions` и `public.ix_auth_sessions_user_expiry` отсутствуют;
- в журнале systemd между сообщением «Обновление API и frontend» и пересозданием API/frontend не видно запуска контейнера `migrate`.

Причина — установленный root-owned `scripts/deploy.sh` не соответствует
релизу: он заменил контейнеры после удаления мигратора из API entrypoint, но
не выполнил новый одноразовый сервис `migrate`. Проверка deployment script
правильно остановила релиз, сохранив миграционный ledger. Повторные попытки
сохранили данные и создали новые backup-файлы. Ручное изменение ledger или
запуск SQL вручную не нужны.

Перед повтором релиза администратор должен установить из проверенной ревизии
новые `/usr/local/sbin/expertisedocs-staging-deploy`,
`/etc/expertisedocs/staging/scripts/deploy.sh`, `docker-compose.yaml` и
`docker-compose.deploy.yaml`. Root wrapper теперь прекращает запуск заранее,
если доверенный deploy script не содержит вызов migration service или доверенный
Compose не объявляет сервис `migrate`. Обновлённый deploy script запускает
миграцию и сверяет полный ledger **до** обновления API/frontend; если мигратор
не завершит 04, контейнеры приложения не будут заменены.

Не заменяйте `.env`, `compose-project`, `.deploy`, тома PostgreSQL/uploads,
сертификаты и Nginx-конфигурацию. Сохраните прежний wrapper, deploy script и
Compose-файлы в закрытой root-only копии. Установку выполнять, только когда
другой staging deployment не работает:

```bash
src=/root/ExpertiseDOCs
trusted=/etc/expertisedocs/staging
sha=b2a33cb0c26663575c75eae84dc59d6ddc2f3997
required_fix=215a86e9eb38d80d074ce2a25c28948cc9d1e204
set -euo pipefail
umask 077

# Выполняйте после публикации fix-ветки, но до её merge в dev, чтобы
# следующий push сразу использовал обновлённый trusted mechanism.
test -z "$(git -C "$src" status --porcelain)" || {
  echo 'Source checkout не чистый; сначала разберите локальные изменения.' >&2
  exit 1
}
git -C "$src" fetch origin fix/staging-migration-reconcile
git -C "$src" switch --detach FETCH_HEAD
git -C "$src" merge-base --is-ancestor "$required_fix" HEAD || {
  echo 'Source checkout не содержит требуемый fix-коммит.' >&2
  exit 1
}
test -f "$src/ops/staging/staging-deploy"
grep -F 'compose run --rm --no-deps migrate' "$src/scripts/deploy.sh"

if systemctl list-units --state=active --type=service --no-legend \
    'expertisedocs-staging-*.service' | grep -q .; then
  echo 'Есть активный staging deployment; дождитесь его завершения.' >&2
  exit 1
fi

backup_dir=$(mktemp -d /root/expertisedocs-staging-trusted.XXXXXXXX)
cp -a "$trusted/scripts/deploy.sh" "$trusted/docker-compose.yaml" \
  "$trusted/docker-compose.deploy.yaml" "$backup_dir/"
cp -a /usr/local/sbin/expertisedocs-staging-deploy "$backup_dir/"
chmod 0700 "$backup_dir"

install -o root -g root -m 0750 "$src/ops/staging/staging-deploy" \
  /usr/local/sbin/expertisedocs-staging-deploy.new
mv /usr/local/sbin/expertisedocs-staging-deploy.new \
  /usr/local/sbin/expertisedocs-staging-deploy
install -o root -g root -m 0700 "$src/scripts/deploy.sh" \
  "$trusted/scripts/deploy.sh.new"
mv "$trusted/scripts/deploy.sh.new" "$trusted/scripts/deploy.sh"
for file in docker-compose.yaml docker-compose.deploy.yaml; do
  install -o root -g root -m 0600 "$src/$file" "$trusted/$file.new"
  mv "$trusted/$file.new" "$trusted/$file"
done

grep -F 'compose run --rm --no-deps migrate' "$trusted/scripts/deploy.sh"
RELEASE_SHA="$sha" docker compose -f "$trusted/docker-compose.yaml" \
  -f "$trusted/docker-compose.deploy.yaml" --profile web config --services
```

В выводе Compose должны присутствовать `db`, `migrate`, `api`, `frontend`,
`nginx` и `certbot`. Сохраните путь `$backup_dir` для восстановления доверенных
файлов при необходимости. `.env` не перезаписывается.

После копирования проверьте вывод списка сервисов: в нём должен быть `migrate`.
Затем повторно запустите только упавший job `deploy` для SHA
`b2a33cb0c26663575c75eae84dc59d6ddc2f3997` из GitHub Actions. Не повторяйте
job `publish`: оба образы для SHA уже опубликованы. Deploy-обёртка повторно
проверит актуальность SHA ветки `dev`, сделает backup до миграции, применит
04 идемпотентно и обновит `.deploy/releases` только после health/TLS и ledger
проверок. `schema_migrations` руками не редактировать. Запускать старый SHA
можно, только пока он остаётся актуальным tip `dev`; иначе проверка tip
намеренно отклонит его.
Если политика команды не позволяет повторно запускать job GitHub Actions,
используйте штатный systemd запуск установленной root-owned обёртки по её
локальному регламенту. Не вызывайте `scripts/deploy.sh` с `--rollback` для
этого состояния: rollback не применяет отсутствующую миграцию.

## Доверенная конфигурация

До первого автоматического развёртывания администратор обновляет
`/etc/expertisedocs/staging` из проверенного среза релиза. Согласуйте окно
без параллельного деплоя и сохраните предыдущие файлы в закрытом каталоге.

| Файл в доверенном каталоге | Изменение |
|---|---|
| `docker-compose.yaml` | Добавляет отдельный сервис `migrate`, runtime-переменные `API_DB_USER` и `API_DB_PASSWORD`, инициализацию роли для новой БД и убирает миграции из API entrypoint. Если API нужны IP клиента и исходная схема, задайте точные доверенные proxy IP в `FORWARDED_ALLOW_IPS`. |
| `.env` | Добавьте отдельные `MIGRATION_DB_USER`, `MIGRATION_DB_PASSWORD`, `API_DB_USER` и `API_DB_PASSWORD`. Не меняйте текущие `POSTGRES_PASSWORD` и другие секреты. |
| `backend/db-init/10-runtime-role.sh` | Настраивает DML-роль при инициализации пустого PostgreSQL volume; для существующей БД выполните разовую SQL-процедуру ниже. |
| `backend/Dockerfile`, `backend/entrypoint.sh`, `backend/migrate.py` | API работает как UID 10001; DDL выполняет одноразовый контейнер с ролью `expertisedocs_migrator`, без superuser. |
| `nginx/templates/default.conf.template` | Внешний HTTPS-шаблон проксирует `/logout` в API. |
| `nginx/bootstrap/default.conf.template` | То же правило для профиля первичной настройки. |

Обновите оба шаблона, включая выбранный через `NGINX_CONF`. Сохраните имя
Compose-проекта, HTTPS и тома. Перед первым деплоем роли приложения
администратор вручную создаёт их на существующей БД; PostgreSQL volume не
пересоздаётся.

## Роли PostgreSQL

Сгенерируйте два разных пароля `MIGRATION_DB_PASSWORD` и `API_DB_PASSWORD`.
Сохраните их только в `/etc/expertisedocs/staging/.env` с правами `0600`.
Административный пароль PostgreSQL не меняйте. Добавьте в `.env`:

```dotenv
MIGRATION_DB_USER=expertisedocs_migrator
MIGRATION_DB_PASSWORD=<отдельный случайный hex-пароль>
API_DB_USER=expertisedocs_app
API_DB_PASSWORD=<отдельный случайный hex-пароль>
```

Для существующего staging volume init-скрипт автоматически не запускается.
Выполните разовую настройку в текущей БД через интерактивный `psql`. Подставьте
фактические имя базы и пользователя из существующего Compose; оба новых пароля
вводите в ответ на `\password`, не помещая их в SQL или командную строку.

```sql
CREATE ROLE expertisedocs_migrator LOGIN;
\password expertisedocs_migrator
CREATE ROLE expertisedocs_app LOGIN;
\password expertisedocs_app
ALTER DATABASE auth_db OWNER TO expertisedocs_migrator;
REASSIGN OWNED BY postgres TO expertisedocs_migrator;
ALTER SCHEMA public OWNER TO expertisedocs_migrator;
GRANT CONNECT ON DATABASE auth_db TO expertisedocs_app;
GRANT CONNECT ON DATABASE auth_db TO expertisedocs_migrator;
GRANT USAGE ON SCHEMA public TO expertisedocs_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO expertisedocs_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO expertisedocs_app;
ALTER DEFAULT PRIVILEGES FOR ROLE expertisedocs_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO expertisedocs_app;
ALTER DEFAULT PRIVILEGES FOR ROLE expertisedocs_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO expertisedocs_app;
```

Перед `REASSIGN OWNED` убедитесь, что `POSTGRES_DB` выделена только этому
приложению: команда передаёт владельцу миграций все объекты текущего владельца
в этой базе. Подставьте фактические `POSTGRES_DB` и `POSTGRES_USER` вместо
`auth_db` и `postgres`. Миграционный контейнер оставит application role только `SELECT` на
`schema_migrations`. Runtime API получает права DML на бизнес-таблицы, но не
`CREATE`, владение схемой или `SUPERUSER`. Роль миграций владеет БД, схемой и
объектами приложения, но не является `SUPERUSER`. Административные credentials
остаются у PostgreSQL и не передаются ни API, ни миграционному контейнеру.
Проверьте синтаксис Compose и только затем разрешайте автоматический deploy:

```bash
cd /etc/expertisedocs/staging
docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web config --quiet
```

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

Deployment script создаёт `pg_dump -Fc` до запуска migration-контейнера, когда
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
Миграция выполняется отдельным сервисом `migrate` до замены API. Не запускайте файл SQL отдельно
на рабочей БД и не исправляйте журнал вручную. После деплоя проверьте HTTPS,
работу API, новый вход и выход на разрешённой тестовой учётной записи.
В журнале миграция должна появиться ровно один раз.

## Диагностика неудачного деплоя

Если приложение уже Healthy, а deploy остановился на сравнении схемы, не
повторяйте SQL вручную и не меняйте `schema_migrations`. Из административной
root-сессии соберите только read-only состояние. Команды печатают SHA, имена
миграций и наличие таблицы/индекса; `.env` и значения секретов не выводятся.

```bash
cd /etc/expertisedocs/staging
set -euo pipefail
umask 077
read -r COMPOSE_PROJECT_NAME < compose-project
read -r RELEASE_SHA backup_path < .deploy/attempt
export COMPOSE_PROJECT_NAME RELEASE_SHA
compose() {
  docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web "$@"
}

printf '%s\n' '--- deploy state ---'
cat .deploy/attempt
cat .deploy/releases 2>/dev/null || true
printf '%s\n' '--- running API image ---'
api_container=$(compose ps -q api)
db_container=$(compose ps -q db)
test -n "$api_container" && test -n "$db_container"
docker inspect --format '{{.Config.Image}} {{.Image}}' "$api_container"
target_image="ghcr.io/expertise-hak/expertisedocs-api:$RELEASE_SHA"
docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$target_image"
printf '%s\n' '--- target migration manifest ---'
docker run --rm --pull=never --network none --entrypoint sh "$target_image" -ec \
  'cd /app/migrations; for migration in *.sql; do sha256sum "$migration"; done'
printf '%s\n' '--- database migration ledger and migration 04 objects ---'
compose exec -T db sh -ec \
  'exec psql -X -A -t -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT filename FROM public.schema_migrations ORDER BY filename COLLATE "C";
SELECT to_regclass('public.auth_sessions'),
       to_regclass('public.ix_auth_sessions_user_expiry');
SQL
printf '%s\n' '--- deploy service journal ---'
journalctl -u "expertisedocs-staging-$RELEASE_SHA.service" --no-pager -n 200
```

Сверьте полный ledger с manifest: строки должны идти в том же порядке и
содержать те же migration names. Для версии 04 отдельно ожидаются одна строка
`04_auth_sessions.sql`, таблица `public.auth_sessions` и индекс
`public.ix_auth_sessions_user_expiry`. Передавайте эти выводы для диагностики,
предварительно удалив из journal любые локально добавленные секретные строки.
Дамп базы и uploads не прикладывайте.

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

## Конвертация офисных файлов после обновления staging

Staging использует доверенные файлы Compose из `/etc/expertisedocs/staging`.
Публикация новых образов не обновляет эти файлы. Если в журнале загрузки
указан этап `conversion`, а у API отсутствует `GOTENBERG_URL`, сначала
проверьте наличие сервиса `gotenberg` в установленном Compose.

Из проверенной ревизии `dev` установите в доверенный каталог
`docker-compose.yaml`, `docker-compose.deploy.yaml` и `scripts/deploy.sh`
с прежними владельцами и правами по процедуре выше. Сохраните серверный
`.env`, имя Compose-проекта и тома. Адрес по умолчанию в Compose —
`http://gotenberg:3000`. Удалите из `.env` устаревшее значение
`GOTENBERG_URL`, если оно переопределяет этот адрес.

Убедитесь, что `docker compose config --services` с обоими Compose-файлами
и `--profile web` показывает `gotenberg`. Повторите штатный deploy актуального
релиза. После запуска проверьте из API доступность
`http://gotenberg:3000/health` и загрузите тестовый DOCX. Текущие PostgreSQL
и файловое хранилище используются повторно.
