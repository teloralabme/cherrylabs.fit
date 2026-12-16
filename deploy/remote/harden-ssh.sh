#!/usr/bin/env bash
# Runs on the droplet as root: key-only SSH logins. Only called after key login was verified.
set -euo pipefail
# Must sort before cloud-init's 50-cloud-init.conf: in sshd the first value set wins
cat > /etc/ssh/sshd_config.d/01-hardening.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
CONF
sshd -t
systemctl reload ssh
echo "  · Password logins disabled (SSH keys only)"
