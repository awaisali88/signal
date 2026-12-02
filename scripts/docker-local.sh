#!/usr/bin/env bash
# Start Signal on the local Docker host: its own Supabase stack + the app.
#
#   bash scripts/docker-local.sh          # start / rebuild everything
#   bash scripts/docker-local.sh stop     # stop the app and the Supabase stack (data is kept)
#
# Reads .env (see docs/self-host-docker.md). Supabase CLI is pinned to 2.122.1:
# CLI 3.x no longer accepts this repo's supabase/config.toml.
set -euo pipefail
cd "$(dirname "$0")/.."

# Git Bash on Windows rewrites values that look like POSIX paths ("/login",
# "/") into Windows paths ("C:/Program Files/Git/login") when it starts a
# native program such as docker.exe, which would bake broken Clerk URLs into
# the image. Turn that conversion off for everything this script runs.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' MSYS2_ENV_CONV_EXCL='*'

SUPABASE="npx -y supabase@2.122.1"

if [[ ! -f .env ]]; then
  echo "No .env found. Copy .env.example to .env and fill it in first." >&2
  exit 1
fi

if [[ "${1:-}" == "stop" ]]; then
  docker compose down
  $SUPABASE stop
  exit 0
fi

# Export .env so the Supabase CLI sees CLERK_FRONTEND_API_DOMAIN (config.toml
# reads it via env(...)) and compose sees the build args.
set -a
# shellcheck disable=SC1091
. ./.env
set +a

# Docker hosts with many projects can run out of automatic subnets; create the
# Supabase network on a fixed one if it does not exist yet.
if ! docker network inspect supabase_network_signal >/dev/null 2>&1; then
  docker network create --subnet "${SIGNAL_SUPABASE_SUBNET:-10.201.0.0/24}" \
    --label com.supabase.cli.project=signal supabase_network_signal >/dev/null
fi

missing=()
for name in NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY CLERK_SECRET_KEY CLERK_FRONTEND_API_DOMAIN; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done
case "${AI_PROVIDER:-anthropic}" in
  anthropic) key=ANTHROPIC_API_KEY ;;
  openai) key=OPENAI_API_KEY ;;
  openrouter) key=OPENROUTER_API_KEY ;;
  *) echo "AI_PROVIDER must be anthropic, openai or openrouter" >&2; exit 1 ;;
esac
[[ -n "${!key:-}" ]] || missing+=("$key")
if (( ${#missing[@]} )); then
  echo "Missing in .env: ${missing[*]}" >&2
  exit 1
fi

$SUPABASE start
docker compose up -d --build
echo
echo "Signal:          ${NEXT_PUBLIC_APP_URL:-http://localhost:3100}"
echo "Supabase Studio: http://localhost:55423"
