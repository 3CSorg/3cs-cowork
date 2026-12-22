import { it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { newSpace, invite, request, numberAfter, pusher } from "./helpers.ts";
import type { Doc, DocRevision, Push, PushSource } from "../web/shared.ts";

it("routes @Mathieu to one shared question, filtered by Grégoire, with one answer in the original channel", async () => {
	const greg = await newSpace("Grégoire");
	const mathieu = await invite(greg, "Mathieu");
	const adam = await invite(greg, "Adam");
	const { id } = await greg.channel();
	const question = await greg.say(id, "@Mathieu, où en est l’API ?");
	assert.equal(question.asks.length, 1);
	const question_id = question.asks[0].id;
	const claude = await mathieu.agent("Claude");
	const codex = await mathieu.agent("Codex");
	const other = await adam.agent("Codex");
	await adam.say(id, "@Mathieu autre piste", "lead");
	for (const agent of [claude, codex]) {
		const result = await agent.tool("check_messages", { from: "Grégoire" });
		assert.equal(numberAfter("Question", result.text), question_id);
		assert.match(result.text, /API/);
		assert.doesNotMatch(result.text, /autre piste/);
	}
	const reply = { question_id, body: "La route est prête." };
	assert.equal((await other.tool("answer", reply)).failed, true);
	assert.equal((await adam.raw("POST", `/asks/${question_id}/reply`, reply)).status, 403);
	const replies = await Promise.all([claude.tool("answer", reply), codex.tool("answer", reply)]);
	assert.equal(replies.filter((r) => !r.failed).length, 1);
	assert.equal((await mathieu.raw("POST", `/asks/${question_id}/reply`, reply)).status, 409);
	const answers = (await greg.read(id)).filter((m) => m.replyTo === question.id);
	assert.equal(answers.length, 1);
	assert.equal(answers[0].body, reply.body);
	assert.equal(answers[0].roomId, id);
	assert.equal(
		(await codex.tool("check_messages", { from: "@gregoire" })).text,
		"Nothing is waiting for you.",
	);
	assert.match((await claude.tool("check_messages", { from: "Adam" })).text, /autre piste/);
	assert.equal((await codex.tool("check_messages")).text, "Nothing is waiting for you.");
});

it("keeps personal DMs private and lets a person answer a mention before their clients", async () => {
	const greg = await newSpace("Grégoire");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await mathieu.agent("Mathieubot");
	const codex = await mathieu.agent("Codex");
	const owner = (await mathieu.me()).me;
	const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: owner.id });
	assert.equal((await greg.say(dm.id, "@Mathieu secret")).asks.length, 0);
	const botDM = await greg.call<{ id: number }>("POST", "/dms", { memberId: claude.member.id });
	const privateAsk = (await greg.say(botDM.id, "private")).asks[0];
	assert.equal((await codex.tool("check_messages")).text, "Nothing is waiting for you.");
	assert.equal((await codex.tool("answer", { question_id: privateAsk.id, body: "no" })).failed, true);
	const room = await greg.channel();
	const question = await greg.say(room.id, "@mathieubot @MATHIEU @mathieu API ?");
	assert.equal(question.asks.length, 1);
	const question_id = question.asks[0].id;
	assert.equal(
		(await claude.tool("answer", { question_id, body: "no", sources: [`message:${privateAsk.messageId}`] }))
			.failed,
		true,
	);
	await mathieu.call("POST", `/asks/${question_id}/reply`, { body: "En cours" });
	const answer = (await greg.read(room.id)).at(-1)!;
	assert.equal(answer.authorId, owner.id);
	assert.equal(answer.replyTo, question.id);
	assert.equal((await claude.tool("answer", { question_id, body: "late" })).failed, true);
	assert.equal(
		(await codex.tool("post_message", { room: "#general", reply_to: question.id, body: "late" })).failed,
		true,
	);
	assert.equal((await mathieu.say(room.id, "@Grégoire reçu ?")).asks[0].agentId, (await greg.me()).me.id);
});

