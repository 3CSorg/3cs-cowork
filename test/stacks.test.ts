import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { carried, find, merge, patch, rehome, withVariant, without } from "../web/design.ts";
import { penLine, penPath, penPoints } from "../web/pen.ts";
import type { Design, Shape, Stack } from "../web/shared.ts";
import { copiedInto, dropped, setStack, settle, stackOf, stacked } from "../web/stacks.ts";

const box = (id: string, x: number, y: number, w = 100, h = 40, more: Partial<Shape> = {}): Shape => ({
	id,
	type: "box",
	x,
	y,
	w,
	h,
	...more,
});
const design = (elements: Shape[], stacks?: Stack[]): Design => ({
	screens: [{ id: "s", name: "S", w: 400, h: 800, ...(stacks ? { stacks } : {}), elements }],
});
const at = (d: Design, ...ids: string[]) =>
	ids.map((id) => {
		const { x, y, w, h } = find(d, id)!.shape!;
		return [x, y, w, h];
	});
const move = (d: Design, id: string, change: Partial<Shape>) =>
	settle(
		patch(d, new Set([id]), () => change),
		d,
	);
const list = () =>
	settle(
		design(
			[
				box("card", 20, 20, 300, 10, { group: "g" }),
				box("a", 0, 0, 100, 40, { group: "g" }),
				box("b", 0, 50, 80, 20, { group: "g" }),
				box("c", 0, 90, 60, 30, { group: "g" }),
			],
			[{ id: "g", down: true, gap: 8, align: "center", frame: "card", pad: 10 }],
		),
	);

it("lays a group out in its frame, and makes room", () => {
	const d = list();
	assert.deepEqual(at(d, "card", "a", "b", "c"), [
		[20, 20, 120, 126],
		[30, 30, 100, 40],
		[40, 78, 80, 20],
		[50, 106, 60, 30],
	]);
	assert.equal(settle(d, d).screens[0]!.elements[1], d.screens[0]!.elements[1]); // Nothing is drawn again.
	// The first one grows past the middle of the next, and stays first.
	assert.deepEqual(at(move(d, "a", { h: 200 }), "b", "card"), [
		[40, 238, 80, 20],
		[20, 20, 120, 286],
	]);
	// Dragged to the end.
	assert.deepEqual(
		at(move(d, "a", { y: 125 }), "b", "c", "a").map(([, y]) => y),
		[30, 58, 96],
	);
	assert.deepEqual(at(settle(without(d, new Set(["a"])), d), "card", "b"), [
		[20, 20, 100, 78],
		[30, 30, 80, 20],
	]);
	assert.deepEqual(at(settle(setStack(d, "g", { align: "stretch" }), d), "c"), [[30, 106, 100, 30]]);
	assert.equal(settle(without(d, new Set(["a", "b", "c"])), d).screens[0]!.stacks, undefined);
});

it("guesses the row or column from how things are placed", () => {
	const row = settle(stacked(design([box("a", 10, 10), box("b", 126, 20, 50, 20)]), new Set(["a", "b"])));
	const stack = stackOf(row, row.screens[0]!.elements)!;
	assert.deepEqual([stack.down, stack.gap, stack.align], [false, 16, "center"]);
	assert.deepEqual(at(row, "a", "b"), [
		[10, 10, 100, 40],
		[126, 20, 50, 20],
	]);
	const card = design([box("card", 0, 0, 200, 200), box("a", 12, 12, 176), box("b", 12, 60, 176)]);
	const framed = settle(stacked(card, new Set(["card", "a", "b"])));
	const { frame, pad, align, gap } = framed.screens[0]!.stacks![0]!;
	assert.deepEqual([frame, pad, align, gap], ["card", 12, "stretch", 8]);
	assert.deepEqual(at(framed, "card"), [[0, 0, 200, 112]]);
});

it("lets elements out of a row, and into one", () => {
	const d = list();
	const out = patch(d, new Set(["a"]), () => ({ x: 300, y: 500 }));
	assert.equal(find(dropped(out, new Set(["a"]), d), "a")!.shape!.group, undefined);
	const all = new Set(["card", "a", "b", "c"]);
	const moved = patch(d, all, (e) => ({ x: e.x! + 200, y: e.y! + 300 }));
	assert.deepEqual(at(settle(dropped(moved, all, d), d), "a"), [[230, 330, 100, 40]]);
	const extra = { ...d.screens[0]!, elements: [...d.screens[0]!.elements, box("new", 30, 60, 50, 20)] };
	const joined = settle(dropped({ ...d, screens: [extra] }, new Set(["new"]), d), d);
	assert.deepEqual(
		at(joined, "a", "new", "b").map(([, y]) => y),
		[30, 78, 106],
	);

	const two: Design = {
		...d,
		screens: [...d.screens, { id: "t", name: "T", x: 500, w: 400, h: 800, elements: [] }],
	};
	const over = (ids: Set<string>) =>
		rehome(
			patch(two, ids, (e) => ({ x: e.x! + 500 })),
			ids,
		);
	assert.equal(over(all).screens[1]!.stacks![0]!.id, "g");
	assert.equal(find(over(new Set(["a"])), "a")!.shape!.group, undefined);
});

