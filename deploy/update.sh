#!/usr/bin/env bash
# Installs the latest release on the server, and puts the previous one back if it does not work.
# With --watch, looks for one every 5 seconds. A systemd service runs that, as root. See "Put it online" in the README.
set -uo pipefail

if [ "${1:-}" = --watch ]; then
	while :; do
		# After a failure, wait longer: trying again can stop the app for a moment.
		if timeout -k 60 15m "$0"; then sleep 5; else sleep 60; fi
	done
fi

repo=${COWORK_REPO:-https://github.com/3CSorg/3cs-cowork}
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
get() { curl -fsSL --retry 2 --max-time "$2" -o "$3" "$repo/$1"; }
version_of() { cat "$1/out/version.txt" 2>/dev/null || true; }
status() {
	local code
	if code=$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "$@"); then
		echo "$code"
	elif [ "$?" = 28 ]; then
		echo busy
	fi
}

# works PORT VERSION DATA: the app answers, is the right version, and can open every project.
# Signing in with a wrong key opens the project's database: 401 means it did, 500 that it could not.
works() {
	local url=http://127.0.0.1:$1 file id code errors attempt
	[ "$(status "$url/")" = 200 ] || return 1
	[ "$(status "$url/api/me")" = 401 ] || return 1
	[ -z "$2" ] || [ "$(curl -s --max-time 5 "$url/version.txt")" = "$2" ] || return 1
	for file in "$3"/*.db; do
		[ -e "$file" ] || continue
		id=$(basename "$file" .db)
		errors=0
		for attempt in 1 2 3; do
			code=$(status -d "{\"key\":\"3cs_${id}_$(printf 'a%.0s' {1..32})\"}" "$url/api/login")
			[ -n "$code" ] || return 1
			[ "$code" != 401 ] || break
			[ "$code" != 500 ] || ((errors+=1))
			sleep 0.2
		done
		# Only repeated database errors justify restoring a backup. A login can wait on a busy project.
		[ "$errors" != 3 ] || return 2
		case "$code" in
			401) ;;
			busy) say "Project $id is busy. Skipping its check." ;;
			*) return 1 ;;
		esac
	done
}

# Allow time for startup and retry transient failures on both checks.
ready() {
	local _ result
	for _ in {1..100}; do
		works "$@"
		result=$?
		[ "$result" = 1 ] || return "$result"
		sleep 0.2
	done
	return 1
}

steady() {
	local pause=$1
	shift
	ready "$@" && sleep "$pause" && ready "$@"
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

# The tags tell at once what is released. GitHub's "latest release" link can be minutes late.
get "info/refs?service=git-upload-pack" 20 "$work/refs" || { say "Could not check for a new release."; exit 1; }
read -r version tag < <(grep -aoE '[0-9a-f]{40} refs/tags/build-[0-9]+$' "$work/refs" | sed 's| refs/tags/| |' | sort -t- -k2n | tail -n 1)
[ -n "${tag:-}" ] || exit 0
[ "$version" != "$(version_of "$app")" ] || exit 0
! grep -qsx "$version" "$state/failed" || exit 0
files=releases/download/$tag

refuse() {
	echo "$version" >>"$state/failed"
	say "$version was refused: $1. Push a fix to try again."
	exit 1
}

say "Installing $version ($tag)."
get "$files/cowork.sigstore.json" 20 "$work/cowork.sigstore.json" ||
	{ say "Could not get the proof of where $tag was built. Trying again later."; exit 1; }
get "$files/release.txt" 20 "$work/release.txt" && get "$files/cowork.tgz" 300 "$work/cowork.tgz" ||
	{ say "The download failed. Trying again later."; exit 1; }
# Only install what the Deploy workflow built from this commit of main. The GitHub CLI checks the signatures.
# It fails the same way when it cannot reach Sigstore, so the version is not marked as failed.
HOME=$state timeout 60 gh attestation verify "$work/cowork.tgz" --bundle "$work/cowork.sigstore.json" \
	--repo "${repo#https://github.com/}" --cert-identity "$repo/.github/workflows/deploy.yml@refs/heads/main" \
	--source-ref refs/heads/main --source-digest "$version" ||
	{ say "Could not confirm that Deploy built $tag from main. Trying again later."; exit 1; }
read -r released sum <"$work/release.txt"
[ "$released" = "$version" ] && [[ $sum =~ ^[0-9a-f]{64}$ ]] || refuse "its release.txt is wrong"
echo "$sum  $work/cowork.tgz" | sha256sum -c --quiet || { say "The download does not match. Trying again later."; exit 1; }
new=$work/new
# Validate every entry before writing anything. Copy only file contents, never archive metadata.
python3 - "$work/cowork.tgz" "$new" <<'PY' || refuse "it cannot be unpacked"
import pathlib, shutil, sys, tarfile
root = pathlib.Path(sys.argv[2])
with tarfile.open(sys.argv[1], "r:gz") as archive:
    for entry in archive.getmembers():
        path = pathlib.Path(entry.name)
        if (entry.type not in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.DIRTYPE)
                or entry.mode & 0o7000 or path.is_absolute() or ".." in path.parts
                or not path.parts or path.parts[0] not in ("cowork", "out")):
            sys.exit("Invalid release entry")
    root.mkdir()
    for entry in archive:
        target = root / entry.name
        if entry.isdir():
            target.mkdir(parents=True, exist_ok=True)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(entry) as source, target.open("xb") as dest:
                shutil.copyfileobj(source, dest)
PY
[ "$(version_of "$new")" = "$version" ] && [ -f "$new/cowork" ] || refuse "files are missing"
chmod -R u=rwX,go=rX "$new" && chmod 755 "$new/cowork" || exit 1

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
steady 3 "$((port + 1000))" "$version" "$copy/data"
tried=$?
[ $tried = 0 ] || journalctl -u "$trial" -n 15 --no-pager -o cat
systemctl stop "$trial" 2>/dev/null
rm -rf "$copy"
[ $tried = 0 ] || refuse "it does not work on a copy of the data. The site was not touched"

# ---------- switch ----------

# Keep local settings and their permissions out of the trial and carry them into the live app.
if [ -e "$app/.env" ] || [ -L "$app/.env" ]; then
	cp -a "$app/.env" "$new/.env" || { say "Could not preserve .env. The site was not touched."; exit 1; }
fi
mkdir -p "$backups" && chmod 700 "$backups" || exit 1
backup=$backups/data-$(date +%Y%m%d-%H%M%S).tgz
rm -rf "$old"
stopped=yes
systemctl stop "$service"
(umask 077 && tar -C "$(dirname "$data")" -czf "$backup" data) || { say "The backup failed. Trying again later."; exit 1; }
mv "$app" "$old" && mv "$new" "$app" || exit 1
systemctl start "$service"
stopped=
if steady 10 "$port" "$version" "$data"; then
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
steady 10 "$port" "" "$data"
previous=$?
if [ "$previous" = 2 ]; then
	# Only if the old version cannot read the data anymore: go back to the copy made just before.
	say "The previous version cannot use the data as it is now. Restoring $backup."
	systemctl stop "$service"
	mv "$data" "$data.broken-$(date +%s)"
	tar -C "$(dirname "$data")" -xzpf "$backup"
	systemctl start "$service"
	steady 10 "$port" "" "$data" || say "THE APP IS DOWN. Look at: journalctl -u $service"
elif [ "$previous" != 0 ]; then
	say "Could not verify the previous version. Keeping current data. Check journalctl -u $service."
fi
refuse "it failed once live. The previous version is back"