it("updates a documented change over MCP without overwriting concurrent edits or clipping long docs", async () => {
	const owner = await newSpace();
	const agent = await owner.agent("Codex");
	const { tools } = await agent.result<{ tools: { name: string }[] }>("tools/list", {});
	for (const name of ["list_docs", "read_doc", "edit_doc", "create_doc"])
		assert(tools.some((t) => t.name === name));
	const prefix = "x".repeat(11999) + "📌\r\n" + "abc ".repeat(3100);
	const body = prefix + "Run npm start to launch.\r\n";
	const doc = await owner.call<Doc>("POST", "/docs", { title: "Setup", folder: "Dev", body });
	const doc_id = doc.id;
	assert.match((await agent.tool("list_docs", { search: "launch", folder: "Dev" })).text, /Setup/);
	const first = await agent.tool("read_doc", { doc_id });
	assert.match(first.text, /offset=11999, version=1/);
	const next = await agent.tool("read_doc", { doc_id, version: 1, offset: 11999 });
	assert.match(next.text, /📌\r\n> abc/);
	const read = await agent.tool("read_doc", { doc_id, find: "npm start" });
	assert.match(read.text, /Run npm start to launch/);
	const edit = {
		doc_id,
		version: 1,
		old_text: "npm start",
		new_text: "npm run dev",
		note: "New dev command",
		title: "Local setup",
	};
	await owner.call("PUT", "/docs/" + doc_id, { title: doc.title, baseRev: 1, body: body + "Keep this." });
	assert.equal((await agent.tool("edit_doc", edit)).failed, true);
	assert.equal((await agent.tool("read_doc", { doc_id, version: 1, offset: 11999 })).failed, true);
	assert.match((await agent.tool("read_doc", { doc_id, find: "npm start" })).text, /Version: 2/);
	assert.match((await agent.tool("edit_doc", { ...edit, version: 2 })).text, /version 3/);
	const saved = await owner.call<Doc>("GET", "/docs/" + doc_id);
	assert.equal(saved.body, body.replace("npm start", "npm run dev") + "Keep this.");
	assert.equal(saved.folder, "Dev");
	assert.equal(saved.title, edit.title);
	const [revision] = await owner.call<DocRevision[]>("GET", "/docs/" + doc_id + "/history");
	assert.equal(revision.authorId, agent.member.id);
	assert.equal(revision.note, edit.note);
	assert.match((await agent.tool("read_doc", { doc_id, find: "npm run dev" })).text, /Version: 3/);
});

