import { it } from "node:test";
import assert from "node:assert/strict";
import { copied, find, lineUp, merge, paint, rehome, snap, stretch, withGroups } from "../web/design.ts";
import type { Design, DocRevision, Mockup, MockupComment, MockupScreen, Shape } from "../web/shared.ts";
import { invite, newSpace, request } from "./helpers.ts";

const shape = (id: string, more: Partial<Shape> = {}): Shape => ({
	id,
	type: "box",
	x: 0,
	y: 0,
	w: 10,
	h: 10,
	...more,
});
const screen = (id: string, elements: Shape[], more: Partial<MockupScreen> = {}): MockupScreen => ({
	id,
	name: id,
	w: 390,
	h: 844,
	elements,
	...more,
});
const ids = (design: Design) => design.screens.map((s) => [s.id, ...s.elements.map((e) => e.id)].join(" "));

it("saves mockups for the whole project and refuses stale or unsafe ones", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const design = { screens: [screen("home", [shape("a", { fill: "#FFF" })])] };
	const made = await greg.call<Mockup>("POST", "/mockups", { title: "App", design });
	assert.equal(made.design.screens[0].elements[0].fill, "#fff");
	const save = (baseRev: number, next: unknown, more = {}) =>
		mathieu.raw("PUT", `/mockups/${made.id}`, { baseRev, title: "App", design: next, ...more });

	const moved = { screens: [screen("home", [shape("a", { x: 5 })])] };
	assert.equal((await save(1, moved)).status, 200);
	assert.equal((await save(1, design)).status, 409);

	const bad = [
		{ fill: "url(https://example.com/a.png)" },
		{ fill: "red" },
		{ type: "script" },
		{ w: 0 },
		{ x: 1e9 },
		{ id: "home" },
		{ id: "a b" },
		{ link: "javascript:alert(1)" },
		{ text: "x".repeat(2001) },
	];
	for (const change of bad) {
		const next = { screens: [screen("home", [{ ...shape("a"), ...change } as Shape])] };
		assert.equal((await save(2, next)).status, 400, JSON.stringify(change));
	}
	for (const next of [null, "x", [], { screens: 3 }]) assert.equal((await save(2, next)).status, 400);
	assert.equal((await greg.call<Mockup>("GET", `/mockups/${made.id}`)).design.screens[0].elements[0].x, 5);

	const outsider = await newSpace("Zoe");
	assert.equal((await outsider.raw("GET", `/mockups/${made.id}`)).status, 404);
	await greg.call("POST", `/mockups/${made.id}/archive`, { archived: true });
	assert.equal((await greg.call<Mockup[]>("GET", "/mockups")).length, 0);
	assert.equal((await greg.call<Mockup[]>("GET", "/mockups?archived=1")).length, 1);
});

it("keeps one version per sitting, and every one with a note", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const at = (x: number) => ({ screens: [screen("home", [shape("a", { x })])] });
	const { id } = await greg.call<Mockup>("POST", "/mockups", { title: "App", design: at(0) });
	const save = (who: typeof greg, baseRev: number, note = "") =>
		who.call("PUT", `/mockups/${id}`, { baseRev, title: "App", design: at(baseRev), note });
	await save(greg, 1);
	await save(greg, 2);
	await save(mathieu, 3);
	await save(mathieu, 4, "Version 3 restored");
	await save(mathieu, 5);
	const history = await greg.call<DocRevision[]>("GET", `/mockups/${id}/history`);
	assert.deepEqual(
		history.map((r) => r.rev),
		[6, 5, 4, 3],
	);
	const old = await greg.call<Mockup>("GET", `/mockups/${id}/history/3`);
	assert.equal(old.design.screens[0].elements[0].x, 2);
});

