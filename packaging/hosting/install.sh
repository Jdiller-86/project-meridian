#!/usr/bin/env bash
# Run as root on the Fedora Caddy host with the Actions public key and receiver.
set -euo pipefail
key=$(tr -d '\r' < "$1")
[[ $key =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [[:alnum:]_.-]+)?$ ]]
deploy=meridian-deploy
home=/var/lib/meridian-deploy
site=/srv/project-meridian
if ! id "$deploy" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "$home" --no-create-home --shell /bin/bash "$deploy"
fi
[[ $(getent passwd "$deploy" | cut -d: -f6) == "$home" ]]
install -d -m 755 -o root -g root "$home" "$home/.ssh" /usr/local/libexec
install -o root -g root -m 755 "$2" /usr/local/libexec/meridian-receive
printf 'restrict,command="/usr/bin/python3 -I /usr/local/libexec/meridian-receive" %s\n' "$key" > "$home/.ssh/authorized_keys"
chmod 644 "$home/.ssh/authorized_keys"
install -d -o "$deploy" -g "$deploy" -m 755 "$site" "$site/releases"
restorecon -RF "$home" "$site" /usr/local/libexec/meridian-receive
conf=/etc/caddy/Caddyfile
fragment=/etc/caddy/Caddyfile.d/meridian.caddy
install -d -m 755 /etc/caddy/Caddyfile.d
cat > "$fragment" <<'CADDY'
meridian.diller.tv {
    root * /srv/project-meridian/current
    encode zstd gzip
    header Cache-Control "no-cache"
    file_server
}
CADDY
chmod 644 "$fragment"
restorecon "$fragment"
backup=$(mktemp /etc/caddy/.meridian-backup.XXXXXX)
cp -p "$conf" "$backup"
if ! grep -Eq '^[[:space:]]*import[[:space:]]+(/etc/caddy/)?Caddyfile\.d/(meridian\.caddy|\*|\*\.caddy)[[:space:]]*$' "$conf"; then
  printf '\nimport %s\n' "$fragment" >> "$conf"
fi
if ! caddy validate --config "$conf" --adapter caddyfile || ! systemctl reload caddy; then
  cp -p "$backup" "$conf"
  exit 1
fi
echo "Meridian site installed. Original Caddy configuration saved at $backup."
