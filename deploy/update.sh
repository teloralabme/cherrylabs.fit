#!/usr/bin/env bash
# Pull the latest code and restart. Run on the droplet as the deploy user:
#   bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."

echo "→ Backing up database"
npm run -s backup

echo "→ Pulling latest code"
git pull --ff-only

echo "→ Installing dependencies"
npm ci --omit=dev

echo "→ Restarting service"
sudo systemctl restart cherrylabs
sleep 2

PORT=$(grep -E '^PORT=' .env | cut -d= -f2 || true)
curl -fsS "http://127.0.0.1:${PORT:-3000}/healthz" >/dev/null && echo "✓ Store is running" || {
  echo "✗ Store did not come up - check: sudo journalctl -u cherrylabs -n 50"; exit 1; }
