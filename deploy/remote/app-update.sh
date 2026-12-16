#!/usr/bin/env bash
# Runs on the droplet as the deploy user, after the code was uploaded (called by ./deploy.sh).
set -euo pipefail
step() { echo "  · $*"; }
sed_escape() { printf '%s' "$1" | sed 's/[&|\\]/\\&/g'; }
cd "$APP_DIR"

if [ ! -f .env ]; then
  step "Creating .env with a new random SESSION_SECRET"
  secret=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
  name=$(sed_escape "$STORE_NAME")
  domain=$(sed_escape "$DOMAIN")
  sed -e "s|^NODE_ENV=.*|NODE_ENV=production|" \
      -e "s|^PORT=.*|PORT=$APP_PORT|" \
      -e "s|^BASE_URL=.*|BASE_URL=https://$domain|" \
      -e "s|^STORE_NAME=.*|STORE_NAME=$name|" \
      -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$secret|" \
      -e "s|^SMTP_HOST=.*|SMTP_HOST=|" \
      -e "s|^MAIL_FROM=.*|MAIL_FROM=$name <orders@$domain>|" \
      -e "s|^MAIL_REPLY_TO=.*|MAIL_REPLY_TO=|" \
      .env.example > .env
  chmod 600 .env
fi

if [ -f data/store.db ]; then
  step "Backing up the database"
  npm run -s backup
fi

step "Installing dependencies"
npm ci --omit=dev --no-audit --no-fund --loglevel=error

if [ "${NO_RESTART:-}" != 1 ]; then
  step "Restarting the app"
  sudo -n /usr/bin/systemctl restart "$SERVICE"
fi
