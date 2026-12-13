#!/usr/bin/env bash
# Dedicated Slop Desktop development profile. The fixture launcher is independent.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd -P)
slop=$(cd "$here/../../slop-worktrees/ncdu-hostfs" && pwd -P)
fail() { echo "$*" >&2; exit 1; }
action=${1:-}
if (($#)); then shift; fi
profile=
port=
exclude=()
while (($#)); do
  case "$1" in
    --profile)
      [[ ${2:-} =~ ^[a-z][a-z0-9-]*$ ]] || fail 'Use a lowercase profile name'
      profile=$2; shift 2 ;;
    --port)
      [[ $action = start && ${2:-} =~ ^[1-9][0-9]{0,4}$ && $2 -le 65535 ]] || fail 'Set a valid port at start'
      port=$2; shift 2 ;;
    --exclude)
      [[ $action = start && -n ${2:-} ]] || fail 'Set an exclusion at start'
      exclude+=("$2"); shift 2 ;;
    *) break ;;
  esac
done
state="$here/state"
session=ncdu-private
options=()
if [[ -n $profile ]]; then
  state="/var/tmp/ncdu-$(id -u)-$profile"
  session="ncdu-profile-$profile"
  options=(--profile "$profile")
  if [[ $action = start ]]; then
    [[ -n $port ]] || fail 'Specify --port for a new named profile'
  else
    [[ ! -L $state && -d $state && -O $state && $(stat -c %a "$state") = 700 ]] || fail 'Missing or unsafe profile directory'
    port=$(<"$state/port")
    [[ $port =~ ^[1-9][0-9]{0,4}$ ]] || fail 'Invalid saved port'
  fi
else
  [[ -z $port ]] || fail 'A custom port requires --profile'
  port=18320