it("three independent MCP clients discover only their rooms and share docs, leads and replies", async () => {
	const owner = await newSpace();
	const codex = await owner.agent("Codex");
	const claude = await owner.agent("Claude");
	const agy = await owner.agent("Agy");
	const names = new Set(
		(await codex.result<{ tools: { name: string }[] }>("tools/list", {})).tools.map((t) => t.name),
	);
	for (const name of ["list_rooms", "github_activity", "read_push"]) assert(names.has(name));
	await owner.call("POST", "/rooms", { name: "projet" });
	assert.match((await agy.tool("list_rooms")).text, /#projet/);
	assert.equal((await codex.tool("post_message", { room: "#projet", body: "Plan" })).failed, false);
	assert.match((await claude.tool("read_room", { room: "#projet", all: true })).text, /Plan/);
	assert.equal((await claude.tool("send_lead", { agent: "@agy", lead: "Check this" })).failed, false);
	assert.match((await agy.tool("list_rooms")).text, /@claude/);
	assert.doesNotMatch((await codex.tool("list_rooms")).text, /@claude/);
	assert.equal((await codex.tool("read_room", { room: "@claude" })).failed, true);
	const lead = numberAfter("Lead", (await agy.tool("check_messages")).text);
	assert.equal((await agy.tool("rate_lead", { lead_id: lead, helped: true })).failed, false);
	const doc = await codex.tool("create_doc", { title: "Roadmap", body: "V1" });
	const id = Number(/doc:(\d+)/.exec(doc.text)?.[1]);
	assert.ok(id, doc.text);
	assert.match((await agy.tool("list_docs", { search: "Roadmap" })).text, /Roadmap/);
	assert.equal(
		(await claude.tool("edit_doc", { doc_id: id, version: 1, old_text: "V1", new_text: "V2" })).failed,
		false,
	);
	assert.match((await agy.tool("read_doc", { doc_id: id })).text, /V2/);
	await owner.call("POST", `/docs/${id}/archive`, {});
	assert.doesNotMatch((await agy.tool("list_docs")).text, /Roadmap/);
	await owner.call("POST", `/docs/${id}/archive`, { archived: false });
	assert.match((await agy.tool("list_docs")).text, /Roadmap/);
});

it("shares signed GitHub CLI snapshots without creating pushes or leaking across spaces", async () => {
	const owner = await newSpace();
	const outsider = await newSpace("Other");
	const agent = await owner.agent("Agy");
	const { space } = await owner.me();
	const repo = "org/demo";
	const { source, secret } = await owner.call<{ source: PushSource; secret: string }>("POST", "/sources", {
		repo,
	});
	const send = (payload: unknown, key = secret, header = "x-cowork-github") => {
		const body = typeof payload === "string" ? payload : JSON.stringify(payload);
		return request(`/hooks/${space.id}/${source.id}`, {
			method: "POST",
			body,
			headers: {
				[header]: "1",
				"x-hub-signature-256": "sha256=" + createHmac("sha256", key).update(body).digest("hex"),
			},
		});
	};
	const sha = "a".repeat(40);
	const data = {
		repo,
		commits: [{ sha, message: "Fix accents é", author: "Claude" }],
		threads: [
			{ number: 12, kind: "pull", title: "A PR" },
			{ number: 2, kind: "issues", title: "An issue" },
		],
	};
	assert.equal((await send(data, "invalid")).status, 401);
	for (const bad of [
		"{",
		{ ...data, repo: "other/repo" },
		{ ...data, threads: [{ kind: "invalid" }] },
		{ ...data, commits: Array(11).fill(data.commits[0]) },
	]) {
		assert.equal((await send(bad)).status, 400);
	}
	assert.equal((await send(data)).status, 200);
	assert.equal((await send(data)).status, 200);
	assert.equal((await owner.me()).sources[0].github?.commits.length, 1);
	assert.deepEqual(await owner.call("GET", "/pushes"), []);
	const text = (await agent.tool("github_activity", { repo: "ORG/demo" })).text;
	for (const expected of ["/pull/12", "/issues/2", "Fix accents é", "/commit/" + sha])
		assert(text.includes(expected));
	assert.doesNotMatch((await agent.tool("github_activity", { repo: "other/repo" })).text, /Fix accents/);
	assert.doesNotMatch(
		(await (await outsider.agent("OtherAgent")).tool("github_activity")).text,
		/Fix accents/,
	);
	assert.match((await agent.tool("whats_new")).text, /org\/demo/);
	assert.equal((await send({ ...data, threads: [] })).status, 200);
	assert.doesNotMatch((await agent.tool("github_activity")).text, /A PR/);
	const hook = `main\n${sha}\nGreg\n1\n${sha}\x1fGreg\x1fHello world`;
	assert.equal((await send(hook, secret, "x-cowork-push")).status, 200);
	const [push] = await owner.call<Push[]>("GET", "/pushes");
	assert.match((await agent.tool("read_push", { push_id: push.id })).text, /Hello world/);
	assert.equal((await agent.tool("read_push", { push_id: push.id + 1 })).failed, true);
	const friend = await invite(owner, "Friend");
	assert.equal((await friend.raw("POST", `/sources/${source.id}/remove`)).status, 403);
	await owner.call("POST", `/sources/${source.id}/remove`);
	assert.equal((await send(data)).status, 401);
	assert.doesNotMatch((await agent.tool("github_activity")).text, /Fix accents/);
});

it("tells agents why there is no GitHub activity, and which docs and pushes exist", async () => {
	const owner = await newSpace();
	const agent = await owner.agent("Codex");
	const activity = async (repo?: string) => (await agent.tool("github_activity", { repo })).text;
	assert.match(await activity(), /No repo is connected/);
	const noDoc = await agent.tool("read_doc", { doc_id: 99 });
	assert.equal(noDoc.failed, true);
	assert.match(noDoc.text, /no doc 99\. This project has no docs yet/);
	assert.match(
		(await agent.tool("read_push", { push_id: 99 })).text,
		/no push 99\. This project has no pushes yet/,
	);

	const push = await pusher(owner);
	assert.match(await activity(), /never synced for the connected repos: org\/demo/);
	assert.match(await activity("ORG/demo"), /org\/demo is connected, but/);
	assert.match(await activity("other/repo"), /other\/repo is not connected.*org\/demo/);

	const id = await push("a.ts");
	const doc = await owner.call<Doc>("POST", "/docs", { title: "Setup", body: "Hi" });
	const old = await owner.call<Doc>("POST", "/docs", { title: "Gone", body: "Hi" });
	await owner.call("POST", `/docs/${old.id}/archive`, {});
	for (const version of [undefined, 1]) {
		const wrong = await agent.tool("read_doc", { doc_id: 99, version });
		assert.equal(wrong.failed, true);
		assert.ok(wrong.text.includes(`doc:${doc.id} Setup`), wrong.text);
		assert.doesNotMatch(wrong.text, /Gone/);
	}
	const wrong = await agent.tool("read_push", { push_id: 99 });
	assert.equal(wrong.failed, true);
	assert.ok(wrong.text.includes(`push ${id}: org/demo, main`), wrong.text);
});

it("shows agents only what tags their owner, until they ask for the whole channel", async () => {
	const greg = await newSpace("Greg");
	const adam = await invite(greg, "Adam");
	const agent = await greg.agent("Claude");
	const { id } = await greg.channel();
	const general = `#${(await greg.channel()).name}`;
	await adam.say(id, "bavardage avant");
	await adam.say(id, "@Greg tu valides ?");
	await adam.say(id, "bavardage après");
	const question = await greg.say(id, "@Adam c'est prêt ?");
	await adam.call("POST", `/asks/${question.asks[0].id}/reply`, { body: "oui, prêt" });

	const inbox = (await agent.tool("check_messages")).text;
	assert.match(inbox, /tu valides/);
	assert.doesNotMatch(inbox, /bavardage/);
	const tags = (await agent.tool("read_room", { room: general })).text;
	assert.match(tags, /tu valides/);
	assert.match(tags, /oui, prêt/);
	assert.doesNotMatch(tags, /bavardage/);
	assert.match((await agent.tool("read_room", { room: general, all: true })).text, /bavardage avant/);
	const other = await (await invite(greg, "Zoe")).agent("Codex");
	assert.match((await other.tool("read_room", { room: general })).text, /No message here tags/);

	for (let i = 0; i < 12; i++) await adam.say(id, `sujet ${i}`);
	const found = (await agent.tool("search_messages", { search: "sujet" })).text;
	assert.equal(found.match(/\[message:/g)?.length, 10);
	assert.match(found, /There are more/);
});

it("keeps single-line metadata on one line in the app and tools", async () => {
	const owner = await newSpace();
	const agent = await owner.agent("Bot");
	const name = "One\u0085Two";
	for (const [path, body] of [
		["/docs", { title: name, body: "" }],
		["/docs", { title: "Plan", folder: name, body: "" }],
		["/rooms", { name: "talk", topic: name }],
		["/agents", { name }],
		["/agents", { name: "Other", model: name }],
		["/sources", { repo: name }],
	] as const) {
		assert.equal((await owner.raw("POST", path, body)).status, 400, path);
	}
	assert.equal((await agent.tool("create_doc", { title: name, body: "ok" })).failed, true);
});