it("lets agents draw, read and edit mockups", async () => {
	const greg = await newSpace("Greg");
	const claude = await greg.agent("Claude");
	const made = await claude.tool("create_mockup", {
		title: "Recipes",
		screens: [
			{
				id: "login",
				name: "Sign in",
				w: 390,
				h: 844,
				elements: [
					{ id: "go", type: "button", x: 20, y: 700, w: 350, h: 48, text: "Sign in", link: "list" },
					{ type: "text", x: 300, y: 100, w: 200, h: 30, text: "Hello", link: "nowhere" },
				],
			},
			{ id: "list", name: "Recipes", w: 390, h: 844, elements: [] },
		],
	});
	assert.equal(made.failed, false, made.text);
	assert.match(made.text, /cut off: \w+\.\nTheir link is not the ID of a screen: \w+\.$/);
	const id = Number(/mockup:(\d+)/.exec(made.text)?.[1]);
	const read = () => greg.call<Mockup>("GET", `/mockups/${id}`);
	assert.equal((await read()).design.screens[1].x, 470); // Not on top of the first one.

	assert.match(
		(await claude.tool("list_mockups", { search: "recip" })).text,
		/mockup:\d+ "Recipes", version 1/,
	);
	const seen = await claude.tool("read_mockup", { mockup_id: id, screen: "list" });
	assert.match(seen.text, /Version: 1/);
	assert.doesNotMatch(seen.text, /"go"/);

	const edit = {
		mockup_id: id,
		version: 1,
		elements: [
			{ screen: "login", id: "go", type: "button", x: 20, y: 720, w: 350, h: 48, text: "Enter" },
			{ screen: "list", id: "title", type: "text", x: 20, y: 60, w: 300, h: 40, text: "Recipes" },
		],
		note: "Clearer button",
	};
	const tooMany = await claude.tool("edit_mockup", {
		...edit,
		screens: [
			screen(
				"home",
				Array.from({ length: 3001 }, (_, i) => shape("a" + i)),
			),
		],
		elements: [{ ...edit.elements[0], screen: "missing" }],
	});
	assert.match(tooMany.text, /at most 3000 elements/);
	assert.match((await claude.tool("edit_mockup", edit)).text, /version 2/);
	assert.equal((await claude.tool("edit_mockup", edit)).failed, true);
	const { design } = await read();
	assert.equal(design.screens[0].elements[0].text, "Enter");
	assert.equal(design.screens[0].elements.length, 2);
	assert.deepEqual(ids(design)[1], "list title");
	assert.match(
		(await claude.tool("edit_mockup", { mockup_id: id, version: 2, remove: ["title"] })).text,
		/version 3/,
	);
	assert.equal(
		(await claude.tool("edit_mockup", { mockup_id: id, version: 3, remove: ["title"] })).failed,
		true,
	);
});

it("combines what two people draw at the same time", () => {
	const base = { screens: [screen("home", [shape("a"), shape("b"), shape("c")]), screen("old", [])] };
	const mine = {
		screens: [screen("home", [shape("a", { x: 5 }), shape("new"), shape("c")]), screen("old", [])],
	};
	const theirs = {
		screens: [screen("home", [shape("a", { fill: "#000" }), shape("b"), shape("c"), shape("top")])],
	};
	const both = merge(base, mine, theirs);
	assert.deepEqual(ids(both), ["home a new c top"]);
	assert.deepEqual(find(both, "a")?.shape, shape("a", { x: 5, fill: "#000" }));

	// Undoing my change keeps theirs.
	const undone = merge(mine, base, both);
	assert.deepEqual(ids(undone), ["home a b c top"]);
	assert.deepEqual(find(undone, "a")?.shape, shape("a", { fill: "#000" }));

	// A new order survives too.
	const reordered = { screens: [screen("home", [shape("c"), shape("a"), shape("b")]), screen("old", [])] };
	assert.deepEqual(ids(merge(base, reordered, theirs)), ["home c top a b"]);
});

it("lines things up, and moves them between screens", () => {
	const near = snap({ x: 97, y: 40, w: 40, h: 10 }, [{ x: 100, y: 0, w: 50, h: 5 }], 6);
	assert.deepEqual([near.dx, near.dy, near.guides], [3, 0, [{ x: 100 }]]);
	const design = {
		screens: [screen("one", [shape("a", { x: 500 })]), screen("two", [shape("b")], { x: 470 })],
	};
	const after = rehome(design, new Set(["a"]));
	assert.deepEqual(ids(after), ["one", "two b a"]);
	assert.equal(find(after, "a")?.shape?.x, 30);
});