it("copies a whole row, or one more of its elements", () => {
	const { elements, stacks } = list().screens[0]!;
	const screen = list().screens[0]!;
	const whole = copiedInto(screen, elements, stacks);
	assert.equal(whole.stacks.length, 1);
	assert.equal(whole.stacks[0]!.frame, whole.shapes[0]!.id);
	assert.equal(whole.stacks[0]!.id, whole.shapes[1]!.group);
	const one = copiedInto(screen, [elements[1]!], stacks);
	assert.deepEqual([one.stacks.length, one.shapes[0]!.group], [0, "g"]);
});

it("keeps what two people did to the same row", () => {
	const d = list();
	const mine = setStack(d, "g", { gap: 20 });
	const theirs = setStack(d, "g", { pad: 30 });
	const both = merge(d, mine, theirs).screens[0]!.stacks![0]!;
	assert.deepEqual([both.gap, both.pad], [20, 30]);
	assert.equal(merge(d, setStack(d, "g", null), theirs).screens[0]!.stacks, undefined);
});

it("gives texts their shared style until one is changed by hand", () => {
	const styles = [{ id: "title", size: 30, bold: true }];
	const d = settle({
		...design([box("a", 0, 0, 9, 9, { style: "title", size: 12 }), box("b", 0, 0)]),
		styles,
	});
	assert.equal(find(d, "a")!.shape!.size, 30);
	const bigger = settle({ ...d, styles: [{ ...styles[0]!, size: 40 }] }, d);
	assert.deepEqual([find(bigger, "a")!.shape!.size, find(bigger, "a")!.shape!.style], [40, "title"]);
	const own = find(move(d, "a", { size: 31 }), "a")!.shape!;
	assert.deepEqual([own.size, own.style, own.bold], [31, undefined, true]);
	assert.equal(find(settle({ ...d, styles: [] }, d), "a")!.shape!.style, undefined);
});

it("adds states to a component, and keeps the texts of its instances", () => {
	const d: Design = {
		screens: [{ id: "c", name: "Button", component: true, w: 100, h: 40, elements: [box("label", 0, 0)] }],
	};
	const names = { usual: "Default", hover: "Hover", press: "Pressed", disabled: "Disabled", other: String };
	const { design: next, id } = withVariant(d, d.screens[0]!, names);
	const [first, second] = next.screens;
	assert.deepEqual([first!.name, second!.name, second!.y], ["Button / Default", "Button / Hover", 112]);
	assert.deepEqual(first!.actions, [{ when: "hover", do: "change", to: id }]);
	assert.deepEqual(carried({ label: "Buy" }, first, second!), { [second!.elements[0]!.id]: "Buy" });
});

it("draws lines point by point, and finds the points again", () => {
	const points = [
		{ x: 10, y: 50 },
		{ x: 60, y: 10, dx: 30, dy: 0 },
		{ x: 110, y: 50 },
	];
	const drawn = penPath(points, true)!;
	assert.match(drawn.path, /^M[\d. -]+C[^Z]+Z$/);
	const again = penPoints(drawn)!;
	assert.equal(again.closed, true);
	assert.deepEqual(
		again.points.map((p) => [Math.round(p.x), Math.round(p.y)]),
		[
			[10, 50],
			[60, 10],
			[110, 50],
		],
	);
	assert.equal(penPath(again.points, true)!.path, drawn.path);
	assert.equal(penPoints({ x: 0, y: 0, w: 1, h: 1, path: "M0 0Q1 1 2 2" }), null);
	assert.equal(
		penLine(points.slice(0, 1), false, (x, y) => `${x} ${y}`),
		"M10 50",
	);
});

// The Go server reads the same file.
it("arranges as the server does", () => {
	for (const { before, design, after } of JSON.parse(readFileSync("test/stacks.json", "utf8"))) {
		assert.deepEqual(JSON.parse(JSON.stringify(settle(design, before ?? undefined))), after);
	}
});
