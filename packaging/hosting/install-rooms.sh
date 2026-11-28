#!/usr/bin/env bash
# Run on the existing Fedora web host with a built room bundle as the argument.
set -euo pipefail
base=$(dirname "$0")
site=/srv/project-meridian/current
fragment=/etc/caddy/Caddyfile.d/meridian.caddy
command -v node >/dev/null
test -f "$site/build.txt"
backup=$(mktemp /etc/caddy/.meridian-room-backup.XXXXXX)
cp -p "$fragment" "$backup"
install -m 644 "$base/meridian.caddy" "$fragment"
restorecon "$fragment"
if ! caddy validate --config /etc/caddy/Caddyfile || ! systemctl reload caddy; then
    cp -p "$backup" "$fragment"
    exit 1
fi
runuser -u meridian-deploy -- install -Dm644 "$1" "$site/.service/rooms.mjs"
install -m 644 "$base/meridian-rooms.service" /etc/systemd/system/meridian-rooms.service
restorecon /etc/systemd/system/meridian-rooms.service
systemctl daemon-reload
systemctl enable --now meridian-rooms
