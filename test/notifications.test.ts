import assert from "node:assert/strict";
import { it } from "node:test";
import { createECDH, randomBytes } from "node:crypto";
import { newSpace, invite, request } from "./helpers.ts";

const path = "/notifications",
	settings = path + "/settings";
it("authenticates every notification route and validates browser subscriptions", async () => {
	for (const [method, url] of [
		["GET", path],
		["PUT", settings],
		["POST", path],
		["POST", path + "/remove"],
	] as const) {
		assert.equal((await request("/api" + url, { method })).status, 401);
	}
	const owner = await newSpace();
	const { publicKey } = await owner.call<{ publicKey: string }>("GET", path);
	assert.match(publicKey, /^[\w-]{87}$/);
	const keys = {
		p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
		auth: randomBytes(16).toString("base64url"),
	};
	const endpoint = "https://example.com/device";
	for (const bad of [
		{ endpoint, keys, owner: "another:1" },
		{ endpoint: "http://example.com", keys },
		{ endpoint, keys: { ...keys, auth: "x" } },
		{ endpoint, keys: { ...keys, p256dh: "x" } },
		{ endpoint: "https://user@example.com", keys },
	]) {
		assert.equal((await owner.raw("POST", path, bad)).status, 400);
	}
	for (const route of [path, path, path + "/remove", path + "/remove"]) {
		assert.deepEqual(await owner.call("POST", route, { endpoint, keys }), { ok: true });
	}
	for (let i = 0; i < 16; i++) {
		await owner.call("POST", path, { endpoint: endpoint + i, keys });
	}
	await owner.call("POST", path, { endpoint: endpoint + 0, keys });
	assert.equal((await owner.raw("POST", path, { endpoint, keys })).status, 429);
	await owner.call("POST", "/key");
	await owner.call("POST", path, { endpoint, keys });
	await owner.call("POST", "/logout");
	assert.equal((await owner.raw("GET", path)).status, 401);
});

it("merges account and project preferences independently and checks room access", async () => {
	const owner = await newSpace(),
		guest = await invite(owner, "Adam");
	const { id } = await owner.channel();
	const { id: project } = await owner.call<{ id: string }>("POST", "/projects", { spaceName: "Other" });
	const get = async (suffix = "") =>
		(
			await owner.call<{
				settings: {
					account: { preview: boolean; quiet: { from: string; timeZone: string } };
					project: { message: boolean; dm: boolean };
					rooms: Record<string, string>;
				};
			}>("GET", path + suffix)
		).settings;
	const defaults = await get();
	assert.equal(defaults.account.quiet.timeZone, "UTC");
	assert.equal(defaults.project.message, false);
	assert.equal(defaults.project.dm, true);
	await owner.call("PUT", settings, {
		account: { preview: false, quiet: { from: "21:30" } },
		project: { message: true },
		rooms: { [id]: "tags" },
	});
	const merged = await owner.call("PUT", settings, { account: { quiet: { timeZone: "Europe/Paris" } } });
	const current = await get();
	assert.deepEqual(current, merged);
	assert.equal(current.account.quiet.from, "21:30");
	assert.equal(current.rooms[id], "tags");
	assert.equal(current.project.message, true);
	const other = await get("?project=" + project);
	assert.deepEqual(other.account, current.account);
	assert.deepEqual(other.project, defaults.project);
	assert.deepEqual(other.rooms, {});
	assert.deepEqual((await guest.call<{ settings: unknown }>("GET", path)).settings, defaults);
	for (const patch of [
		{ unknown: {} },
		{ account: { preview: null } },
		{ project: { dm: 1 } },
		{ project: { other: true } },
		{ rooms: { [id]: "bad" } },
		{ account: { pausedUntil: -1 } },
		...[
			{ days: [7] },
			{ days: [1, 1] },
			{ days: ["2"] },
			{ on: 1 },
			{ from: "9:00" },
			{ to: "24:00" },
			{ timeZone: "Mars/Base" },
			{ bad: true },
		].map((quiet) => ({ account: { quiet } })),
	]) {
		assert.equal((await owner.raw("PUT", settings, patch)).status, 400);
	}
	assert.equal(
		(await owner.raw("PUT", settings, { rooms: { 999999: "all" }, account: { preview: true } })).status,
		404,
	);
	assert.deepEqual(await get(), current);
	await owner.call("PUT", settings, { rooms: { [id]: null } });
	assert.deepEqual((await get()).rooms, {});
});
