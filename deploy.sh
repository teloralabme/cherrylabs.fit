#!/usr/bin/env bash
# Deploy the store to a DigitalOcean droplet - run this on YOUR computer (Git Bash on Windows works).
#
#   bash deploy.sh setup     first time: prepare a fresh Ubuntu droplet and go live
#   bash deploy.sh           upload the current code and restart (every update after that)
#   bash deploy.sh help      all commands
#
# Settings come from deploy.env (copy deploy.env.example). See docs/02-deploy-digitalocean.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG="$ROOT/deploy.env"

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  cat <<EOF
Usage: bash deploy.sh [command]

  deploy      (default) Upload current code, install dependencies, restart, health check
  setup       First-time setup of a fresh Ubuntu 24.04 droplet (as root): packages, Node.js,
              firewall, swap, app user, service, Nginx, admin account, HTTPS, SSH hardening
  ssl         Get/renew the HTTPS certificate (after DNS points to the droplet)
  admin       Create an admin account or reset a password
  env         Edit the server's .env (SMTP credentials etc.) and restart
  status      Service status, health, disk and memory
  logs        Follow the app's live logs (Ctrl+C to stop)
  backup      Make a backup on the server and download all backups to ./backups/server
  ssh         Open a shell on the server in the app folder

Options: -y  don't ask for confirmation (setup)
EOF
}

for arg in "$@"; do case "$arg" in -h|--help|help) usage; exit 0 ;; esac; done

# ------------------------------------------------------------------ config

[ -f "$CONFIG" ] || die "deploy.env not found. Run:  cp deploy.env.example deploy.env  and fill it in."
# shellcheck source=/dev/null
source "$CONFIG"
: "${SERVER:?Set SERVER in deploy.env}"
: "${DOMAIN:?Set DOMAIN in deploy.env}"
DEPLOY_USER="${DEPLOY_USER:-deploy}"
APP_DIR="${APP_DIR:-/var/www/cherrylabs}"
SERVICE="${SERVICE:-cherrylabs}"
APP_PORT="${APP_PORT:-3000}"
WWW="${WWW:-yes}"
STORE_NAME="${STORE_NAME:-Cherry Labs}"
LETSENCRYPT_EMAIL="${LETSENCRYPT_EMAIL:-}"
SSH_KEY="${SSH_KEY:-}"
DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN#www.}"; DOMAIN="${DOMAIN%/}"

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -o ConnectTimeout=15)
[ -n "$SSH_KEY" ] && SSH_OPTS+=(-i "$SSH_KEY")

# Variables passed to the remote scripts, safely quoted
remote_env() {
  printf 'DEPLOY_USER=%q APP_DIR=%q SERVICE=%q APP_PORT=%q DOMAIN=%q WWW=%q STORE_NAME=%q LETSENCRYPT_EMAIL=%q %s' \
    "$DEPLOY_USER" "$APP_DIR" "$SERVICE" "$APP_PORT" "$DOMAIN" "$WWW" "$STORE_NAME" "$LETSENCRYPT_EMAIL" "${1:-}"
}
Q_APP_DIR=$(printf %q "$APP_DIR")

as_root()     { ssh "${SSH_OPTS[@]}" "root@$SERVER" "$@"; }
as_app()      { ssh "${SSH_OPTS[@]}" "$DEPLOY_USER@$SERVER" "$@"; }
as_app_tty()  { ssh -t "${SSH_OPTS[@]}" "$DEPLOY_USER@$SERVER" "$@"; }
root_script() { as_root "$(remote_env "${2:-}") bash -s" < "$ROOT/deploy/remote/$1"; }
app_script()  { as_app  "$(remote_env "${2:-}") bash -s" < "$ROOT/deploy/remote/$1"; }

# ----------------------------------------------------------------- helpers

