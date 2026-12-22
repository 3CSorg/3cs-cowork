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
echo COWORK_URL=https://test.invalid >"$live/.env"
chmod 640 "$live/.env"
echo "$build" >"$root/pack/out/version.txt"
echo "$build refs/tags/build-1" >"$root/refs"
export proof="https://github.com/3CSorg/3cs-cowork refs/heads/main $build"

# Stands in for the GitHub CLI. A proof here is "repo branch commit", and the hash of the archive.
mkdir "$root/bin"
export PATH=$root/bin:$PATH
cat >"$root/bin/gh" <<'GH'
#!/usr/bin/env bash
[ "$1 $2" = "attestation verify" ] && [ -n "$HOME" ] && [ "$scenario" != unreachable ] || exit 1
file=$3
shift 3
while [ $# -gt 0 ]; do
	declare "$(tr - _ <<<"${1#--}")=$2"
	shift 2
done
read -r from branch commit sum <"$bundle"
[ "https://github.com/$repo" = "$from" ] && [ "$source_ref" = "$branch" ] && [ "$source_digest" = "$commit" ] &&
	[ "$cert_identity" = "$from/.github/workflows/deploy.yml@$branch" ] &&
	[ "$sum" = "$(sha256sum "$file" | cut -d' ' -f1)" ]
GH
chmod +x "$root/bin/gh"
sed -E "s@=/(opt|var)/@=$root/\\1/@g" deploy/update.sh >"$root/update"
! grep -Eq '^\w+=/(opt|var)/' "$root/update" || exit 1

curl() {
	case "${!#}" in
		*/info/refs*) cp "$root/refs" "$7" ;;
		*/release.txt) cp "$root/release.txt" "$7" ;;
		*/cowork.tgz) cp "$root/cowork.tgz" "$7" ;;
		*/cowork.sigstore.json)
			case "$scenario" in
				missing) return 22 ;;
				down) return 28 ;;
				*) cp "$root/proof" "$7" ;;
			esac ;;
		*:4000/version.txt) echo "$build" ;;
		*:3000/version.txt) cat "$live/out/version.txt" ;;
		*:3000/api/login)
			if grep -qx "$build" "$live/out/version.txt"; then
				touch "$db/new-write"
				if [ ! -e "$root/first" ]; then touch "$root/first"; echo 401; return; fi
				case "$scenario" in
					busy) echo 000; return 28 ;;
					retry) if [ ! -e "$root/retried" ]; then touch "$root/retried"; echo 500; return; fi ;;
					*) echo 500; return ;;
				esac
			elif [ -e "$db/new-write" ]; then
				case "$scenario" in
					offline) echo 000; return 7 ;;
					timeout) echo 000; return 28 ;;
					broken) echo 500; return ;;
				esac
			fi
			echo 401 ;;
		*/api/*) echo 401 ;;
		*/) echo 200 ;;
		*) exit 1 ;;
	esac
}
systemd-run() {
	touch "$root/tried"
	if [ -e "$root/var/lib/cowork-trial/app/.env" ]; then touch "$root/has-settings"; fi
}
systemctl() { :; }
journalctl() { :; }
chown() { :; }
sleep() { :; }
export -f curl systemd-run systemctl journalctl chown sleep

update() {
	rm -f "$root/var/lib/cowork-deploy/failed" "$root/tried"
	tar -C "$root/pack" -czf "$root/cowork.tgz" cowork out "$@"
	echo "$build $(sha256sum "$root/cowork.tgz" | cut -d' ' -f1)" >"$root/release.txt"
	echo "$proof $(sha256sum "$root/cowork.tgz" | cut -d' ' -f1)" >"$root/proof"
	bash "$root/update"
}

export scenario=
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
# Without a valid proof, nothing is installed. The version is tried again later, as GitHub may just be down.
good=$proof
for scenario in missing down unreachable wrong-repo wrong-branch wrong-commit; do
	case "$scenario" in
		wrong-repo) proof=${good/3CSorg/someone} ;;
		wrong-branch) proof=${good/main/other} ;;
		wrong-commit) proof=${good/aaaa/bbbb} ;;
	esac
	update && exit 1
	[ ! -e "$root/tried" ] && [ ! -e "$root/var/lib/cowork-deploy/failed" ] || exit 1
	grep -qx old "$live/out/version.txt"
	proof=$good
done
for scenario in busy retry offline timeout broken; do
	rm -f "$root/first" "$db/new-write"
	echo old >"$live/out/version.txt"
	case "$scenario" in
		busy|retry)
			update
			grep -qx "$build" "$live/out/version.txt" ;;
		*)
			update && exit 1
			grep -qx old "$live/out/version.txt"
			if [ "$scenario" = broken ]; then
				[ ! -e "$db/new-write" ] && [ -f "$db/project.db" ] || exit 1
			else
				[ -f "$db/new-write" ]
			fi ;;
	esac
	[ ! -e "$root/has-settings" ]
	grep -qx COWORK_URL=https://test.invalid "$live/.env"
	[ "$(stat -c %a "$live/.env")" = 640 ]
done
