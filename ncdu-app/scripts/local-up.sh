#!/usr/bin/env bash
# local-up.sh — run ncdu-agent on a local slop server, with an isolated login.
#
# Everything here is local. The credentials file is separate from your normal login, so
# nothing touches ~/.config/slop/credentials.json, and no remote server is involved.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$HERE/data"
CREDS="$DATA/creds.yaml"
PORT="${SLOP_PORT:-18300}"
SERVER="http://slop.localhost:$PORT"

mkdir -p "$DATA"
export SLOP_SERVER="$SERVER"
export SLOP_CREDENTIALS="$CREDS"

say() { printf '\n== %s\n' "$*"; }

# 1. the server (skip if one is already listening)
if ! curl -sf -o /dev/null "$SERVER/"; then
  say "starting a local server on $PORT (fake model; use --llm pi for real answers)"
  nohup slop serve --local --llm fake --data "$DATA" \
    --admin-email admin@example.com --pidfile "$DATA/server.pid" \
    > "$DATA/server.log" 2>&1 &
  for i in $(seq 1 40); do curl -sf -o /dev/null "$SERVER/" && break; sleep 0.25; done
else
  say "using the server already listening on $PORT"
fi

# 2. a login of our own (the admin email must be one the server was started with)
EMAIL="${SLOP_EMAIL:-admin@example.com}"
if [ ! -f "$CREDS" ]; then
  say "logging in locally as $EMAIL (isolated credentials at $CREDS)"
  slop auth login --local "$EMAIL" --scopes read,write,admin
fi

# 3. the app store, an instance, a mount, and guest access for a quick look
say "store + instance + mount"
slop store new ncdu >/dev/null 2>&1 || true
slop push "$HERE" --store ncdu
slop store new ncdu1 --app ncdu --type ncdu >/dev/null 2>&1 || true
slop mount set "apps.localhost:$PORT" /ncdu ncdu1 >/dev/null
slop grant set ncdu1 @guest view >/dev/null
slop grant set ncdu1 @guest interact >/dev/null

# 4. for the agent: the app may sample for members, and the person needs a budget
say "model access (agent + sample)"
slop policy set ncdu sample @member on >/dev/null || true
slop llm set "$EMAIL" on --budget 500000 >/dev/null || true

say "ready"
printf '  app:    %s\n' "$SERVER/ncdu"
printf '  status: '; slop app status ncdu | grep -E '^broken:' || true
printf '  sign in (local form): %s/_site/login?return=/ncdu\n' "$SERVER"
printf '  stop:   kill "$(cat %s/server.pid)"   (only if this script started it)\n' "$DATA"
