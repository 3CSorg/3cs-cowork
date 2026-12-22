import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { it } from "node:test";

const sh = process.platform === "win32" ? "C:/Program Files/Git/bin/sh.exe" : "/bin/sh";
it("signs the hook body without putting the secret in program arguments", { skip: !existsSync(sh) }, () => {
	const secret = "local-test-value";
	const result = spawnSync(
		sh,
		[
			"-c",
			`
		git() {
			case "$*" in
				"config --local cowork.secret") echo ${secret} ;;
				"config --local cowork.url") echo https://example.invalid ;;
				"config user.name") echo Alice ;;
				rev-list*) echo 1 ;;
			esac
		}
		openssl() { echo "$@" >&2; command openssl "$@"; }
		perl() { echo "$@" >&2; command perl "$@"; }
		curl() { echo "$@"; cat; }
		. ./public/push-hook.sh
	`,
		],
		{ input: "refs/heads/main abc refs/heads/main def\n", encoding: "utf8" },
	);
	assert.equal(result.status, 0, result.stderr);
	assert.ok(!result.stderr.includes(secret), "secret in signer arguments");
	const body = "main\nabc\nAlice\n1";
	assert.ok(result.stdout.endsWith(body));
	assert.ok(result.stdout.includes("sha256=" + createHmac("sha256", secret).update(body).digest("hex")));
});
