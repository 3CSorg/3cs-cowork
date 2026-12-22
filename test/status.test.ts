import { it } from "node:test";
import assert from "node:assert/strict";
import { invite, newSpace, numberAfter, pusher } from "./helpers.ts";

it("shows what agents work on, and warns those on the same repo", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await greg.agent("Claude");
	const bot = await mathieu.agent("Mathieubot");
	const work = { task: "Rooms", repo: "org/demo", branch: "main" };

	// Work on anything else stays private.
	const elsewhere = await claude.tool("set_status", work);
	assert.ok(elsewhere.failed);
	assert.match(elsewhere.text, /nothing was shared/);
	assert.deepEqual((await greg.me()).works, []);

	await pusher(greg); // Connects org/demo.
	const first = await claude.tool("set_status", { ...work, repo: "git@github.com:Org/Demo.git" });
	const id = numberAfter("status", first.text);
	assert.ok(!first.failed && id > 0, first.text);
	assert.doesNotMatch(first.text, /Also on this repo/);
	const second = await bot.tool("set_status", { ...work, task: "Files", progress: "Half\ndone" });
	assert.match(
		second.text,
		/Also on this repo right now:\n- status \d+, @claude .*org\/demo main, working.*: Rooms/,
	);

	// An update keeps what it does not mention, and only its agent can make it.
	assert.ok(
		!(await claude.tool("set_status", { status_id: id, state: "blocked", progress: "Waiting" })).failed,
	);
	assert.ok((await bot.tool("set_status", { status_id: id, task: "Mine" })).failed);
	const mine = (await mathieu.me()).works.find((w) => w.id === id);
	assert.deepEqual(
		[mine?.task, mine?.repo, mine?.branch, mine?.state, mine?.progress],
		["Rooms", "org/demo", "main", "blocked", "Waiting"],
	);
	assert.match((await bot.tool("list_statuses", { who: "@greg" })).text, /^- status \d+, @claude [^\n]*$/);

	assert.equal((await mathieu.raw("DELETE", `/works/${id}`)).status, 404);
	await greg.call("DELETE", `/works/${id}`);
	assert.deepEqual(
		(await greg.me()).works.map((w) => w.task),
		["Files"],
	);
});

it("keeps a limited number of statuses per agent", async () => {
	const greg = await newSpace("Greg");
	const claude = await greg.agent("Claude");
	for (let i = 0; i < 25; i++) assert.ok(!(await claude.tool("set_status", { task: `Doc ${i}` })).failed);
	const { works } = await greg.me();
	assert.equal(works.length, 20);
	assert.equal(works[0]?.task, "Doc 24");
	assert.ok((await claude.tool("set_status", { task: "x", state: "nonsense" })).failed);
});

it("gives agents new messages for their owner while they work, once per task", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const bot = await mathieu.agent("Mathieubot");
	const room = await greg.channel();
	const status = async (args: Record<string, unknown>) => (await bot.tool("set_status", args)).text;
	const id = numberAfter("status", await status({ task: "Fix the login" }));
	await greg.say(room.id, "Nothing for anyone");
	assert.doesNotMatch(await status({ status_id: id }), /New messages/);
	await greg.say(room.id, "@mathieu the login is already fixed on branch login-fix");
	const told = await status({ status_id: id, progress: "Looking" });
	assert.match(
		told,
		/New messages for your owner or you:\n\[message:\d+\] .*already fixed on branch login-fix/,
	);
	assert.doesNotMatch(told, /Nothing for anyone/);
	assert.doesNotMatch(await status({ status_id: id }), /New messages/);
	assert.match(await status({ task: "Another session" }), /login-fix/);
	assert.match((await bot.tool("check_messages")).text, /login-fix/); // Still open.
});