# Uploads every file git knows about (committed or not, minus .gitignore'd ones like .env and data/).
# The server's data/, .env, node_modules and backups are never touched.
upload_code() {
  say "Uploading code to $SERVER:$APP_DIR"
  command -v git >/dev/null || die "git is required"
  local list count
  list=$(mktemp)
  git -C "$ROOT" ls-files -z --cached --others --exclude-standard |
    while IFS= read -r -d '' f; do [ -f "$ROOT/$f" ] && printf '%s\0' "$f"; done > "$list"
  count=$(tr -cd '\0' < "$list" | wc -c)
  [ "$count" -gt 0 ] || die "No files to upload"
  tar -C "$ROOT" --null -T "$list" -czf - | as_app "set -e
    cd $Q_APP_DIR
    rm -rf .incoming && mkdir .incoming
    tar -xzf - -C .incoming
    rsync -a --delete --exclude=/.incoming --exclude=/data/ --exclude=/.env \
      --exclude=/node_modules/ --exclude=/backups/ .incoming/ ./
    rm -rf .incoming"
  rm -f "$list"
  ok "Uploaded $count files"
  if git -C "$ROOT" rev-parse --verify -q HEAD >/dev/null && [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
    warn "You deployed uncommitted changes - remember to commit them."
  fi
}

health_check() {
  if as_app "for i in \$(seq 1 15); do curl -fsS http://127.0.0.1:$APP_PORT/healthz >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1"; then
    ok "Store is running"
  else
    warn "The store did not respond. Last log lines:"
    as_app "journalctl -u $SERVICE -n 30 --no-pager" || true
    die "Deploy finished but the app is not healthy (see logs above)."
  fi
}

check_app_ssh() {
  ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$DEPLOY_USER@$SERVER" true 2>/dev/null
}

site_url() {
  if as_root "grep -q 'managed by Certbot' /etc/nginx/sites-available/$SERVICE" 2>/dev/null ||
     as_app "curl -fsS -o /dev/null --max-time 5 https://$DOMAIN/healthz" 2>/dev/null; then
    echo "https://$DOMAIN"
  else
    echo "http://$DOMAIN"
  fi
}

# ---------------------------------------------------------------- commands

cmd_deploy() {
  check_app_ssh || die "Can't log in as $DEPLOY_USER@$SERVER with your SSH key. First time? Run: bash deploy.sh setup"
  upload_code
  say "Installing and restarting on the server"
  app_script app-update.sh
  health_check
  ok "Deployed to https://$DOMAIN"
}

cmd_ssl() {
  say "Requesting HTTPS certificate for $DOMAIN"
  local rc=0
  root_script ssl.sh "${1:-}" || rc=$?
  if [ "$rc" -eq 0 ]; then
    ok "HTTPS active: https://$DOMAIN (auto-renews)"
  elif [ "$rc" -eq 3 ]; then
    warn "DNS is not pointing to the droplet yet. Add an A record for $DOMAIN (and www) -> $SERVER,"
    warn "wait until it resolves (nslookup $DOMAIN), then run:  bash deploy.sh ssl"
    warn "Using a reserved/floating IP? Force it with:  SKIP_DNS_CHECK=1 bash deploy.sh ssl"
    return 3
  else
    die "Certbot failed (see output above)."
  fi
}

cmd_admin() {
  say "Create admin / reset password on $SERVER"
  local email pass pass2
  read -rp "  Admin email: " email
  while true; do
    read -rsp "  Password (min 10 characters): " pass; echo
    read -rsp "  Repeat password: " pass2; echo
    [ "$pass" = "$pass2" ] || { warn "Passwords do not match"; continue; }
    [ "${#pass}" -ge 10 ] || { warn "Too short"; continue; }
    break
  done
  # Sent over SSH stdin, so the password never appears in a command line
  printf '%s\n%s\n' "$email" "$pass" | as_app "cd $Q_APP_DIR && IFS= read -r ADMIN_EMAIL && IFS= read -r ADMIN_PASSWORD &&
    ADMIN_EMAIL=\"\$ADMIN_EMAIL\" ADMIN_PASSWORD=\"\$ADMIN_PASSWORD\" node scripts/create-admin.js"
}

cmd_setup() {
  cat <<EOF

This will set up the droplet $SERVER (Ubuntu 24.04) for https://$DOMAIN:
  • update the system, install Nginx, Node.js 24, Certbot, firewall (SSH/HTTP/HTTPS only), swap
  • create user '$DEPLOY_USER' (with your SSH keys) and the app in $APP_DIR
  • install the '$SERVICE' service + Nginx site, create your admin account
  • get an HTTPS certificate (if DNS already points here)
  • switch SSH to key-only logins (after checking your key works)
It is safe to run again; existing data and .env are never overwritten.
EOF
  if [ "${ASSUME_YES:-}" != 1 ]; then
    read -rp "Continue? [y/N] " a; [[ "$a" =~ ^[Yy] ]] || exit 0
  fi

  say "Connecting as root@$SERVER"
  as_root true || die "Can't SSH as root@$SERVER. Check the IP and that your SSH key was added when creating the droplet."
  grep -qi ubuntu <<<"$(as_root 'cat /etc/os-release')" || warn "This doesn't look like Ubuntu - continuing anyway."

  say "Preparing the server"
  root_script provision.sh

  check_app_ssh || die "Can't log in as $DEPLOY_USER with your SSH key. Add your public key to root's ~/.ssh/authorized_keys and re-run setup."
  upload_code

  say "Installing the app"
  app_script app-update.sh "NO_RESTART=1"
  root_script install-service.sh
  health_check

  if [ "$(as_app "sqlite3 $Q_APP_DIR/data/store.db 'SELECT COUNT(*) FROM admins'" 2>/dev/null || echo 0)" = "0" ]; then
    cmd_admin
    if [ "$(as_app "sqlite3 $Q_APP_DIR/data/store.db 'SELECT COUNT(*) FROM products'" 2>/dev/null || echo 0)" = "0" ]; then
      read -rp "  Add the 6 sample products so the shop isn't empty? [y/N] " a
      [[ "$a" =~ ^[Yy] ]] && as_app "cd $Q_APP_DIR && npm run -s seed"
    fi
  else
    ok "Admin account already exists"
  fi

  cmd_ssl || true

  say "Securing SSH"
  if check_app_ssh; then root_script harden-ssh.sh; else warn "Key login not confirmed - leaving SSH settings unchanged."; fi

  local url; url=$(site_url)
  cat <<EOF

$(ok "Setup complete")
  Shop:   $url
  Admin:  $url/admin

Next steps:
  • Admin → Settings: delivery fee, contact info, order notification email
  • Email via Amazon SES: docs/03-amazon-ses.md, then  bash deploy.sh env
  • After code changes:   bash deploy.sh
EOF
}

cmd_env() {
  as_app_tty "nano $Q_APP_DIR/.env"
  read -rp "Restart the app to apply changes? [Y/n] " a
  if [[ ! "$a" =~ ^[Nn] ]]; then
    as_app "sudo -n /usr/bin/systemctl restart $SERVICE"
    health_check
  fi
}

cmd_status() {
  as_app "systemctl status $SERVICE --no-pager -n 0 | head -5; echo
    curl -fsS -o /dev/null -w 'Health: %{http_code}\n' http://127.0.0.1:$APP_PORT/healthz || echo 'Health: NOT RESPONDING'
    echo; df -h / | tail -1 | awk '{print \"Disk:   \" \$3 \" used of \" \$2 \" (\" \$5 \")\"}'
    free -h | awk '/Mem:/ {print \"Memory: \" \$3 \" used of \" \$2}'
    ls -1t $Q_APP_DIR/backups/store-*.db 2>/dev/null | head -1 | sed 's|.*/|Latest backup: |' || true"
}

cmd_logs() { as_app_tty "journalctl -u $SERVICE -n 100 -f"; }

cmd_backup() {
  say "Creating a backup on the server"
  as_app "cd $Q_APP_DIR && npm run -s backup"
  mkdir -p "$ROOT/backups/server"
  say "Downloading backups to backups/server/"
  scp "${SSH_OPTS[@]}" -rq "$DEPLOY_USER@$SERVER:$APP_DIR/backups/." "$ROOT/backups/server/"
  ok "Saved in $ROOT/backups/server"
}

cmd_ssh() { as_app_tty "cd $Q_APP_DIR && exec bash -l"; }

# -------------------------------------------------------------------- main

CMD=deploy
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASSUME_YES=1 ;;
    -h|--help|help) usage; exit 0 ;;
    *) CMD="$arg" ;;
  esac
done

case "$CMD" in
  deploy) cmd_deploy ;;
  setup)  cmd_setup ;;
  ssl)    cmd_ssl "${SKIP_DNS_CHECK:+SKIP_DNS_CHECK=1}" ;;
  admin)  cmd_admin ;;
  env)    cmd_env ;;
  status) cmd_status ;;
  logs)   cmd_logs ;;
  backup) cmd_backup ;;
  ssh)    cmd_ssh ;;
  *) usage; die "Unknown command: $CMD" ;;
esac
