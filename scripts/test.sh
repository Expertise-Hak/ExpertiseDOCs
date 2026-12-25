#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
root=$PWD
reports="$root/test-results"
mkdir -p "$reports"
run_dir=$(mktemp -d)
env_file="$run_dir/compose.env"
project="expertise-test-$(openssl rand -hex 8)"

export POSTGRES_USER=postgres POSTGRES_DB=expertise_test
export POSTGRES_PASSWORD SECRET_KEY FILES_API_KEY
POSTGRES_PASSWORD=$(openssl rand -hex 32)
SECRET_KEY=$(openssl rand -hex 32)
FILES_API_KEY=$(openssl rand -hex 32)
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
  unlink "$env_file"
  rmdir "$run_dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose config --quiet
compose up --build --wait --wait-timeout 120 db api frontend 2>&1 | tee "$reports/compose-start.log"
api_url="http://$(compose port api 8000)"
web_url="http://$(compose port frontend 80)"
curl -fsS -o /dev/null "$api_url/openapi.json"
curl -fsS -o /dev/null "$web_url/"
curl -fsS -o /dev/null "$web_url/openapi.json"

failed=0
compose run --rm --no-deps -T \
  -v "$root/backend/tests:/app/tests:ro" \
  -v "$root/backend/requirements-test.txt:/app/requirements-test.txt:ro" \
  -v "$reports:/test-results" \
  api sh -ec 'python -m pip install -r requirements-test.txt &&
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
