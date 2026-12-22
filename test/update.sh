#!/usr/bin/env bash
# Run with bash test/update.sh on Linux. No root, network or systemd needed.
set -euo pipefail
export root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
export COWORK_SERVICE=cowork COWORK_PORT=3000
export build=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export live=$root/opt/cowork db=$root/var/lib/cowork/data
mkdir -p "$live/out" "$db" "$root/pack/out"
echo old >"$live/out/version.txt"
touch "$db/project.db" "$root/pack/cowork"
echo "$build" >"$root/pack/out/version.txt"
echo "$build refs/tags/build-1" >"$root/refs"
sed -E "s@=/(opt|var)/@=$root/\\1/@g" deploy/update.sh >"$root/update"
! grep -Eq '^\w+=/(opt|var)/' "$root/update" || exit 1

curl() {
	case "${!#}" in
		*/info/refs*) cp "$root/refs" "$7" ;;
		*/release.txt) cp "$root/release.txt" "$7" ;;
		*/cowork.tgz) cp "$root/cowork.tgz" "$7" ;;
		*:4000/version.txt) echo "$build" ;;
		*:3000/version.txt) cat "$live/out/version.txt" ;;
		*/api/*) echo 401 ;;
		*/) echo 200 ;;
		*) exit 1 ;;
	esac
}
systemd-run() { touch "$root/tried"; }
systemctl() { :; }
journalctl() { :; }
chown() { :; }
sleep() { :; }
export -f curl systemd-run systemctl journalctl chown sleep

update() {
	rm -f "$root/var/lib/cowork-deploy/failed" "$root/tried"
	tar -C "$root/pack" -czf "$root/cowork.tgz" cowork out "$@"
	echo "$build $(sha256sum "$root/cowork.tgz" | cut -d' ' -f1)" >"$root/release.txt"
	bash "$root/update"
}

cd "$root/pack"
ln -s ../cowork link
ln cowork hard
mkfifo pipe
touch special
chmod 4755 special
for bad in link hard pipe special; do
	update "$bad" --transform="s@^$bad\$@out/$bad@" && exit 1
	[ ! -e "$root/tried" ]
done
touch extra
for path in ../outside /outside; do
	update extra --transform="s@^extra\$@$path@" && exit 1
	[ ! -e "$root/tried" ]
done
update
[ "$(cat "$live/out/version.txt")" = "$build" ]