it("wraps narrow text without measuring every remaining suffix", () => {
	let calls = 0;
	const pen = new Proxy(
		{
			measureText(text: string) {
				calls++;
				return { width: text.length * 10 };
			},
		},
		{ get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
	);
	const old = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: {
			createElement: () => ({ getContext: () => pen }),
		},
	});
	try {
		const design = {
			screens: [screen("home", [shape("text", { type: "text", w: 1, text: "a".repeat(2000) })])],
		};
		paint(design, design.screens);
		assert.ok(calls < 1000, String(calls));
	} finally {
		if (old) Object.defineProperty(globalThis, "document", old);
		else Reflect.deleteProperty(globalThis, "document");
	}
});

it("keeps prototypes, components and shared colors, and refuses what is unsafe in them", async () => {
	const greg = await newSpace("Greg");
	const design: Design = {
		colors: [{ id: "brand", name: "Brand", value: "#c2542d", dark: "#ffb08a" }],
		start: "home",
		screens: [
			screen("home", [
				shape("go", { fill: "$brand", actions: [{ do: "overlay", to: "menu", at: "bottom", motion: "up" }] }),
				shape("tabs", { type: "instance", of: "bar", texts: { "bar-a": "Home" } }),
			]),
			screen("menu", [], { actions: [{ when: "key", key: "Escape", do: "close" }] }),
			screen("bar", [shape("bar-a", { type: "text", text: "First" })], { component: true }),
		],
	};
	const { id } = await greg.call<Mockup>("POST", "/mockups", { title: "App", design });
	assert.deepEqual((await greg.call<Mockup>("GET", `/mockups/${id}`)).design, design);
	const [listed] = await greg.call<Mockup[]>("GET", "/mockups");
	assert.deepEqual(
		listed.design.screens.map((s) => s.id),
		["home", "bar"], // The cover, and the component it shows.
	);
	assert.deepEqual(listed.design.colors, design.colors);
	const bad: Partial<Shape>[] = [
		{ actions: [{ do: "url", to: "javascript:alert(1)" }] },
		{ actions: [{ do: "explode" as "open", to: "home" }] },
		{ fill: "$a;b" },
		{ type: "path", path: 'M0 0"><script>' },
		{ type: "icon", icon: "nope" },
		{ type: "image", picture: "../../etc" },
		{ type: "instance" },
		{ opacity: 2 },
	];
	for (const change of bad) {
		const next = { screens: [screen("home", [shape("a", change)])] };
		const answer = await greg.raw("PUT", `/mockups/${id}`, { baseRev: 1, title: "App", design: next });
		assert.equal(answer.status, 400, JSON.stringify(change));
	}
	const loop = {
		screens: [screen("bar", [shape("a", { type: "instance", of: "bar" })], { component: true })],
	};
	assert.equal((await greg.raw("POST", "/mockups", { title: "Loop", design: loop })).status, 400);
});

it("stores pictures, and only SVGs that are just drawings", async () => {
	const greg = await newSpace("Greg");
	const send = (body: string | Uint8Array<ArrayBuffer>) =>
		request("/api/mockup-pictures", { method: "POST", headers: { cookie: greg.cookie }, body });
	const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>';
	const { id } = (await (await send(svg)).json()) as { id: string };
	const read = await request(`/api/mockup-pictures/${id}`, { headers: { cookie: greg.cookie } });
	assert.equal(read.headers.get("content-type"), "image/svg+xml");
	assert.match(read.headers.get("content-security-policy")!, /default-src 'none'.*sandbox/);
	assert.equal(await read.text(), svg);
	assert.notEqual((await request(`/api/mockup-pictures/${id}`)).status, 200);
	for (const bad of [
		"hello",
		"<html><body>hi</body></html>",
		svg.replace("<path", "<script>alert(1)</script><path"),
		svg.replace("<path", '<path onload="alert(1)"'),
		svg.replace("<path", '<a href="javascript:alert(1)"/><path'),
	]) {
		assert.equal((await send(bad)).status, 400, bad);
	}
});

