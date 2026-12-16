#!/usr/bin/env bash
# Runs on the droplet as root: gets a Let's Encrypt certificate. Exit code 3 = DNS not ready.
set -euo pipefail
resolve() { getent ahostsv4 "$1" 2>/dev/null | awk '{print $1; exit}'; }
my_ips=" $(hostname -I) "
points_here() { local ip; ip=$(resolve "$1"); [ -n "$ip" ] && [[ "$my_ips" == *" $ip "* ]]; }

if [ "${SKIP_DNS_CHECK:-}" != 1 ] && ! points_here "$DOMAIN"; then
  echo "  · $DOMAIN points to '$(resolve "$DOMAIN" || true)', not to this server ($(hostname -I | awk '{print $1}'))."
  exit 3
fi
args=(-d "$DOMAIN")
if [ "$WWW" = yes ]; then
  if [ "${SKIP_DNS_CHECK:-}" = 1 ] || points_here "www.$DOMAIN"; then
    args+=(-d "www.$DOMAIN")
  else
    echo "  · www.$DOMAIN does not point here yet - certificate will cover $DOMAIN only."
  fi
fi
if [ -n "$LETSENCRYPT_EMAIL" ]; then args+=(-m "$LETSENCRYPT_EMAIL"); else args+=(--register-unsafely-without-email); fi

certbot --nginx --non-interactive --agree-tos --redirect "${args[@]}"
