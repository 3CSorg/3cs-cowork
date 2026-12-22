#!/bin/sh
# 3CS Cowork: tells the push feed about each `git push`. Uses no AI.
# Setup is shown in the app, under Pushes > Connect a repo.
# It never blocks or delays a push by more than 3 seconds.

url=$(git config --local cowork.url)
secret=$(git config --local cowork.secret)
[ -n "$url" ] && [ -n "$secret" ] || exit 0

sep=$(printf '\037')
none=0000000000000000000000000000000000000000

# Git gives one line per pushed branch: local ref, local commit, remote ref, remote commit.
while read -r _ head remote_ref base; do
	case "$remote_ref" in refs/heads/*) ;; *) continue ;; esac
	case "$head" in *[!0]*) ;; *) continue ;; esac # the branch is being deleted

	if [ "$base" = "$none" ] || ! git cat-file -e "$base" 2>/dev/null; then
		set -- "$head" --not --remotes
	else
		set -- "$base..$head"
	fi
	total=$(git rev-list --count "$@")
	[ "$total" -gt 0 ] || continue

	body=$(
		printf '%s\n%s\n%s\n%s\n' "${remote_ref#refs/heads/}" "$head" "$(git config user.name)" "$total"
		git log -20 --format="%H$sep%an$sep%s" "$@"
		# The files it touches, so answers that rely on them can be marked as possibly out of date.
		git -c core.quotePath=false log --name-only --format= "$@" | grep . | sort -u | head -1000 | sed "s/^/$sep/"
	)
	# Git Bash includes Perl and its standard Digest::SHA module.
	signature=$(printf '%s\n%s' "$secret" "$body" | perl -MDigest::SHA=hmac_sha256_hex -e '
		binmode STDIN;
		chomp(my $key = <STDIN>);
		local $/;
		print hmac_sha256_hex(scalar <STDIN>, $key);
	') || continue
	printf '%s' "$body" | curl -s -o /dev/null -m 3 -X POST "$url" \
		-H 'Content-Type: text/plain' -H 'X-Cowork-Push: 1' \
		-H "X-Hub-Signature-256: sha256=$signature" --data-binary @- || true
done
exit 0
