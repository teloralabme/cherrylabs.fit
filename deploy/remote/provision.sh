#!/usr/bin/env bash
# Runs on the droplet as root (called by ./deploy.sh setup). Safe to re-run.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
step() { echo "  · $*"; }
U="$DEPLOY_USER"

step "Updating system packages (a few minutes on a new droplet)"
apt-get update -qq
apt-get -y -qq -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade >/dev/null
apt-get -y -qq install nginx git sqlite3 build-essential python3 rsync curl ufw \
  unattended-upgrades certbot python3-certbot-nginx >/dev/null
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' \
  > /etc/apt/apt.conf.d/20auto-upgrades

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  step "Installing Node.js 24 LTS"
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get -y -qq install nodejs >/dev/null
fi
step "Node.js $(node -v)"

if ! id "$U" >/dev/null 2>&1; then
  step "Creating user '$U'"
  adduser --disabled-password --gecos "" "$U" >/dev/null
fi
usermod -aG systemd-journal "$U"   # lets the user read the app's logs
install -d -m 700 -o "$U" -g "$U" "/home/$U/.ssh"
if [ -s /root/.ssh/authorized_keys ]; then
  step "Copying root's SSH keys to '$U'"
  cat /root/.ssh/authorized_keys "/home/$U/.ssh/authorized_keys" 2>/dev/null | sort -u > /tmp/ak.$$
  install -m 600 -o "$U" -g "$U" /tmp/ak.$$ "/home/$U/.ssh/authorized_keys"
  rm -f /tmp/ak.$$
fi

# The deploy user may restart the app service, nothing else
SUDOERS="/etc/sudoers.d/$SERVICE"
echo "$U ALL=(root) NOPASSWD: /usr/bin/systemctl restart $SERVICE" > "$SUDOERS"
chmod 440 "$SUDOERS"
visudo -cf "$SUDOERS" >/dev/null || { rm -f "$SUDOERS"; echo "sudoers rule invalid" >&2; exit 1; }

if ! swapon --show | grep -q .; then
  step "Adding 1 GB swap"
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

step "Firewall: allowing SSH, HTTP, HTTPS"
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null

install -d -o "$U" -g "$U" "$APP_DIR"
