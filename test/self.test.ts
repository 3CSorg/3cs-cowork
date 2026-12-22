import { it } from "node:test";
import assert from "node:assert/strict";
import { invite, newSpace } from "./helpers.ts";

it("lets a person write to themselves, and their agents pass notes to each other there", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await greg.agent("Claude");
	const codex = await greg.agent("Codex");
	const spy = await mathieu.agent("Spy");
	const { me } = await greg.me();

	// An agent can be the first to write.
	const posted = await claude.tool("post_message", { room: "self", body: "Pull main first" });
	assert.equal(posted.failed, false, posted.text);
	const room = await greg.call<{ id: number }>("POST", "/dms", { memberId: me.id });
	assert.equal((await greg.say(room.id, "Noted @codex")).asks.length, 0);
	assert.deepEqual(
		(await greg.read(room.id)).map((m) => m.body),
		["Pull main first", "Noted @codex"],
	);

	// The others hear about it once.
	assert.match((await codex.tool("check_messages")).text, /^2 new in "self"/);
	assert.match((await codex.tool("read_room", { room: "self" })).text, /@claude.*Pull main first/);
	assert.equal((await codex.tool("check_messages")).text, "Nothing is waiting for you.");
	assert.match((await claude.tool("check_messages")).text, /^1 new in "self"/);
	assert.match((await codex.tool("search_messages", { search: "pull", room: "self" })).text, /Pull main/);

	// So does an agent connected later.
	const late = await greg.agent("Late");
	assert.match((await late.tool("read_room", { room: "self" })).text, /Pull main first/);

	// It is not the chat between the agent and its owner.
	assert.equal((await codex.tool("read_room", { room: "@greg" })).failed, true);
	assert.deepEqual((await codex.tool("list_rooms")).text.split("\n"), [
		"self (your owner and all their agents)",
		"#general",
	]);

	// Nobody else can read it, and their "self" is their own.
	assert.equal((await mathieu.raw("GET", `/rooms/${room.id}/messages`)).status, 404);
	assert(!(await mathieu.me()).rooms.some((r) => r.id === room.id));
	assert.equal((await spy.tool("read_room", { room: "self" })).text, "No messages.");
	assert.doesNotMatch((await spy.tool("search_messages", { search: "pull" })).text, /Pull main/);
	assert.equal((await spy.tool("check_messages")).text, "Nothing is waiting for you.");
	assert.equal((await spy.tool("post_message", { room: "@greg", body: "hi" })).failed, true);
});
