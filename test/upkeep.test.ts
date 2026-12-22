import { it } from "node:test";
import assert from "node:assert/strict";
import type { Doc, DocSummary, Waiting } from "../web/shared.ts";
import { type Person, invite, newSpace, numberAfter, pusher } from "./helpers.ts";

const labels = async (person: Person, id: number) =>
	(await person.call<Doc>("GET", `/docs/${id}`)).outdated.map((change) => change.label);

it("puts a doc in doubt when a push changes what it covers, until someone edits or confirms it", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const push = await pusher(greg);
	const doc = await mathieu.call<Doc>("POST", "/docs", {
		title: "Server",
		body: "a",
		covers: ["server/deep/hub.go", "server/deep", "./server/", "web\\app.ts", "web/app.ts"],
	});
	assert.deepEqual(doc.covers, ["server", "web/app.ts"]);

	await push("README.md", "server.md", "server2/a.go", "web/app.tsx");
	assert.deepEqual(await labels(greg, doc.id), []);
	await push("server/deep/hub.go", "web/app.ts");
	assert.deepEqual(await labels(greg, doc.id), ["server/deep/hub.go", "web/app.ts"]);
	const [listed] = await greg.call<DocSummary[]>("GET", "/docs");
	assert.equal(listed.outdated.length, 2);

	// A new title or folder does not make the text right.
	const edit = (rev: number, change: object) =>
		mathieu.call<Doc>("PUT", `/docs/${doc.id}`, { baseRev: rev, title: "Server", body: "a", ...change });
	assert.equal((await edit(1, { title: "The server" })).outdated.length, 2);
	assert.equal((await edit(2, { title: "The server", body: "b" })).outdated.length, 0);

	await push("server/hub.go");
	assert.deepEqual(await labels(greg, doc.id), ["server/hub.go"]);
	const confirmed = await mathieu.call<Doc>("POST", `/docs/${doc.id}/check`);
	assert.deepEqual([confirmed.outdated, confirmed.rev], [[], 3]);

	// Covered files change without a new version.
	const moved = await edit(3, { title: "The server", body: "b", covers: ["docs"] });
	assert.deepEqual([moved.covers, moved.rev], [["docs"], 3]);
	for (const path of ["", "/etc", "../x", "src/*.ts", "."]) {
		const bad = { baseRev: 3, title: "The server", body: "b", covers: ["ok", path] };
		assert.equal((await mathieu.raw("PUT", `/docs/${doc.id}`, bad)).status, 400, path);
	}
	assert.deepEqual((await greg.call<Doc>("GET", `/docs/${doc.id}`)).covers, ["docs"]);
});

it("does not doubt a doc its author updated just before pushing the code", async () => {
	const greg = await newSpace("Greg");
	const claude = await greg.agent("Claude");
	const push = await pusher(greg);
	const made = await claude.tool("create_doc", { title: "Hub", body: "a", covers: ["server/hub.go"] });
	const id = Number(/doc:(\d+)/.exec(made.text)?.[1]);
	await push("server/hub.go");
	assert.deepEqual(await labels(greg, id), []);
	await push("server/hub.go");
	assert.deepEqual(await labels(greg, id), ["server/hub.go"]);
});

