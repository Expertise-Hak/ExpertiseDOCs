#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
root=$PWD
reports="$root/test-results"
mkdir -p "$reports"
run_dir=$(mktemp -d)
env_file="$run_dir/compose.env"
project="expertise-test-$(openssl rand -hex 8)"
export LOCAL_API_IMAGE="$project-api:local"

export POSTGRES_USER=postgres POSTGRES_DB=expertise_test
export MIGRATION_DB_USER=expertisedocs_migrator API_DB_USER=expertisedocs_app
export POSTGRES_PASSWORD MIGRATION_DB_PASSWORD API_DB_PASSWORD SECRET_KEY
POSTGRES_PASSWORD=$(openssl rand -hex 32)
MIGRATION_DB_PASSWORD=$(openssl rand -hex 32)
API_DB_PASSWORD=$(openssl rand -hex 32)
SECRET_KEY=$(openssl rand -hex 32)
export S3_BUCKET= S3_ACCESS_KEY= S3_SECRET_KEY=
export DB_PORT_PUBLISHED=0 BACKEND_PORT_PUBLISHED=0 FRONTEND_PORT_PUBLISHED=0
unset COMPOSE_PROFILES
touch "$env_file"

compose() {
  docker compose --env-file "$env_file" --project-name "$project" --file "$root/docker-compose.yaml" "$@"
}

cleanup() {
  status=$?
  trap - EXIT
  if (( status != 0 )); then
    compose ps -a > "$reports/compose-status.txt" 2>&1 || true
    compose logs --no-color > "$reports/compose.log" 2>&1 || true
  fi
  if ! compose down --volumes --rmi local; then
    status=1
  fi
  unlink "$run_dir/postgres.dump" 2>/dev/null || true
  unlink "$env_file"
  rmdir "$run_dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose config --quiet
if ! grep -Fq 'compose run --rm --no-deps migrate' "$root/scripts/deploy.sh" ||
   ! grep -Fq 'grep -Fxq migrate' "$root/ops/staging/staging-deploy"; then
  printf '%s\n' 'Trusted deployment must run and require the migration service.' >&2
  exit 1
fi
export RELEASE_SHA=0000000000000000000000000000000000000000
deploy_services=$(compose -f "$root/docker-compose.deploy.yaml" --profile web config --services)
unset RELEASE_SHA
if ! printf '%s\n' "$deploy_services" | grep -Fxq migrate; then
  printf '%s\n' 'Deployment Compose is missing the migration service.' >&2
  exit 1
fi
compose build api frontend 2>&1 | tee "$reports/compose-start.log"
compose up --wait --wait-timeout 120 db api frontend 2>&1 | tee -a "$reports/compose-start.log"
api_uid=$(compose exec -T api id -u)
[[ "$api_uid" == 10001 ]] || { printf 'API must run as UID 10001, got %s\n' "$api_uid" >&2; exit 1; }
migrate_container=$(compose ps -aq migrate)
api_container=$(compose ps -q api)
[[ -n "$migrate_container" && -n "$api_container" ]] || { printf '%s\n' 'Migration/API containers are missing' >&2; exit 1; }
migrate_image=$(docker container inspect --format '{{.Image}}' "$migrate_container")
api_image=$(docker container inspect --format '{{.Image}}' "$api_container")
[[ "$migrate_image" == "$api_image" ]] || { printf '%s\n' 'Migration and API must use the same tested image' >&2; exit 1; }
compose run --rm --no-deps migrate 2>&1 | tee -a "$reports/compose-start.log"
compose exec -T api python -c 'from pathlib import Path; p=Path("/app/storage/.permission-check"); p.write_text("ok"); p.unlink()'

db_query_for() {
  local database=$1 query=$2
  compose exec -T db sh -ec \
    'exec psql -X -A -t -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -c "$2"' \
    sh "$database" "$query"
}
backup="$run_dir/postgres.dump"
compose exec -T db sh -ec 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$backup"
[[ -s "$backup" ]] || { printf '%s\n' 'PostgreSQL backup is empty' >&2; exit 1; }
compose exec -T db pg_restore --list < "$backup" > /dev/null
restore_db="expertise_restore_${project#expertise-test-}"
compose exec -T db sh -ec 'exec createdb -U "$POSTGRES_USER" "$1"' sh "$restore_db"
compose exec -T db sh -ec \
  'exec pg_restore --exit-on-error --single-transaction --no-owner --no-privileges -U "$POSTGRES_USER" -d "$1"' \
  sh "$restore_db" < "$backup"
restored_sessions=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations WHERE filename = '04_auth_sessions.sql'")
[[ "$restored_sessions" == 1 ]] || { printf '%s\n' 'Restored backup is missing migration 04' >&2; exit 1; }
restored_chairs=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations
  WHERE filename = '05_chair_authority.sql'
    AND to_regclass('public.chair_authority_events') IS NOT NULL
    AND to_regclass('public.ix_chair_authority_latest') IS NOT NULL")
[[ "$restored_chairs" == 1 ]] || { printf '%s\n' 'Restored backup is missing chair authority migration 05' >&2; exit 1; }
restored_commissions=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations
  WHERE filename = '06_form_commissions.sql' AND to_regclass('public.form_commissions') IS NOT NULL")
[[ "$restored_commissions" == 1 ]] || { printf '%s\n' 'Restored backup is missing commission migration 06' >&2; exit 1; }
restored_history=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations
  WHERE filename IN ('07_author_details.sql', '08_submission_history.sql')
    AND to_regclass('public.form_author_details') IS NOT NULL AND to_regclass('public.form_submissions') IS NOT NULL")
[[ "$restored_history" == 2 ]] || { printf '%s\n' 'Restored backup is missing author data or history' >&2; exit 1; }
restored_opinions=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations
  WHERE filename = '09_opinion_records.sql' AND to_regclass('public.one_confirmed_opinion') IS NOT NULL")
[[ "$restored_opinions" == 1 ]] || { printf '%s\n' 'Restored backup is missing opinion history' >&2; exit 1; }
restored_editions=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations
  WHERE filename = '10_registered_conclusions.sql' AND to_regclass('public.conclusion_one_approval') IS NOT NULL")
[[ "$restored_editions" == 1 ]] || { printf '%s\n' 'Restored backup is missing registered conclusions' >&2; exit 1; }
restored_repeats=$(db_query_for "$restore_db" "SELECT count(*) FROM public.schema_migrations
  WHERE filename = '11_repeat_applications.sql'
    AND EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'form_author_details' AND column_name = 'original_id')
    AND EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'form_author_details' AND column_name = 'changes')
    AND to_regclass('public.repeat_forms_by_original') IS NOT NULL")
