#!/usr/bin/env bash
# Runs on the droplet as root: installs the systemd service and Nginx site. Safe to re-run.
set -euo pipefail
step() { echo "  · $*"; }
sed_escape() { printf '%s' "$1" | sed 's/[&|\\]/\\&/g'; }
cd "$APP_DIR"

step "Installing systemd service '$SERVICE'"
sed -e "s|^User=.*|User=$(sed_escape "$DEPLOY_USER")|" \
    -e "s|^Group=.*|Group=$(sed_escape "$DEPLOY_USER")|" \
    -e "s|^WorkingDirectory=.*|WorkingDirectory=$(sed_escape "$APP_DIR")|" \
    -e "s|^Description=.*|Description=$(sed_escape "$STORE_NAME") storefront|" \
    deploy/cherrylabs.service > "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"

SITE="/etc/nginx/sites-available/$SERVICE"
if [ -f "$SITE" ] && grep -q "managed by Certbot" "$SITE"; then
  step "Nginx site already has HTTPS - leaving it unchanged"
else
  step "Configuring Nginx for $DOMAIN"
  names="$DOMAIN"
  [ "$WWW" = yes ] && names="$DOMAIN www.$DOMAIN"
  sed -e "s|server_name .*;|server_name $(sed_escape "$names");|" \
      -e "s|proxy_pass http://127.0.0.1:[0-9]*;|proxy_pass http://127.0.0.1:$APP_PORT;|" \
      deploy/nginx.conf > "$SITE"
fi
ln -sf "$SITE" "/etc/nginx/sites-enabled/$SERVICE"
rm -f /etc/nginx/sites-enabled/default
nginx -t 2>/dev/null || { nginx -t; exit 1; }
systemctl reload nginx
