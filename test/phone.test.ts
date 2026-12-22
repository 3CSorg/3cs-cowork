import assert from "node:assert/strict";
import { it } from "node:test";
import { addToDraft, forgetDrafts, keepDrafts, takeDrafts } from "../web/drafts.ts";
import { type Place, readUpTo } from "../web/reading.ts";
import { follow, parentOf, trail } from "../web/trail.ts";
import type { Message } from "../web/shared.ts";

it("knows what is under a page, so that Back returns to it", () => {
	let state: unknown = null;
	let at = "/";
	const entries: Parameters<typeof follow>[0] = {
		get state() {
			return state;
		},
		pushState: (data) => void (state = data),
		replaceState: (data) => void (state = data),
	};
	follow(entries, () => at);
	assert.deepEqual(trail(entries), { depth: 0, from: null });
	entries.pushState({ page: 1 }, "", "/search");
	assert.deepEqual(state, { page: 1, cowork: { depth: 1, from: "/" } });
	at = "/search";
	entries.replaceState({ page: 2 }, "", "/search?q=a");
	assert.deepEqual(state, { page: 2, cowork: { depth: 1, from: "/" } });
	entries.pushState(null, "", "/room?id=1");
	assert.deepEqual(trail(entries), { depth: 2, from: "/search" });
});

it("goes to the list a page belongs to after a direct link", () => {
	const parents = Object.entries({
		"/room?id=3&project=a": "/",
		"/search": "/",
		"/docs?id=2": "/docs",
		"/mockups?id=2": "/mockups",
		"/mockups": null,
		"/pushes": "/more",
		"/status": "/more",
		"/people": "/more",
		"/docs": null,
		"/tasks": null,
		"/waiting": null,
		"/more": "/",
		"/": null,
	});
	for (const [page, parent] of parents) assert.equal(parentOf(page), parent, page);
});

it("marks as read what was on screen, and nothing further", () => {
	const unread = [10, 11, 12, 13].map((id) => ({ id }));
	const look = (places: Record<number, Place>, started = false) =>
		readUpTo(unread, (id) => places[id] ?? "down", started);
	// Opened at the first unread message: two of them fit.
	assert.deepEqual(look({ 10: "here", 11: "here" }), { started: true, away: "down", id: 11 });
	// Scrolling on.
	assert.deepEqual(look({ 10: "up", 11: "up", 12: "here" }, true), { started: true, away: "down", id: 12 });
	// Opened further down, from a search result: the ones above were never seen.
	assert.deepEqual(look({ 10: "up", 11: "up", 12: "here" }), { started: false, away: "up", id: undefined });
	// Reading something older.
	assert.deepEqual(look({}), { started: false, away: "down", id: undefined });
});

it("keeps what was being written in each project", () => {
	const items = new Map<string, string>();
	const store = {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key),
	};
	const none = { replies: new Map(), docDrafts: new Map() };
	const reply = { id: 7, body: "Friday?" } as Message;
	const docDraft = { title: "Plan", body: "Soon" } as never;
	keepDrafts(store, "a", {
		drafts: new Map([
			[1, "Hello"],
			[2, "  "],
		]),
		replies: new Map([[1, reply]]),
		docDrafts: new Map([[4, docDraft]]),
	});
	keepDrafts(store, "b", { drafts: new Map([[1, "Other"]]), ...none });
	const back = takeDrafts(store, "a");
	assert.deepEqual([...back!.drafts], [[1, "Hello"]]);
	assert.deepEqual(back!.replies.get(1), reply);
	assert.deepEqual(back!.docDrafts.get(4), docDraft);
	assert.equal(takeDrafts(store, "a"), null);
	keepDrafts(store, "b", { drafts: new Map(), ...none });
	assert.equal(takeDrafts(store, "b"), null);

	const tab = {
		"cowork-drafts-a": "[]",
		other: "1",
		removeItem: (key: string) => void delete tab[key],
	} as Record<string, unknown>;
	forgetDrafts(tab as unknown as Storage);
	assert.deepEqual(Object.keys(tab), ["other", "removeItem"]);
});

it("adds a prepared request after what was already written", () => {
	assert.equal(addToDraft(undefined, "Sum up push 3"), "Sum up push 3");
	assert.equal(addToDraft(" ", "Sum up push 3"), "Sum up push 3");
	const both = addToDraft("My draft\n", "Sum up push 3");
	assert.equal(both, "My draft\n\nSum up push 3");
	assert.equal(addToDraft(both, "Sum up push 3"), both);
});