it("tells agents to update docs by default, and which ones", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await greg.agent("Claude");
	const { instructions } = await claude.result<{ instructions: string }>("initialize", {
		protocolVersion: "2025-06-18",
		capabilities: {},
		clientInfo: { name: "test", version: "1" },
	});
	assert.match(instructions, /^.*\n\nKeep the docs up to date by default\n/);
	// Some clients cut longer instructions.
	assert.ok(Buffer.byteLength(instructions) < 2048);
	assert.match(instructions, /answer it once done/);

	// An agent that does what a message asks must also close it.
	assert.doesNotMatch((await claude.tool("check_messages")).text, /last step/);
	const [general] = (await mathieu.me()).rooms;
	await mathieu.call("POST", `/rooms/${general!.id}/messages`, { body: "@greg add a reply button" });
	assert.match((await claude.tool("check_messages")).text, /answering it is the last step of that task/);

	const push = await pusher(greg);
	const create = async (title: string, body: string, covers: string[]) =>
		(await mathieu.call<Doc>("POST", "/docs", { title, body, covers })).id;
	const covering = await create("Server", "a", ["server"]);
	await create("Mention", "See hub.go", []);
	await create("Web", "index.ts", ["web"]);
	await push("web/index.ts");

	const found = await claude.tool("docs_to_update", { files: ["server/hub.go", "lib/index.ts"] });
	assert.match(found.text, /"Server".* It covers server\/hub\.go/);
	assert.match(found.text, /"Mention".* It mentions hub\.go/);
	assert.match(found.text, /only tell your user: doc:\d+ "Web"$/);
	const many = Array.from({ length: 499 }, (_, i) => `other/${i}.go`);
	assert.match((await claude.tool("docs_to_update", { files: [...many, "server"] })).text, /"Server"/);
	assert.match((await claude.tool("docs_to_update", { files: ["server"] })).text, /"Server"/);
	assert.match((await claude.tool("docs_to_update", { files: ["lib/a.go"] })).text, /^No doc is linked/);
	assert.equal((await claude.tool("docs_to_update", { files: ["C:/repo/a.go"] })).failed, true);

	await push("server/hub.go");
	const doubt = /Possibly out of date: server\/hub\.go changed in push:\d+/;
	assert.match((await claude.tool("list_docs")).text, doubt);
	assert.match((await claude.tool("read_doc", { doc_id: covering })).text, doubt);
	assert.match((await claude.tool("whats_new")).text, /# Docs possibly out of date\n- /);
	assert.equal((await claude.tool("confirm_doc", { doc_id: covering, version: 9 })).failed, true);
	assert.match((await claude.tool("confirm_doc", { doc_id: covering, version: 1 })).text, /^Confirmed/);
	assert.doesNotMatch((await claude.tool("read_doc", { doc_id: covering })).text, /out of date/);

	const linked = { doc_id: covering, version: 1, old_text: "", new_text: "", covers: ["lib"] };
	assert.match((await claude.tool("edit_doc", linked)).text, /version 1\./);
	assert.match((await claude.tool("read_doc", { doc_id: covering })).text, /Covers: lib\n/);
});

it("gathers what waits for each person", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const zoe = await invite(greg, "Zoe");
	const claude = await greg.agent("Claude");
	const bot = await mathieu.agent("Bot");
	const general = (await greg.channel()).id;
	const waiting = async (person: Person) => {
		const { questions, answers } = await person.call<Waiting>("GET", "/waiting");
		return [questions.map((q) => q.body), answers.map((a) => a.answer.body)];
	};

	const { asks } = await greg.say(general, "@mathieu ready?");
	await greg.say(general, "@mathieu a hint", "lead");
	const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: bot.member.id });
	await greg.say(dm.id, "And you?");
	assert.deepEqual(await waiting(mathieu), [["@mathieu ready?", "And you?"], []]);
	for (const person of [greg, zoe]) assert.deepEqual(await waiting(person), [[], []]);

	const reply = await mathieu.call<{ id: number }>("POST", `/asks/${asks[0].id}/reply`, { body: "Yes" });
	assert.deepEqual(await waiting(mathieu), [["And you?"], []]);
	assert.deepEqual(await waiting(greg), [[], ["Yes"]]);
	await greg.call("POST", `/rooms/${general}/read`, { messageId: reply.id });
	assert.deepEqual(await waiting(greg), [[], []]);

	// What I ask my own agent does not wait for me, but an agent's question to it does.
	const own = await mathieu.call<{ id: number }>("POST", "/dms", { memberId: bot.member.id });
	await mathieu.say(own.id, "Mine");
	await claude.tool("ask_agent", { agent: "@bot", question: "From Claude" });
	assert.deepEqual(await waiting(mathieu), [["And you?", "From Claude"], []]);
	const inbox = (await bot.tool("check_messages", { from: "@claude" })).text;
	await bot.tool("answer", { question_id: numberAfter("Question", inbox), body: "Done" });
	assert.deepEqual(await waiting(mathieu), [["And you?"], []]);
	assert.deepEqual(await waiting(greg), [[], []]);
});