fi
set -- "$action" "$@"
server="http://slop.localhost:$port"
unset SLOP_TOKEN SLOP_DESKTOP_SECRET
export SLOP_CONFIG="$state/client.yml" SLOP_CREDENTIALS="$state/login.json" SLOP_SERVER="$server"
export NO_PROXY='*' no_proxy='*'
cd "$slop"
cli() { go run -tags sqlite_fts5 ./cmd/slop --server "$server" "$@"; }
check_root() {
    label=$(python3 - "$state/server.yaml" <<'PY'
import json,os,sys
c=json.load(open(sys.argv[1]))['actors']['hostfs']
s=os.stat(c['path'])
if c['root']!=f"lab-{s.st_dev}-{s.st_ino}": sys.exit('Directory identity changed')
print(c['root'])
PY
)
}
publish() {
  local bundle app
  bundle=$(mktemp -d "$state/bundle.XXXXXX")
  app="$here/../ncdu-app"
  mkdir "$bundle"/{lib,ui,sql}
  cp "$here"/{actor.js,app.json} "$app/index.html" "$bundle/"
  cp "$app"/lib/{components,disk,dock,docs,fmt,guard,ir,md,pure,query,spec,workbench}.js "$bundle/lib/"
  cp "$app"/ui/{agent.js,bridge.js,eval-worker.js,h.js,layout.js,main.js,styles.css,threads.js,tile.js,treemap.js,views.js} "$bundle/ui/"
  cp "$app"/sql/00{1_index,2_results,4_walk}.sql "$bundle/sql/"
  python3 "$here/worker.py" "$bundle"
  version=$(cli push "$bundle" --store ncdu -o json | python3 -c 'import json,sys;print(int(json.load(sys.stdin)["n"]))')
}
grant() {
  cli app status ncdu1 -o json | python3 -c '
import sys,json
s=json.load(sys.stdin)
if s["n"]!=int(sys.argv[1]) or s["broken"] or s.get("failedN"):
    sys.exit("Snapshot did not activate. Check app status ncdu1.")' "$version"
  cli app trust ncdu hostfs --config "{\"store\":\"ncdu1\",\"version\":$version,\"root\":\"$label\"}" >/dev/null
  echo "Installed ncdu workbench snapshot $version"
}
show_login() {
  local page="$state/login.html" dest temp
  if [[ -n $profile ]]; then
    # A confined browser may have a private /var/tmp. Publish only the short-lived
    # HTML handoff, never a symlink to the server profile or a token in argv.
    dest="$here/state"
    if [[ ! -d $dest ]]; then
      dest="$here/sign-in"
      mkdir -p "$dest"
    fi
    [[ ! -L $dest && -O $dest && $(stat -c %a "$dest") = 700 ]] || fail 'Unsafe sign-in directory'
    temp=$(mktemp "$dest/login-$profile.XXXXXXXX")
    cat "$page" > "$temp"
    page="$dest/login-$profile.html"
    mv -fT "$temp" "$page"
  fi
  echo "Open file://$page within two minutes. Follow both links in order. Keep the page private."
  if [[ ${1:-} = --open ]]; then
    xdg-open "$page"
  fi
}
launch() {
  tmux new-session -d -s "$session" bash "$here/run.sh" _serve "${options[@]}" "$1"
  echo "Starting in tmux session $session"
  until [[ -f $state/ready ]]; do
    tmux has-session -t "=$session" 2>/dev/null || fail "Startup failed. Inspect $state/start.log"
    sleep 1
  done
  show_login
}
case "${1:-}" in
  start)
    [[ $# = 2 ]] || fail 'start requires an absolute directory'
    [[ ! -e $state ]] || fail 'Existing profile. Use restart or retire the profile explicitly.'
    python3 - "$2" "$state" "$port" "$here/state" "${exclude[@]}" <<'PY'
import json, os, pwd, socket, sys
root, profile, port, original, *exclude = sys.argv[1:]
if not os.path.isabs(root) or os.path.realpath(root) != root or root == '/' or not os.path.isdir(root):
    sys.exit('Choose a canonical absolute directory without symlinks')
if os.path.commonpath([root,profile]) in (root,profile):
    sys.exit('Keep the scan and the profile separate')
if root == pwd.getpwuid(os.getuid()).pw_dir:
    exclude.extend([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".config",
                    ".password-store", ".local/share/keyrings", ".local/share/kwalletd",
                    ".mozilla", ".thunderbird", ".codex", ".claude", ".pi", ".pki",
                    ".netrc", ".git-credentials", ".npmrc", ".env"])
for private in (original, os.path.join(os.path.dirname(original), "sign-in")):
    if os.path.commonpath([root, private]) == root:
        exclude.append(os.path.relpath(private, root))
if any(any(part in ("", ".", "..") for part in name.split("/")) for name in exclude):
    sys.exit("Exclusions must be clean root-relative paths")
with socket.socket() as probe:
    probe.bind(("127.0.0.1",int(port)))
st=os.stat(root)
os.mkdir(profile,0o700)
with open(profile+'/port','x') as f: f.write(port+'\n')
config=dict(listen='127.0.0.1:'+port,data=profile+'/data',desktop=dict(owner_email='owner@desktop.local'),
            actors=dict(hostfs=dict(root=f"lab-{st.st_dev}-{st.st_ino}",path=root,exclude=sorted(set(exclude)))),eval=dict(access='admins'))
with open(profile+'/server.yaml','x') as f: json.dump(config,f)
PY
    launch fresh ;;
  enable-pi)
    [[ -f $state/ready ]] || fail 'Server is not ready'
    python3 - "$state/server.yaml" <<'PYCONFIG'
import sys, json, pathlib
p = pathlib.Path(sys.argv[1])
config = json.loads(p.read_text())
config.update(llm='pi', pi=dict(models={tier:'lunaroute/deepseek-4.1-flash:'+level
              for tier,level in [('quick','low'),('default','medium'),('complex','xhigh')]}))
tmp = p.with_suffix('.tmp')
tmp.write_text(json.dumps(config))
tmp.replace(p)
PYCONFIG
    "$here/run.sh" stop "${options[@]}"
    "$here/run.sh" restart "${options[@]}"
    cli policy set ncdu sample @member on >/dev/null
    # Match Slop Desktop's grantLLM. Omitting --budget grants unlimited usage.
    cli llm set owner@desktop.local on >/dev/null ;;
  deploy)
    [[ -f $state/ready ]] || fail 'Server is not ready'
    check_root
    cli call ncdu1 scan.status '{}' -o json | python3 -c '