[[ "$restored_repeats" == 1 ]] || { printf '%s\n' 'Restored backup is missing repeat application links' >&2; exit 1; }
api_url="http://$(compose port api 8000)"
web_url="http://$(compose port frontend 80)"
curl -fsS -o /dev/null "$api_url/openapi.json"
curl -fsS -o /dev/null "$web_url/"
curl -fsS -o /dev/null "$web_url/openapi.json"

failed=0
compose run --rm --no-deps -T \
  --user 0:0 \
  --entrypoint sh \
  -v "$root/backend/tests:/app/tests:ro" \
  -v "$root/backend/requirements-test.txt:/app/requirements-test.txt:ro" \
  -v "$reports:/test-results" \
  api -ec 'python -m pip install -r requirements-test.txt &&
    python -m pytest tests -ra --junitxml=/test-results/pytest.xml' 2>&1 |
  tee "$reports/pytest.log" || failed=1

TEST_LIVE_URL="$web_url" npm test --prefix frontend 2>&1 |
  tee "$reports/playwright.log" || failed=1
if (( failed != 0 )); then
  exit "$failed"
fi

if [[ -n ${TESTED_IMAGES_DIR:-} ]]; then
  mkdir -p "$TESTED_IMAGES_DIR"
  images=()
  for service in api frontend; do
    container=$(compose ps -q "$service")
    read -r image_id image_ref < <(
      docker container inspect --format '{{.Image}} {{.Config.Image}}' "$container"
    )
    actual=$(docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$image_ref")
    if [[ "$actual" != "$image_id linux/amd64" ]]; then
      printf 'Unexpected image for %s: %s\n' "$service" "$actual" >&2
      exit 1
    fi
    printf '%s %s\n' "$image_ref" "$image_id" > "$TESTED_IMAGES_DIR/$service.image"
    images+=("$image_ref")
  done
  docker image save "${images[@]}" | gzip -1 > "$TESTED_IMAGES_DIR/images.tar.gz"
fi
