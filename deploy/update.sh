#!/usr/bin/env bash
# Installs the latest release on the server, and puts the previous one back if it does not work.
# A systemd timer runs it every minute, as root. See "Put it online" in the README.
set -uo pipefail

source=${COWORK_RELEASES:-https://github.com/3CSorg/3cs-cowork/releases/latest/download}
service=${COWORK_SERVICE:-cowork}
port=${COWORK_PORT:-3000}
user=cowork-app
app=/opt/$service
old=/opt/$service.old
data=/var/lib/$service/data
backups=/var/backups/$service
state=/var/lib/$service-deploy
trial=$service-trial
kept=10

say() { echo "$*"; }
get() { curl -fsSL --retry 2 --max-time "$2" -o "$3" "$source/$1"; }
version_of() { cat "$1/out/version.txt" 2>/dev/null || true; }
status() { curl -s -o /dev/null --max-time 5 -w '%{http_code}' "$@" || true; }

# works PORT VERSION DATA: the app answers, is the right version, and can open every project.
# Signing in with a wrong key opens the project's database: 401 means it did, 500 that it could not.
works() {
	local url=http://127.0.0.1:$1 file id
	[ "$(status "$url/")" = 200 ] || return 1
	[ "$(status "$url/api/me")" = 401 ] || return 1
	[ -z "$2" ] || [ "$(curl -s --max-time 5 "$url/version.txt")" = "$2" ] || return 1
	for file in "$3"/*.db; do
		[ -e "$file" ] || continue
		id=$(basename "$file" .db)
		[ "$(status -d "{\"key\":\"3cs_${id}_$(printf 'a%.0s' {1..32})\"}" "$url/api/login")" = 401 ] || return 1
	done
}

# steady ...: works within 20 seconds, and still does 10 seconds later.
steady() {
	local _
	for _ in {1..20}; do
		if works "$@"; then
			sleep 10
			works "$@"
			return
		fi
		sleep 1
	done
	return 1
}

mkdir -p "$state" && chmod 700 "$state" || exit 1
work=$(mktemp -d "$state/work.XXXXXX") || exit 1
stopped=
cleanup() {
	systemctl stop "$trial" 2>/dev/null
	rm -rf "$work"
	# Whatever interrupted this, never leave the app stopped.
	if [ -n "$stopped" ]; then
		[ -d "$app" ] || mv "$old" "$app"
		systemctl start "$service"
	fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM

get release.txt 20 "$work/release.txt" || { say "Could not check for a new release."; exit 0; }
read -r version sum <"$work/release.txt"
[[ $version =~ ^[0-9a-f]{40}$ && $sum =~ ^[0-9a-f]{64}$ ]] || { say "The release is unreadable."; exit 1; }
[ "$version" != "$(version_of "$app")" ] || exit 0
! grep -qsx "$version" "$state/failed" || exit 0

refuse() {
	echo "$version" >>"$state/failed"
	say "$version was refused: $1. Push a fix to try again."
	exit 1
}

say "Installing $version."
get cowork.tgz 300 "$work/cowork.tgz" || { say "The download failed. Trying again later."; exit 1; }
# A newer release may have come out between the two downloads. The next run gets it.
echo "$sum  $work/cowork.tgz" | sha256sum -c --quiet || { say "The download does not match. Trying again later."; exit 1; }
new=$work/new
mkdir "$new" && tar -C "$new" -xzf "$work/cowork.tgz" --no-same-owner || refuse "it cannot be unpacked"
[ "$(version_of "$new")" = "$version" ] && [ -f "$new/cowork" ] || refuse "files are missing"
chmod -R a+rX "$new" && chmod 755 "$new" "$new/cowork"

# ---------- try it on a copy of the data, while the current version keeps running ----------

copy=/var/lib/$trial
rm -rf "$copy" && mkdir -p "$copy/data" || exit 1
python3 - "$data" "$copy/data" <<'PY' || { rm -rf "$copy"; say "Could not copy the data. Trying again later."; exit 1; }
import pathlib, sqlite3, sys
for file in pathlib.Path(sys.argv[1]).glob("*.db"):
    source, target = sqlite3.connect(file), sqlite3.connect(pathlib.Path(sys.argv[2]) / file.name)
    source.backup(target)
    target.close()
    source.close()
PY
cp -r "$new" "$copy/app"
chown -R "$user:" "$copy" && chmod 700 "$copy"
systemd-run --quiet --collect --unit="$trial" --uid="$user" --working-directory="$copy/app" \
	-p NoNewPrivileges=yes -p ProtectSystem=strict -p ProtectHome=yes -p PrivateTmp=yes -p ReadWritePaths="$copy" \
	-E COWORK_ADDR="127.0.0.1:$((port + 1000))" -E COWORK_DATA="$copy/data" -E COWORK_WEB="$copy/app/out" \
	-E COWORK_IMPORT=none -E COWORK_URL=https://trial.invalid "$copy/app/cowork"
steady "$((port + 1000))" "$version" "$copy/data"
tried=$?
[ $tried = 0 ] || journalctl -u "$trial" -n 15 --no-pager -o cat
systemctl stop "$trial" 2>/dev/null
rm -rf "$copy"
[ $tried = 0 ] || refuse "it does not work on a copy of the data. The site was not touched"

# ---------- switch ----------

mkdir -p "$backups" && chmod 700 "$backups" || exit 1
backup=$backups/data-$(date +%Y%m%d-%H%M%S).tgz
rm -rf "$old"
stopped=yes
systemctl stop "$service"
(umask 077 && tar -C "$(dirname "$data")" -czf "$backup" data) || { say "The backup failed. Trying again later."; exit 1; }
mv "$app" "$old" && mv "$new" "$app" || exit 1
systemctl start "$service"
stopped=
if steady "$port" "$version" "$data"; then
	say "$version is live."
	ls -1 "$backups"/data-*.tgz | head -n "-$kept" | xargs -r rm --
	exit 0
fi

# ---------- roll back ----------

say "$version does not work. Putting the previous version back."
journalctl -u "$service" -n 15 --no-pager -o cat
systemctl stop "$service"
rm -rf "$app" && mv "$old" "$app"
systemctl reset-failed "$service" 2>/dev/null # After many crashes, systemd would refuse to start it.
systemctl start "$service"
if ! steady "$port" "" "$data"; then
	# Only if the old version cannot read the data anymore: go back to the copy made just before.
	say "The previous version cannot use the data as it is now. Restoring $backup."
	systemctl stop "$service"
	mv "$data" "$data.broken-$(date +%s)"
	tar -C "$(dirname "$data")" -xzpf "$backup"
	systemctl start "$service"
	steady "$port" "" "$data" || say "THE APP IS DOWN. Look at: journalctl -u $service"
fi
refuse "it failed once live. The previous version is back"
