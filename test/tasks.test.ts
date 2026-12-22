import assert from "node:assert/strict";
import { it } from "node:test";
import { invite, newSpace, numberAfter } from "./helpers.ts";
import type { Task } from "../web/shared.ts";

it("shares one list of tasks between people and agents", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const bot = await mathieu.agent("Jarvis");
	const { id: gregId } = (await greg.me()).me;
	const { id: botId } = (await mathieu.me()).members.find((m) => m.handle === "jarvis")!;

	const made = await greg.call<Task>("POST", "/tasks", {
		title: "Record the scream",
		body: "Two takes",
		memberIds: [gregId, botId, gregId],
		due: "2026-12-31",
	});
	assert.deepEqual(
		[made.state, made.memberIds, made.start, made.due, made.docId, made.createdBy],
		["todo", [gregId, botId].sort(), "", "2026-12-31", null, gregId],
	);

	// What is due first comes first, and what has no date last.
	const later = await mathieu.call<Task>("POST", "/tasks", { title: "Menu" });
	const sooner = await mathieu.call<Task>("POST", "/tasks", { title: "Stairs", due: "2026-12-24" });
	const all = await greg.call<Task[]>("GET", "/tasks");
	assert.deepEqual(
		all.map((task) => task.id),
		[sooner.id, made.id, later.id],
	);

	// An agent sees them, and changes only what it names.
	const seen = await bot.tool("list_tasks", { who: "@jarvis" });
	assert.match(
		seen.text,
		/^- task \d+, todo: Record the scream, for .*@jarvis.*, due 2026-12-31\n> Two takes$/,
	);
	assert.ok(!(await bot.tool("save_task", { task_id: made.id, state: "done" })).failed);
	const done = (await greg.call<Task[]>("GET", "/tasks")).at(-1)!;
	assert.deepEqual([done.id, done.state, done.title, done.due], [made.id, "done", made.title, made.due]);
	assert.equal(done.updatedBy, botId);
	assert.doesNotMatch((await bot.tool("list_tasks")).text, /scream/);
	assert.match((await bot.tool("list_tasks", { state: "done" })).text, /scream/);

	const added = await bot.tool("save_task", {
		title: "Test the stairs",
		for: ["@greg"],
		start: "2026-12-23",
	});
	assert.ok(!added.failed, added.text);
	const id = numberAfter("task", added.text);
	assert.ok(!(await bot.tool("save_task", { task_id: id, for: [], start: "" })).failed);
	const changed = (await greg.call<Task[]>("GET", "/tasks")).find((task) => task.id === id)!;
	assert.deepEqual([changed.title, changed.memberIds, changed.start], ["Test the stairs", [], ""]);
	assert.ok((await bot.tool("save_task", { details: "No title" })).failed);
	assert.ok((await bot.tool("save_task", { title: "Two\nlines" })).failed);
	assert.ok((await bot.tool("save_task", { title: "x", for: ["@nobody"] })).failed);

	await greg.call("DELETE", `/tasks/${id}`);
	assert.ok(!(await greg.call<Task[]>("GET", "/tasks")).some((task) => task.id === id));
});

it("refuses what a task cannot be", async () => {
	const greg = await newSpace("Greg");
	const stranger = await newSpace("Someone");
	const task = await greg.call<Task>("POST", "/tasks", { title: "Stairs", start: "2026-12-24" });
	const doc = await greg.call<{ id: number }>("POST", "/docs", { title: "Level 1", body: "" });
	const refused = async (method: string, path: string, body: unknown, status: number) =>
		assert.equal((await greg.raw(method, path, body)).status, status, JSON.stringify(body));
	await refused("POST", "/tasks", { title: " " }, 400);
	await refused("POST", "/tasks", {}, 400);
	await refused("PATCH", `/tasks/${task.id}`, { state: "later" }, 400);
	await refused("PATCH", `/tasks/${task.id}`, { due: "2026-02-30" }, 400);
	await refused("PATCH", `/tasks/${task.id}`, { due: "2026-12-01" }, 400);
	await refused("PATCH", `/tasks/${task.id}`, { memberIds: [999_999] }, 404);
	await refused("PATCH", `/tasks/${task.id}`, { memberIds: "all" }, 400);
	await refused("PATCH", `/tasks/${task.id}`, { docId: 999 }, 404);
	await refused("PATCH", "/tasks/0", { title: "Not a new one" }, 404);
	await refused("PATCH", `/tasks/${task.id}`, { docId: doc.id }, 200);
	await refused("PATCH", `/tasks/${task.id}`, { docId: null, title: "Steps" }, 200);
	const [kept] = await greg.call<Task[]>("GET", "/tasks");
	assert.deepEqual([kept!.title, kept!.docId, kept!.start], ["Steps", null, "2026-12-24"]);
	assert.deepEqual(await stranger.call<Task[]>("GET", "/tasks"), []);
});
