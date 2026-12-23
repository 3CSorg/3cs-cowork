import { it } from "node:test";
import assert from "node:assert/strict";
import { loadMessages, signedOut, state } from "../web/store.ts";

it("discards the previous tab session and any messages still on their way", async () => {
	const pages: string[] = [];
	const pending = Promise.withResolvers<Response>();
	Object.assign(globalThis, {
		window: {},
		location: { search: "", replace: (path: string) => pages.push(path) },
		sessionStorage: { getItem: () => null, removeItem: () => {} },
		fetch: () => pending.promise,
	});
	// An anonymous first visit must still show the sign-in form without reloading.
	signedOut();
	assert.deepEqual(pages, []);
	assert.equal(state.status, "signedOut");

	state.status = "ready";
	state.clipboard = { shapes: [], stacks: [], screens: [], from: "private" };
	const loading = loadMessages(1).catch(() => {});
	signedOut();
	pending.resolve(Response.json([{ id: 1, body: "private" }]));
	await loading;
	assert.equal(state.threads.size, 0);
	assert.equal(state.clipboard, null);
	assert.deepEqual(pages, ["/"]);
});
