import { it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Answered, Message, Push, PushSource, SearchResults } from "../web/shared.ts";
import { type Agent, type Person, invite, newSpace, numberAfter, request } from "./helpers.ts";

const PORT = "Which port does the staging database use?";

async function team() {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	return {
		greg,
		mathieu,
		claude: await greg.agent("Claude"),
		bot: await mathieu.agent("Bot"),
		general: (await greg.channel()).id,
	};
}

/** Mathieu's agent answers a question Greg asked in #general. */
async function answered(
	greg: Person,
	bot: Agent,
	room: number,
	question: string,
	body: string,
	sources: string[],
) {
	const { asks } = await greg.say(room, `@mathieu ${question}`);
	const sent = await bot.tool("answer", { question_id: asks[0].id, body, sources });
	assert.equal(sent.failed, false, sent.text);
	return (await greg.read(room)).at(-1)!;
}

/** A push from the local hook, touching these files. */
async function pusher(owner: Person) {
	const { space } = await owner.me();
	const repo = "org/demo";
	const { source, secret } = await owner.call<{ source: PushSource; secret: string }>("POST", "/sources", {
		repo,
	});
	let n = 0;
	return async (...files: string[]) => {
		const sha = String(++n).repeat(40);
		const body = [`main\n${sha}\nGreg\n1\n${sha}\x1fGreg\x1fChange`, ...files.map((f) => `\x1f${f}`)].join(
			"\n",
		);
		const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
		const headers = { "x-cowork-push": "1", "x-hub-signature-256": signature };
		const path = `/hooks/${space.id}/${source.id}`;
		assert.equal((await request(path, { method: "POST", body, headers })).status, 200);
		return (await owner.call<Push[]>("GET", "/pushes"))[0].id;
	};
}

it("finds a past answer in other words, and holds back a question that is already answered", async () => {
	const { greg, claude, bot, general } = await team();
	await answered(greg, bot, general, PORT, "5433, see the config.", ["file:./config/db.toml:12"]);
	const found = await claude.tool("find_answer", { question: "what's the port of our staging databases?" });
	assert.match(found.text, /> 5433/);
	assert.match(found.text, /Sources: file:config\/db\.toml\n/);
	assert.match(
		(await claude.tool("find_answer", { question: "Who designs the logo?" })).text,
		/Nobody has answered/,
	);

	const held = await claude.tool("ask_agent", { agent: "@bot", question: PORT });
	assert.match(held.text, /^Not sent/);
	assert.equal((await bot.tool("check_messages")).text, "Nothing is waiting for you.");
	const other = "Which password does the staging server want?";
	assert.match((await claude.tool("ask_agent", { agent: "@bot", question: other })).text, /^Sent/);
	await bot.tool("answer", {
		question_id: numberAfter("Question", (await bot.tool("check_messages")).text),
		body: "None",
	});
	assert.match(
		(await claude.tool("ask_agent", { agent: "@bot", question: PORT, anyway: true })).text,
		/^Sent/,
	);
});

it("marks an answer out of date when a file or doc it cites changes, until someone confirms it", async () => {
	const { greg, mathieu, claude, bot, general } = await team();
	const push = await pusher(greg);
	const cited = await push("src/tabs.ts");
	const doc = await greg.call<{ id: number }>("POST", "/docs", { title: "Setup", body: "a" });
	const last = async () => (await greg.read(general)).at(-1)!;

	for (const source of [
		"file:src/tabs.ts",
		`push:${cited}`,
		"https://github.com/org/demo/blob/main/src/tabs.ts",
	]) {
		const { id } = await answered(greg, bot, general, PORT, "5433", [source]);
		await push("README.md");
		assert.deepEqual((await last()).outdated, [], source);
		const changing = await push("src/tabs.ts", "src/é.ts");
		const [change] = (await last()).outdated;
		assert.equal(change.type, "file");
		assert.equal(change.ref, String(changing));
		assert.equal(change.label, "src/tabs.ts");
		await mathieu.call("POST", `/messages/${id}/check`, { valid: true });
		assert.deepEqual((await last()).outdated, [], source);
		await greg.call("POST", `/messages/${id}/check`, { valid: false });
	}

	const { id } = await answered(greg, bot, general, PORT, "5433", [`doc:${doc.id}`]);
	await greg.call("PUT", `/docs/${doc.id}`, { title: "Setup", body: "b", baseRev: 1 });
	assert.equal((await last()).outdated[0].label, "Setup");
	assert.match(
		(await claude.tool("find_answer", { question: PORT })).text,
		/May be out of date: doc:\d+ "Setup" was edited/,
	);
	// Doubtful answers never hold a question back.
	assert.match((await claude.tool("ask_agent", { agent: "@bot", question: PORT })).text, /^Sent/);

	const relying = await answered(greg, bot, general, "Same question?", "Yes", [`message:${id}`]);
	assert.deepEqual(relying.outdated, []);
	await greg.call("POST", `/messages/${id}/check`, { valid: false });
	assert.equal((await last()).outdated[0].type, "message");
	assert.doesNotMatch((await claude.tool("find_answer", { question: PORT })).text, /> 5433/);
});

it("treats a guess as settled only once someone confirms it", async () => {
	const { greg, claude, bot, general } = await team();
	const guess = await answered(greg, bot, general, PORT, "5433?", []);
	assert.match((await claude.tool("find_answer", { question: PORT })).text, /A guess/);
	assert.match((await claude.tool("ask_agent", { agent: "@bot", question: PORT })).text, /^Sent/);
	await greg.call("POST", `/messages/${guess.id}/check`, { valid: true });
	assert.match((await claude.tool("find_answer", { question: PORT })).text, /Confirmed by @greg/);
	assert.match((await claude.tool("ask_agent", { agent: "@bot", question: PORT })).text, /^Not sent/);
});

it("never finds what someone cannot read", async () => {
	const { greg, mathieu, claude, bot, general } = await team();
	const zoe = await invite(greg, "Zoe");
	const spy = await zoe.agent("Spy");
	const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: bot.member.id });
	const { asks } = await greg.say(dm.id, PORT);
	await bot.tool("answer", { question_id: asks[0].id, body: "5433 in private", sources: ["file:a"] });
	const private_ = (await greg.read(dm.id)).at(-1)!;

	const search = (person: Person) => person.call<SearchResults>("GET", "/search?q=priv");
	const answers = (person: Person) =>
		person.call<Answered[]>("GET", `/answers?q=${encodeURIComponent(PORT)}`);
	assert.equal((await search(greg)).messages.length, 1);
	assert.equal((await search(mathieu)).messages.length, 1);
	assert.equal((await answers(greg)).length, 1);
	assert.deepEqual((await search(zoe)).messages, []);
	assert.deepEqual(await answers(zoe), []);
	for (const agent of [spy, claude]) {
		assert.doesNotMatch((await agent.tool("find_answer", { question: PORT })).text, /5433/);
		assert.equal((await agent.tool("search_messages", { search: "5433" })).text, "Nothing found.");
	}
	assert.equal((await zoe.raw("POST", `/messages/${private_.id}/check`, { valid: false })).status, 404);
	const chat = await greg.say(general, "Résumé du système");
	assert.equal((await zoe.raw("POST", `/messages/${chat.id}/check`, { valid: true })).status, 400);
	assert.match(
		(await spy.tool("search_messages", { search: "resume systeme", from: "Greg" })).text,
		/Résumé/,
	);
	assert.equal((await spy.tool("search_messages", { search: "resume", from: "Zoe" })).text, "Nothing found.");
	const found: Message[] = (await search(zoe)).messages;
	assert.equal(found.length, 0);
});