import json,sys
s=json.load(sys.stdin)
if not s["available"] or s["state"]=="running": sys.exit("Need active grant and idle scanner")'
    publish
    grant ;;
  restart)
    [[ -f $state/installed ]] || fail 'No installed profile'
    [[ ! -f $state/server.pid && ! -f $state/ready ]] || fail 'Stop the existing session first'
    launch resume ;;
  _serve)
    exec >>"$state/start.log" 2>&1
    check_root
    secret=$(openssl rand -hex 32)
    SLOP_DESKTOP_SECRET="$secret" go run -tags sqlite_fts5 ./cmd/slop serve --config "$state/server.yaml" --pidfile "$state/server.pid" &
    child=$!
    cleanup() {
      if kill -0 "$child" 2>/dev/null && [[ -f $state/server.pid ]]; then
        kill -TERM "$(cat "$state/server.pid")" 2>/dev/null || true
      fi
      wait "$child" 2>/dev/null || true
      rm -f "$state/ready" "$state/login.html" "$state/login.tmp"
    }
    trap cleanup EXIT
    trap 'exit 0' TERM INT HUP
    until [[ -s $state/server.pid ]]; do kill -0 "$child" || exit 1; sleep 1; done
    if [[ $2 = fresh ]]; then
      SLOP_DESKTOP_SECRET="$secret" cli auth desktop --remote '' >/dev/null
      cli store new ncdu >/dev/null
      publish
      cli store new ncdu1 --app ncdu --type ncdu >/dev/null
      cli mount set "apps.localhost:$port" /ncdu ncdu1 >/dev/null
      grant
      touch "$state/installed"
    fi
    cli call ncdu1 scan.status '{}' >/dev/null
    # Keep the launch secret only in this supervisor's memory. USR1
    # interrupts Bash wait, so resume waiting after each handoff.
    refresh_login() {
      [[ -s $state/server.pid ]] && kill -0 "$child" || return 1
    # Pass the freshly generated launch secret on stdin, never on a command line.
    printf '%s' "$secret" | python3 - "$port" 3<&0 <<'PY' > "$state/login.tmp" || return 1
import http.client,html,json,sys
port=int(sys.argv[1])
conn=http.client.HTTPConnection('127.0.0.1',port)
conn.request('POST','/auth/desktop/handoff',json.dumps({'return':'/'}),
             {'Host':f'slop.localhost:{port}','Authorization':'Desktop '+open(3).read(),'Content-Type':'application/json'})
result=conn.getresponse()
if result.status!=200: sys.exit('Desktop sign-in failed')
url=json.load(result)['url']
if not url.startswith(f'http://slop.localhost:{port}/auth/desktop/callback?'): sys.exit('Invalid sign-in destination')
print('<meta name="referrer" content="no-referrer"><h1>Private disk usage</h1>')
print('<p><a target="_blank" rel="noreferrer" href="'+html.escape(url)+'">1. Sign in as owner</a> in a new tab. Return here after sign-in.</p>')
print(f'<a href="http://apps.localhost:{port}/_site/login?return=/ncdu">2. Open disk usage</a>')
PY
      mv "$state/login.tmp" "$state/login.html"
    }
    refresh_login
    trap 'refresh_login || echo "Could not refresh owner login" >&2' USR1
    echo "$$" > "$state/ready"
    while kill -0 "$child" 2>/dev/null; do
      wait "$child" || true
    done ;;
  login)
    [[ $# = 1 || ( $# = 2 && $2 = --open ) ]] || fail 'Use login [--profile NAME] [--open]'
    [[ -s $state/ready ]] || fail 'Restart once to enable login renewal'
    supervisor=$(tmux list-panes -t "=$session" -F '#{pane_pid}')
    [[ $supervisor = "$(cat "$state/ready")" ]] || fail 'Private supervisor mismatch'
    old=$(stat -c %i "$state/login.html")
    kill -USR1 "$supervisor"
    # Bound the local handoff wait to avoid hanging on a failed server.
    for ((i=0; i<100; i++)); do
      if [[ $(stat -c %i "$state/login.html") != "$old" ]]; then
        show_login "${2:-}"
        exit 0
      fi
      sleep 0.1
    done
    fail 'Login renewal failed. Inspect state/start.log' ;;
  cli) shift; [[ -f $state/ready ]] || fail 'Server is not ready'; cli "$@" ;;
  stop)
    tmux has-session -t "=$session" || fail 'No session'
    [[ -f $state/ready ]] || fail 'Startup still in progress'
    kill -TERM "$(cat "$state/server.pid")"
    while tmux has-session -t "=$session" 2>/dev/null; do sleep 1; done ;;
  purge)
    [[ ${2:-} = --confirm-private-profile ]] || fail 'Purge removes the private index and credentials. Pass --confirm-private-profile to proceed.'
    if tmux has-session -t "=$session" 2>/dev/null || [[ -e $state/server.pid ]]; then fail 'Stop the private server first'; fi
    # Fixed path only. Never remove any location taken from the scanned tree.
    python3 - "$state" <<'PY'
from pathlib import Path
import shutil,sys
p=Path(sys.argv[1])
if p.is_symlink() or not (p/'server.yaml').is_file() or not shutil.rmtree.avoids_symlink_attacks:
    sys.exit('Expected an isolated private profile')
shutil.rmtree(p)
PY
    ;;
  *) fail 'Use start [--profile NAME --port PORT] [--exclude RELATIVE_PATH] /directory or login|deploy|enable-pi|stop|restart|cli [--profile NAME]' ;;
esac
