import assert from "node:assert/strict";
import { it } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
	detectPreset,
	projectPreset,
	presets,
	mergeSettings,
	matchesKey,
	type Preferences,
} from "../web/notify.ts";

it("recognizes presets and preserves unrelated settings when removing an override", () => {
	for (const value of presets) assert.equal(detectPreset(projectPreset(value)), value);
	const old: Preferences = {
		account: {
			preview: true,
			pausedUntil: null,
			quiet: { on: false, days: [1], from: "22:00", to: "08:00", timeZone: "UTC" },
		},
		rooms: { 1: "tags", 2: "all" },
		project: projectPreset("notifyDefault"),
	};
	assert.equal(old.project.dm, true);
	assert.equal(old.project.agentMessage, false);
	const next = mergeSettings(old, {
		account: { preview: false },
		project: { message: true },
		rooms: { 1: null, 3: "none" },
	});
	assert.equal(detectPreset(next.project), "notifyCustom");
	assert.deepEqual(next.rooms, { 2: "all", 3: "none" });
	assert.equal(next.account.quiet, old.account.quiet);
	assert.equal(old.rooms[1], "tags");
	assert.equal(old.account.preview, true);
});
it("compares the unpadded VAPID key", () => {
	const key = new Uint8Array([255, 254]).buffer;
	assert(matchesKey(key, "__4"));
	assert(!matchesKey(key, "__8"));
	assert(!matchesKey(null, "__4"));
});

const origin = "https://app.test";
const url = "/room?id=1&project=one";
const payload = { project: "one", roomId: 1, tag: "one:1", title: "Hello", body: "Text", url };
const source = readFileSync(new URL("../public/sw-push.js", import.meta.url), "utf8");
function worker(path?: string, userAgent = "Chrome Safari") {
	const calls: string[] = [];
	const tab = {
		url: origin + path,
		focused: true,
		visibilityState: "visible",
		focus: () => calls.push("focus"),
		postMessage: (data: { url: string }) => calls.push(data.url),
	};
	const handlers: Record<string, (event: unknown) => void> = {};
	const self = {
		location: { origin },
		navigator: { userAgent },
		addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
		clients: { matchAll: async () => (path ? [tab] : []), openWindow: (href: string) => calls.push(href) },
		registration: {
			showNotification: (title: string, options: NotificationOptions & { renotify: boolean }) => {
				calls.push(title);
				if (title === "Hello") {
					assert.equal(options.tag, payload.tag);
					assert.equal(options.renotify, true);
					assert.equal(options.badge, "/badge.png");
					assert.equal(options.icon, "/icon-192.png");
				}
			},
		},
	};
	runInNewContext(source, { self, URL });
	function emit(name: string, fields: object) {
		let pending: Promise<void> | undefined;
		handlers[name]({ ...fields, waitUntil: (work: Promise<void>) => (pending = work) });
		return pending;
	}
	return {
		tab,
		calls,
		push: (json = () => payload) => emit("push", { data: { json } }),
		click: (target = url) =>
			emit("notificationclick", {
				notification: { data: { url: target }, close: () => calls.push("close") },
			}),
	};
}
it("skips only a visible focused match outside Safari", async () => {
	const same = worker(url);
	await same.push();
	assert.deepEqual(same.calls, []);
	same.tab.focused = false;
	await same.push();
	same.tab.focused = true;
	same.tab.visibilityState = "hidden";
	await same.push();
	assert.deepEqual(same.calls, ["Hello", "Hello"]);
	for (const w of [
		worker(),
		worker(url + "2"),
		worker(url, "AppleWebKit Safari"),
		worker("/room?id=2&project=one"),
	]) {
		await w.push();
		assert.deepEqual(w.calls, ["Hello"]);
	}
});
it("survives unreadable push data", async () => {
	const w = worker();
	await w.push(() => {
		throw Error();
	});
	assert.deepEqual(w.calls, ["3CS Cowork"]);
});
it("routes in the same project and leaves other tabs alone", async () => {
	const same = worker("/docs?project=one");
	await same.click();
	assert.deepEqual(same.calls, ["close", url, "focus"]);
	for (const w of [worker(), worker("/?project=two"), worker("/")]) {
		await w.click();
		assert.deepEqual(w.calls, ["close", origin + url]);
	}
});
it("ignores foreign clicks", async () => {
	const w = worker(url);
	await w.click("//elsewhere.test" + url);
	assert.deepEqual(w.calls, ["close"]);
});
