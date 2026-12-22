import { it } from "node:test";
import assert from "node:assert/strict";
import type { Pull } from "../web/shared.ts";
import { findPulls, linkPulls, pullLabel } from "../web/pulls.ts";

const pull = (number: number, title: string, state: Pull["state"] = "open"): Pull => ({
	repo: "org/app",
	number,
	title,
	state,
	url: `https://github.com/org/app/pull/${number}`,
});
const login = pull(12, "Réparer la connexion");
const old = pull(1, "Connexion par clé", "merged");
const long = pull(120, "Remove the [old] *parser* and everything @greg wrote around it last summer");
const all = [old, login, long];

it("finds pull requests by number or by the start of a word", () => {
	assert.deepEqual(findPulls(all, "12"), [login, long]);
	assert.deepEqual(findPulls(all, "1"), [old, login, long]);
	assert.deepEqual(findPulls(all, "repa"), [login]);
	assert.deepEqual(findPulls(all, "CONN"), [login, old]);
	assert.deepEqual(findPulls(all, "zzz"), []);
	assert.equal(findPulls(all, "").length, 3);
});

it("shows a short name and sends the link", () => {
	assert.equal(pullLabel(login), "#12 Réparer la connexion");
	assert.equal(pullLabel(long), "#120 Remove the old parser and everything…");
	assert.equal(
		linkPulls(`Look at ${pullLabel(login)}, then ${pullLabel(long)} please`, all),
		`Look at [#12 Réparer la connexion](${login.url}), then [${pullLabel(long)}](${long.url}) please`,
	);
	const linked = linkPulls(pullLabel(login), all);
	assert.equal(linkPulls(linked, all), linked);
	assert.equal(
		linkPulls("#12 is fine, and #12 Réparer la connexions", all),
		"#12 is fine, and #12 Réparer la connexions",
	);
	// One name can start like another.
	const [short, longer] = [pull(5, "Fix"), pull(5, "Fix login")];
	assert.equal(linkPulls("#5 Fix login", [short, longer]), `[#5 Fix login](${longer.url})`);
});
