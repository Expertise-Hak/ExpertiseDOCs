#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 077

fail() { printf 'Ошибка: %s\n' "$*" >&2; exit 1; }
valid_sha() { [[ $1 =~ ^[0-9a-f]{40}$ ]]; }

if (( $# != 1 )) || { [[ $1 != --rollback ]] && ! valid_sha "$1"; }; then
  fail "Использование: bash scripts/deploy.sh <полный SHA> или --rollback"
fi

cd "$(dirname "$0")/.."
state="$PWD/.deploy"
mkdir -p "$state"
exec 9>"$state/lock"
flock -n 9 || fail "Уже выполняется развёртывание"
work=$(mktemp -d "$state/work.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT

current='' previous=''
if [[ -f "$state/releases" ]]; then
  read -r current previous < "$state/releases"
  valid_sha "$current" || fail "Повреждён файл .deploy/releases"
  [[ -z "$previous" ]] || valid_sha "$previous" || fail "Повреждён предыдущий SHA"
fi
release=$1
if [[ $release == --rollback ]]; then
  [[ -n "$previous" ]] || fail "Предыдущий успешный релиз отсутствует"
  release=$previous
fi
export RELEASE_SHA=$release

compose() {
  docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web "$@"
}
db_query() {
  compose exec -T db sh -ec 'exec psql -X -A -t -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$1"
}
free_kib() { df -Pk "$1" | awk 'NR == 2 {print $4}'; }
require_space() {
  local available
  available=$(free_kib "$1")
  [[ $available =~ ^[0-9]+$ ]] && (( available >= $2 )) ||
    fail "Недостаточно места в $1: нужно минимум $2 КиБ, доступно ${available:-неизвестно}"
}
check_disk() {
  require_space "$docker_root" "$reserve_kib"
  require_space "$state" "$reserve_kib"
  if [[ -d /var/lib/containerd ]]; then
    require_space /var/lib/containerd "$reserve_kib"
  fi
}
migration_manifest() {
  docker run --rm --pull=never --network none --entrypoint sh "$1" -ec '
    cd /app/migrations
    for migration in *.sql; do
      test -f "$migration"
      sha256sum "$migration"
    done
  '
}
https_probe() {
  curl -fsS --noproxy '*' --max-time 5 --retry 10 --retry-delay 2 --retry-max-time 35 \
    --retry-all-errors --resolve "$domain:$https_port:127.0.0.1" \
    "https://$domain:$https_port$1" -o /dev/null
}

compose config --quiet
services=$(compose config --services)
if ! grep -Fxq gotenberg <<< "$services"; then
  fail "В доверенном Compose нет Gotenberg. Обновите Compose staging из проверенной ревизии dev"
fi
db_container=$(compose ps -q db)
api_container=$(compose ps -aq api)
nginx_container=$(compose ps -q nginx)
[[ -n "$db_container" && -n "$api_container" && -n "$nginx_container" ]] ||
  fail "В данном Compose-проекте должны существовать контейнеры db, api и nginx. Сверьте имя проекта"
[[ $(db_query 'SELECT 1') == 1 ]] || fail "PostgreSQL недоступен"
domain=$(compose exec -T nginx printenv DOMAIN)
[[ $domain =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || fail "Некорректный DOMAIN в Nginx"
https_binding=$(compose port nginx 443)
https_port=${https_binding##*:}
[[ $https_port =~ ^[0-9]+$ ]] || fail "Порт HTTPS внешнего Nginx не опубликован"
compose exec -T nginx nginx -t
# Validate TLS even during recovery when the upstream returns an HTTP error.
curl -sS --noproxy '*' --max-time 5 --resolve "$domain:$https_port:127.0.0.1" \
  "https://$domain:$https_port/" -o /dev/null

docker_root=$(docker info --format '{{.DockerRootDir}}')
[[ -d "$docker_root" ]] || fail "Каталог данных локального Docker недоступен: $docker_root"
reserve_kib=1048576
check_disk

printf 'Загрузка образов версии %s и сервиса конвертации\n' "$release"
compose pull --policy always api frontend migrate gotenberg
api_image="ghcr.io/expertise-hak/expertisedocs-api:$release"
frontend_image="ghcr.io/expertise-hak/expertisedocs-frontend:$release"
for image in "$api_image" "$frontend_image"; do
  [[ $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image") == linux/amd64 ]] ||
    fail "Ожидается linux/amd64: $image"
done
check_disk

# Check the actual API container even when the last deployment failed.
running_image=$(docker container inspect --format '{{.Image}}' "$api_container")
migration_manifest "$running_image" > "$work/running"
migration_manifest "$api_image" > "$work/target"
db_query 'SELECT filename FROM public.schema_migrations ORDER BY filename COLLATE "C"' > "$work/applied"
[[ -s "$work/applied" ]] || fail "Не удалось подтвердить историю миграций PostgreSQL"
applied_count=$(wc -l < "$work/applied")
awk -v count="$applied_count" 'NR <= count {print $2}' "$work/running" > "$work/running-applied"
if ! cmp -s "$work/applied" "$work/running-applied"; then
  printf 'Журнал БД и миграции текущего образа различаются:\n' >&2
  diff -u "$work/running-applied" "$work/applied" >&2 || true
  fail "Журнал PostgreSQL не соответствует миграциям текущего контейнера"
fi
head -n "$applied_count" "$work/running" > "$work/running-prefix"
head -n "$applied_count" "$work/target" > "$work/target-prefix"
cmp -s "$work/running-prefix" "$work/target-prefix" ||
  fail "Целевой образ меняет или удаляет уже применённые миграции. Нужен ручной план восстановления"
target_count=$(wc -l < "$work/target")
if [[ $1 == --rollback ]] && (( target_count != applied_count )); then
  fail "Откат потребовал бы дополнительных миграций. Нужен ручной план"
fi

backup=''
if [[ -z "$current" ]] || (( target_count > applied_count )); then
  size=$(db_query 'SELECT pg_database_size(current_database())')
  [[ $size =~ ^[0-9]+$ ]] || fail "Не удалось определить размер БД"
  require_space "$state" "$((reserve_kib + (size + 1023) / 1024))"
  mkdir -p "$state/backups"
  backup="$state/backups/$(date -u +%Y%m%dT%H%M%SZ)-$release.dump"
  [[ ! -e "$backup" ]] || fail "Файл резервной копии уже существует"
  compose exec -T db sh -ec 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$work/backup.dump"
  [[ -s "$work/backup.dump" ]] || fail "Получена пустая резервная копия"
  compose exec -T db pg_restore --list < "$work/backup.dump" > /dev/null
  mv "$work/backup.dump" "$backup"
  printf 'Резервная копия PostgreSQL: %s\n' "$backup"
fi

# Recheck after pulling and backing up, under the same lock as container replacement.
if [[ ${EXPERTISEDOCS_REQUIRE_DEV_TIP:-} == 1 ]]; then
  /usr/local/libexec/expertisedocs-dev-tip "$release" || exit 1
fi

printf '%s\t%s\n' "$release" "$backup" > "$work/attempt"
mv "$work/attempt" "$state/attempt"
printf 'Обновление API и frontend. При сбое см. %s/attempt\n' "$state"
compose run --rm --no-deps migrate
awk '{print $2}' "$work/target" > "$work/expected"
db_query 'SELECT filename FROM public.schema_migrations ORDER BY filename COLLATE "C"' > "$work/applied-after-migrate"
if ! cmp -s "$work/expected" "$work/applied-after-migrate"; then
  printf 'Migration service did not bring PostgreSQL to the target ledger:\n' >&2
  diff -u "$work/expected" "$work/applied-after-migrate" >&2 || true
  fail "Миграционный сервис не применил весь ожидаемый набор миграций; API/frontend не обновлялись"
fi
compose up -d --no-deps --no-build --pull never --wait --wait-timeout 120 gotenberg api frontend
if ! compose exec -T api python -c '
import os, time
from urllib.request import urlopen

url = os.environ.get("GOTENBERG_URL", "").strip().rstrip("/")
if not url:
    raise SystemExit(1)
for attempt in range(5):
    try:
        with urlopen(f"{url}/health", timeout=3) as response:
            if response.status == 200:
                break
    except (OSError, ValueError):
        pass
    time.sleep(2)
else:
    raise SystemExit(1)
'; then
  fail "API не может подключиться к Gotenberg. Проверьте GOTENBERG_URL и сеть conversion"
fi
compose exec -T nginx nginx -s reload
https_probe /
https_probe /openapi.json
db_query 'SELECT filename FROM public.schema_migrations ORDER BY filename COLLATE "C"' > "$work/actual"
if ! cmp -s "$work/expected" "$work/actual"; then
  printf 'Журнал БД после запуска отличается от миграций целевого образа:\n' >&2
  diff -u "$work/expected" "$work/actual" >&2 || true
  fail "Журнал PostgreSQL не соответствует целевому релизу"
fi

if [[ $release != "$current" ]]; then
  previous=$current
fi
printf '%s %s\n' "$release" "$previous" > "$work/releases"
mv "$work/releases" "$state/releases"
unlink "$state/attempt"
printf 'Релиз %s проверен через https://%s:%s\n' "$release" "$domain" "$https_port"
