#!/usr/bin/env bash
# Builds the production Docker image, starts it, and checks that it works and is locked down.
# Uses its own project name and volume, and removes everything afterwards.
# Usage: npm run docker:test     (requires Docker Desktop running)
set -euo pipefail

cd "$(dirname "$0")/.."
PROJECT=app-smoketest
COMPOSE=(docker compose -p "$PROJECT" -f docker-compose.local.yml)
URL=http://localhost:3101
JAR="$(mktemp)"
PASS=0
FAIL=0

ok()   { echo "  ✅ $1"; PASS=$((PASS + 1)); }
bad()  { echo "  ❌ $1"; FAIL=$((FAIL + 1)); }
cleanup() {
  echo "Cleaning up..."
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$JAR"
}
trap cleanup EXIT

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running. Start Docker Desktop and try again."
  exit 1
fi

echo "1/6 Building and starting the container..."
"${COMPOSE[@]}" up -d --build

echo "2/6 Waiting for the app..."
for i in $(seq 1 30); do
  if curl -fsS "$URL/healthz" >/dev/null 2>&1; then break; fi
  sleep 1
  if [ "$i" = 30 ]; then
    echo "App did not start. Logs:"
    "${COMPOSE[@]}" logs server
    exit 1
  fi
done
ok "app answers on /healthz"

echo "3/6 Security headers and access control..."
HEADERS="$(curl -sSI "$URL/")"
grep -qi "content-security-policy: default-src 'self'" <<<"$HEADERS" && ok "CSP header" || bad "CSP header missing"
grep -qi "x-frame-options: DENY" <<<"$HEADERS" && ok "X-Frame-Options header" || bad "X-Frame-Options missing"
grep -qi "referrer-policy: no-referrer" <<<"$HEADERS" && ok "Referrer-Policy header" || bad "Referrer-Policy missing"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/api/me")" = 401 ] && ok "API blocked without login" || bad "API reachable without login"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/../package.json")" != 200 ] && ok "no path traversal" || bad "path traversal possible"

echo "4/6 Login with a personal link..."
LINK="$("${COMPOSE[@]}" exec -T server node --disable-warning=ExperimentalWarning src/cli.js create-admin "SmokeAdmin" | grep -o 'http://[^ ]*' | head -1)"
[ -n "$LINK" ] && ok "create-admin printed a link" || bad "create-admin gave no link"
curl -s -o /dev/null -c "$JAR" "$LINK"
[ "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$URL/api/me")" = 200 ] && ok "login link works" || bad "login link failed"

echo "5/6 Container hardening..."
UID_IN="$("${COMPOSE[@]}" exec -T server id -u | tr -d '\r')"
[ "$UID_IN" != 0 ] && ok "runs as non-root (uid $UID_IN)" || bad "runs as root"
if "${COMPOSE[@]}" exec -T server sh -c 'touch /app/hack' >/dev/null 2>&1; then bad "app files are writable"; else ok "app files are read-only"; fi
"${COMPOSE[@]}" exec -T server sh -c 'touch /data/.write-test && rm /data/.write-test' && ok "data folder is writable" || bad "data folder not writable"

echo "6/6 Data survives a restart..."
"${COMPOSE[@]}" restart server >/dev/null
for i in $(seq 1 30); do curl -fsS "$URL/healthz" >/dev/null 2>&1 && break; sleep 1; done
[ "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$URL/api/me")" = 200 ] && ok "still logged in after restart (database kept)" || bad "data lost on restart"

echo
echo "Result: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
