import assert from "node:assert/strict";
import { it } from "node:test";
import type { Doc, DocComment, DocRevision } from "../web/shared.ts";
import { type Person, invite, newSpace, numberAfter } from "./helpers.ts";

const BODY = "# Plan\n\nThe door is red.\n\nThe **stairs** creak.\n";

async function start() {
	const greg = await newSpace();
	const sam = await invite(greg, "Sam");
	const doc = await greg.call<Doc>("POST", "/docs", { title: "Plan", body: BODY });
	const save = (who: Person, from: Doc, body: string, more = {}) =>
		who.call<Doc>("PUT", `/docs/${doc.id}`, {
			baseRev: from.rev,
			title: from.title,
			body,
			live: true,
			...more,
		});
	const history = () => greg.call<DocRevision[]>("GET", `/docs/${doc.id}/history`);
	const comments = () => greg.call<DocComment[]>("GET", `/docs/${doc.id}/comments`);
	return { greg, sam, doc, save, history, comments };
}

it("keeps one version for what someone writes in one go", async () => {
	const { greg, sam, doc, save, history } = await start();
	const count = (await history()).length; // Still being written, so typing joins it.
	let now = await save(greg, doc, BODY + "\nOne");
	now = await save(greg, now, BODY + "\nOne two");
	assert.equal((await history()).length, count);
	now = await save(sam, now, BODY + "\nOne two three");
	assert.equal((await history()).length, count + 1);
	// Someone who has not read the last version cannot save over it.
	const late = { baseRev: doc.rev, title: "Plan", body: "Mine", live: true };
	assert.equal((await greg.raw("PUT", `/docs/${doc.id}`, late)).status, 409);
	assert.equal((await greg.call<Doc>("GET", `/docs/${doc.id}`)).body, now.body);
});

it("keeps comments on their passage, and lets agents answer them", async () => {
	const { greg, sam, doc, save, comments } = await start();
	const claude = await greg.agent("Claude");
	const made = await sam.call<DocComment>("POST", `/docs/${doc.id}/comments`, {
		body: "Why red?",
		quote: "door is red",
		before: "The ",
	});
	await save(greg, doc, BODY.replace("red", "blue"), {
		anchors: [{ id: made.id, quote: "door is blue", before: "The " }],
	});
	assert.equal((await comments())[0]!.quote, "door is blue");
	const read = await claude.tool("read_doc", { doc_id: doc.id });
	assert.match(read.text, /Comment \d+ by [^]*> door is blue[^]*> Why red\?/);
	const answer = { doc_id: doc.id, comment: made.id, body: "It is blue now.", resolve: true };
	assert.match((await claude.tool("comment_doc", answer)).text, /resolved/);
	const all = await comments();
	assert.deepEqual(
		all.map((c) => [c.body, c.parentId, c.state]),
		[
			["Why red?", null, "resolved"],
			["It is blue now.", made.id, "open"],
		],
	);
	assert.equal((await greg.raw("DELETE", `/doc-comments/${made.id}`)).status, 403);
	await greg.call("DELETE", `/doc-comments/${all[1]!.id}`); // His agent's.
	await sam.call("DELETE", `/doc-comments/${made.id}`);
	assert.equal((await comments()).length, 0);
});

it("puts a suggestion in the doc only once someone accepts it", async () => {
	const { greg, sam, doc, save, history, comments } = await start();
	const claude = await greg.agent("Claude");
	const suggest = (on: string, new_text: string) =>
		claude.tool("comment_doc", { doc_id: doc.id, on, new_text, body: "Clearer" });
	assert.equal((await suggest("not there", "x")).failed, true);
	assert.equal((await suggest("The ", "A ")).failed, true); // Twice in the doc.
	const first = numberAfter(
		"comment",
		(await suggest("The **stairs** creak.", "The **stairs** are loud.")).text,
	);
	const second = numberAfter("comment", (await suggest("The door is red.", "")).text);
	assert.equal((await greg.call<Doc>("GET", `/docs/${doc.id}`)).body, BODY);

	await sam.call("POST", `/doc-comments/${first}/accept`);
	const now = await greg.call<Doc>("GET", `/docs/${doc.id}`);
	assert.equal(now.body, BODY.replace("creak", "are loud"));
	assert.match((await history())[0]!.note, /claude.*Clearer/i);
	assert.equal((await sam.raw("POST", `/doc-comments/${first}/accept`)).status, 400);

	// The passage changed since, so there is nothing to replace.
	await save(greg, now, now.body.replace("red", "green"));
	assert.equal((await sam.raw("POST", `/doc-comments/${second}/accept`)).status, 409);
	await sam.call("POST", `/doc-comments/${second}/check`, {});
	assert.deepEqual(
		(await comments()).map((c) => c.state),
		["accepted", "refused"],
	);
	const other = await newSpace("Eve");
	assert.equal((await other.raw("GET", `/docs/${doc.id}/comments`)).status, 404);
});
