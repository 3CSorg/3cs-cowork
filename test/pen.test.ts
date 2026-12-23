import assert from "node:assert/strict";
import { test } from "node:test";
import { type Pen, penOf, penPath, pulled, rounded, straightFrom } from "../web/pen.ts";

const pen = (points: Pen["points"], closed = false): Pen => ({ screen: "s", points, closed });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.5, `${a} is not ${b}`);
const screen = { id: "s", name: "S", x: 100, y: 50, w: 400, h: 400, elements: [] };

test("a line drawn point by point comes back as the same points", () => {
	const drawn = pen(
		[
			{ x: 110, y: 60 },
			{ x: 210, y: 60, dx: 0, dy: 40 },
			{ x: 160, y: 160 },
		],
		true,
	);
	const made = penPath(drawn.points, true)!;
	const shape = { ...made, x: made.x - 100, y: made.y - 50, id: "p", type: "path" as const };
	const again = penOf(screen, shape)!;
	assert.equal(again.closed, true);
	assert.equal(again.points.length, 3);
	again.points.forEach((p, i) => {
		near(p.x, drawn.points[i]!.x);
		near(p.y, drawn.points[i]!.y);
	});
	near(again.points[1]!.dy!, 40);
	near(again.points[1]!.by!, -40);
});

test("a turned line shows its points where they are", () => {
	const shape = {
		id: "p",
		type: "path" as const,
		x: 0,
		y: 40,
		w: 100,
		h: 20,
		rotate: 90,
		path: "M0 50L100 50",
	};
	const [a, b] = penOf(screen, shape)!.points;
	near(a!.x, 150);
	near(a!.y, 50);
	near(b!.x, 150);
	near(b!.y, 150);
});

test("handles stay on one line, unless one is moved alone", () => {
	const curve = pen([{ x: 0, y: 0, dx: 10, dy: 0, bx: -20, by: 0 }]);
	const both = pulled(curve, { part: "after", index: 0 }, 0, 10).points[0]!;
	near(both.bx!, 0);
	near(both.by!, -20);
	const alone = pulled(curve, { part: "after", index: 0 }, 0, 10, true).points[0]!;
	assert.deepEqual([alone.dx, alone.dy, alone.bx, alone.by], [0, 10, -20, 0]);
});

test("a corner becomes a curve and back", () => {
	const line = pen([
		{ x: 0, y: 0 },
		{ x: 50, y: 50 },
		{ x: 100, y: 0 },
	]);
	const curve = rounded(line, 1);
	assert.deepEqual([curve.points[1]!.dx, curve.points[1]!.dy], [25, 0]);
	assert.deepEqual(rounded(curve, 1).points[1], { x: 50, y: 50, bx: 0, by: 0 });
	assert.deepEqual(straightFrom({ x: 0, y: 0 }, 50, 4), { x: 50, y: 0 });
});
