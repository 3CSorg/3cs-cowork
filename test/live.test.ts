import { afterEach, it } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { HubEvent } from "../web/shared.ts";
import { ORIGIN, Person, invite, newSpace } from "./helpers.ts";

const open: WebSocket[] = [];
afterEach(() => open.splice(0).forEach((socket) => socket.close()));

/** A browser tab: collects what the server sends. */
async function tab(person: Person, project = "") {
	const options = { headers: { cookie: person.cookie } } as unknown as string[];
	const socket = new WebSocket(ORIGIN.replace("http", "ws") + "/api/ws?project=" + project, options);
	open.push(socket);
	const events: HubEvent[] = [];
	socket.addEventListener("message", (e) => events.push(JSON.parse(String(e.data)) as HubEvent));
	const closed = once(socket, "close") as Promise<[CloseEvent]>;
	await once(socket, "open");
	const until = async (type: HubEvent["type"]) => {
		for (let i = 0; i < 100; i++) {
			const found = events.find((e) => e.type === type);
			if (found) return found;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		throw new Error(`no ${type} event, only ${events.map((e) => e.type).join(", ")}`);
	};
	return { events, closed, until };
}

it("keeps only the requesting session across projects when replacing a personal key", async () => {
	const owner = await newSpace();
	const bot = await owner.agent("Bot");
	const { id } = await owner.call<{ id: string }>("POST", "/projects", { spaceName: "Other" });
	const login = await owner.raw("POST", "/login", { key: owner.key });
	const other = new Person(login.headers.get("set-cookie")!.split(";")[0]!, owner.key);
	const [home, linked, mine] = await Promise.all([tab(other), tab(other, id), tab(owner)]);
	await owner.call("POST", "/key");
	assert.equal((await other.raw("POST", "/key")).status, 401);
	assert.equal((await other.raw("GET", "/me")).status, 401);
	for (const socket of [home, linked]) assert.equal((await socket.closed)[0].code, 4002);
	await owner.say(1, "Still here");
	await mine.until("message");
	assert.equal((await bot.rpc("tools/list", {})).status, 200);
});

it("sends updates live, but private messages only to those in the conversation", async () => {
	const greg = await newSpace();
	const mathieu = await invite(greg, "Mathieu");
	const zoe = await invite(greg, "Zoe");
	const [his, hers] = await Promise.all([tab(mathieu), tab(zoe)]);
	const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: (await mathieu.me()).me.id });
	await greg.say(dm.id, "secret");
	assert.equal(((await his.until("message")) as { message: { body: string } }).message.body, "secret");
	await greg.call("POST", "/docs", { title: "Plan", body: "x" });
	await hers.until("doc");
	assert.doesNotMatch(JSON.stringify(hers.events), /secret/);
	assert(!hers.events.some((e) => e.type === "room"));
});

it("shows an agent's new color to everyone", async () => {
	const greg = await newSpace();
	const zoe = await invite(greg, "Zoe");
	const { id } = (await greg.agent("Claude")).member;
	const hers = await tab(zoe);
	await greg.call("PUT", `/agents/${id}/color`, { color: "teal" });
	const { members } = (await hers.until("members")) as Extract<HubEvent, { type: "members" }>;
	assert.equal(members.find((m) => m.id === id)?.color, "teal");
});

it("tells nobody about a request that failed", async () => {
	const greg = await newSpace();
	const agent = await greg.agent("Claude");
	const general = await greg.channel();
	const { asks } = await greg.say(general.id, "@claude ready?");
	const mine = await tab(greg);
	const refused = await agent.tool("answer", { question_id: asks[0].id, body: "Yes", sources: ["doc:99"] });
	assert.equal(refused.failed, true);
	assert.equal((await greg.read(general.id)).length, 1);
	await greg.call("POST", "/docs", { title: "After", body: "" });
	await mine.until("doc");
	assert(!mine.events.some((e) => e.type === "message" || e.type === "asks"));
});

it("closes the tabs of a removed person, and of a session that signed out", async () => {
	const greg = await newSpace();
	const mathieu = await invite(greg, "Mathieu");
	const [mine, his] = await Promise.all([tab(greg), tab(mathieu)]);
	await greg.call("POST", `/members/${(await mathieu.me()).me.id}/remove`);
	assert.equal((await his.closed)[0].code, 4001);
	await greg.call("POST", "/logout");
	assert.equal((await mine.closed)[0].code, 4002);
});
