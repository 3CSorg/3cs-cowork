import { it } from "node:test";
import assert from "node:assert/strict";
import { invite, newSpace, request } from "./helpers.ts";
import type { Project, Room } from "../web/shared.ts";

const PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

it("renames a channel and gives it a picture and a background", async () => {
	const greg = await newSpace();
	const adam = await invite(greg, "Adam");
	const { id, name, opacity } = await greg.channel();
	const other = await greg.call<Room>("POST", "/rooms", { name: "design" });
	const seen = async () => (await greg.me()).rooms.find((room) => room.id === id)!;
	assert.equal(opacity, 30);

	const change = { name: "#Tout  Le Monde", topic: "Hi", opacity: 55 };
	assert.equal((await adam.call<Room>("PUT", `/rooms/${id}`, change)).name, "tout-le-monde");
	const { topic, opacity: now } = await seen();
	assert.deepEqual([topic, now], ["Hi", 55]);
	// Its own name is not taken, another channel's is.
	await greg.call("PUT", `/rooms/${id}`, change);
	assert.equal((await greg.raw("PUT", `/rooms/${other.id}`, change)).status, 409);
	for (const bad of [{ name: "" }, { opacity: 0 }, { opacity: 101 }, { opacity: "x" }])
		assert.equal((await greg.raw("PUT", `/rooms/${id}`, { ...change, ...bad })).status, 400);
	await greg.call("PUT", `/rooms/${id}`, { ...change, name });

	for (const kind of ["picture", "background"] as const) {
		const path = `/rooms/${id}/${kind}`;
		assert.equal((await greg.raw("GET", path)).status, 404);
		assert.equal((await greg.raw("PUT", path, { image: "nope" })).status, 400);
		assert.equal((await greg.raw("PUT", path)).status, 400);
		await greg.call("PUT", path, { image: PNG });
		assert.equal(typeof (await seen())[kind], "string");
		assert.equal((await adam.raw("GET", path)).headers.get("content-type"), "image/png");
		assert.equal((await request("/api" + path)).status, 401);
		await greg.call("DELETE", path);
		assert.equal((await seen())[kind], null);
	}

	// Private chats have none of this.
	const dm = await greg.call<Room>("POST", "/dms", { memberId: (await adam.me()).me.id });
	assert.equal((await greg.raw("PUT", `/rooms/${dm.id}`, change)).status, 404);
	assert.equal((await greg.raw("PUT", `/rooms/${dm.id}/picture`, { image: PNG })).status, 404);
});

it("counts the unread messages meant for you, by room and by project", async () => {
	const greg = await newSpace();
	const adam = await invite(greg, "Adam");
	const { id } = await greg.channel();
	const adamId = (await adam.me()).me.id;
	const missed = async (room = id) => (await adam.me()).rooms.find((r) => r.id === room)!.missed;
	const project = async () => {
		const [{ missed, unread }] = await adam.call<Project[]>("GET", "/projects");
		return [missed, unread];
	};
	await adam.call("POST", `/rooms/${id}/read`, { messageId: Number.MAX_SAFE_INTEGER });
	assert.deepEqual(await project(), [0, false]);

	await greg.say(id, "Hello all");
	assert.deepEqual(await missed(), []);
	assert.deepEqual(await project(), [0, true]);

	const tag = await greg.say(id, "@adam look");
	assert.deepEqual(await missed(), [tag.id]);
	const dm = await greg.call<Room>("POST", "/dms", { memberId: adamId });
	const direct = await greg.say(dm.id, "Psst");
	assert.deepEqual(await missed(dm.id), [direct.id]);
	assert.deepEqual(await project(), [2, true]);

	// Silenced rooms do not count for the project.
	await adam.call("PUT", "/notifications/settings", { rooms: { [dm.id]: "none" } });
	assert.deepEqual(await project(), [1, true]);

	const mine = await adam.say(id, "Seen");
	assert.deepEqual(await missed(), []);
	const reply = await greg.call<{ id: number }>("POST", `/rooms/${id}/messages`, {
		body: "Great",
		mode: "question",
		replyTo: mine.id,
	});
	assert.deepEqual(await missed(), [reply.id]);
	await adam.call("POST", `/rooms/${id}/read`, { messageId: reply.id });
	assert.deepEqual(await missed(), []);
});