it("lets agents change a few fields, and see the result", async () => {
	const greg = await newSpace("Greg");
	const claude = await greg.agent("Claude");
	const made = await claude.tool("create_mockup", {
		title: "App",
		colors: [{ id: "brand", value: "#c2542d" }],
		screens: [screen("home", [shape("go", { type: "button", w: 200, h: 48, text: "Go", fill: "$brand" })])],
	});
	assert.match(made.text, /open it at http.*\/mockups\?id=\d+&project=/);
	const id = Number(/mockup:(\d+)/.exec(made.text)?.[1]);
	const change = (version: number, set: object) =>
		claude.tool("edit_mockup", { mockup_id: id, version, changes: [{ id: "go", set }] });
	assert.match((await change(1, { text: "Start", radius: 24 })).text, /version 2/);
	const { design } = await greg.call<Mockup>("GET", `/mockups/${id}`);
	const go = shape("go", { type: "button", w: 200, h: 48, text: "Start", fill: "$brand", radius: 24 });
	assert.deepEqual(design.screens[0].elements[0], go);
	assert.equal((await change(2, { colour: "#000" })).failed, true);
	const seen = await claude.result<{ content: { type: string; mimeType?: string; data?: string }[] }>(
		"tools/call",
		{ name: "see_mockup", arguments: { mockup_id: id, screen: "home" } },
	);
	assert.equal(seen.content[1].mimeType, "image/png");
	assert.match(seen.content[1].data!, /^iVBOR/);
});

it("lets people and agents talk on a mockup", async () => {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await greg.agent("Claude");
	const design = { screens: [screen("home", [shape("a")])] };
	const { id } = await greg.call<Mockup>("POST", "/mockups", { title: "App", design });
	const say = (more: object) => mathieu.raw("POST", `/mockups/${id}/comments`, { body: "Bigger?", ...more });
	assert.equal((await say({ target: "nope" })).status, 404);
	assert.equal((await say({ target: "a", body: " " })).status, 400);
	const first = (await (await say({ target: "a", x: 4, y: 5 })).json()) as MockupComment;
	assert.match(
		(await claude.tool("read_mockup", { mockup_id: id })).text,
		/Comment \d+ on a, .*\n> Bigger\?/,
	);
	const answer = { mockup_id: id, comment: first.id, body: "Done", resolve: true };
	assert.match((await claude.tool("comment_mockup", answer)).text, /resolved/);
	const all = await greg.call<MockupComment[]>("GET", `/mockups/${id}/comments`);
	assert.deepEqual(
		all.map((c) => [c.body, c.parentId, c.resolved]),
		[
			["Bigger?", null, true],
			["Done", first.id, false],
		],
	);
	assert.equal((await greg.raw("DELETE", `/mockup-comments/${first.id}`)).status, 403);
	await greg.call("DELETE", `/mockup-comments/${all[1].id}`); // His agent's.
	await mathieu.call("DELETE", `/mockup-comments/${first.id}`);
	assert.equal((await greg.call<MockupComment[]>("GET", `/mockups/${id}/comments`)).length, 0);
});

it("resizes, groups and lines up elements", () => {
	const box = { x: 0, y: 0, w: 100, h: 50 };
	assert.deepEqual(stretch(box, "se", 100, 0, { ratio: true }), { x: 0, y: 0, w: 200, h: 100 });
	// Turned a quarter, its right side points down, and the left one stays in place.
	assert.deepEqual(stretch(box, "e", 0, 20, { rotate: 90 }), { x: -10, y: 10, w: 120, h: 50 });
	const boxes = [box, { x: 300, y: 5, w: 20, h: 20 }, { x: 150, y: 9, w: 40, h: 20 }];
	assert.deepEqual(
		lineUp(boxes, false, 10).map((b) => b.x),
		[0, 160, 110],
	);
	const design = {
		screens: [screen("home", [shape("a", { group: "g" }), shape("b", { group: "g" }), shape("c")])],
	};
	assert.deepEqual([...withGroups(design, ["a"])], ["a", "b"]);
	const [one, two] = copied([shape("a", { group: "g", link: "b" }), shape("b", { group: "g" })]);
	assert.ok(one.group !== "g" && one.group === two.group && one.link === two.id);
	const both = merge(
		{ screens: [], colors: [{ id: "a", value: "#000" }] },
		{ screens: [], colors: [{ id: "a", value: "#111" }] },
		{ screens: [], colors: [{ id: "a", value: "#000", dark: "#fff" }], start: "home" },
	);
	assert.deepEqual(both, { screens: [], colors: [{ id: "a", value: "#111", dark: "#fff" }], start: "home" });
});
