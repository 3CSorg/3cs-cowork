/** Lines drawn point by point. No page here, so tests can use it. */

import { type Box, around, boxOf } from "./design.ts";
import type { MockupScreen, Shape } from "./shared.ts";

/** A point, and how far the end of its handle is: the line leaves that way and arrives from the other side. */
export interface PenPoint {
	x: number;
	y: number;
	/** Of the handle after it. */
	dx?: number;
	dy?: number;
	/** Of the handle before it, when it is not simply the opposite. */
	bx?: number;
	by?: number;
}

type XY = [number, number];
const after = (p: PenPoint): XY => [p.x + (p.dx ?? 0), p.y + (p.dy ?? 0)];
const ahead = (p: PenPoint): XY => [p.x + (p.bx ?? -(p.dx ?? 0)), p.y + (p.by ?? -(p.dy ?? 0))];
const straight = (a: PenPoint, b: PenPoint) =>
	after(a).join() === [a.x, a.y].join() && ahead(b).join() === [b.x, b.y].join();

function pairs(points: PenPoint[], closed: boolean): [PenPoint, PenPoint][] {
	const line = points.slice(1).map((p, i): [PenPoint, PenPoint] => [points[i]!, p]);
	return closed && points.length > 1 ? [...line, [points.at(-1)!, points[0]!]] : line;
}

/** For the canvas itself, while it is being drawn. */
export function penLine(points: PenPoint[], closed: boolean, at: (x: number, y: number) => string): string {
	if (points.length === 0) return "";
	const line = pairs(points, closed).map(([a, b]) =>
		straight(a, b) ? `L${at(b.x, b.y)}` : `C${at(...after(a))} ${at(...ahead(b))} ${at(b.x, b.y)}`,
	);
	return `M${at(points[0]!.x, points[0]!.y)}${line.join("")}${closed ? "Z" : ""}`;
}

/** As an element: its path in its own box. */
export function penPath(points: PenPoint[], closed: boolean): (Box & { path: string }) | null {
	if (points.length < 2) return null;
	const reach: XY[] = points.map((p) => [p.x, p.y]);
	for (const [a, b] of pairs(points, closed)) {
		if (straight(a, b)) continue;
		const [p, q, r, s] = [[a.x, a.y], after(a), ahead(b), [b.x, b.y]] as [XY, XY, XY, XY];
		for (let i = 1; i < 24; i++) {
			const [t, u] = [i / 24, 1 - i / 24];
			const on = (k: 0 | 1) => u ** 3 * p[k] + 3 * u * u * t * q[k] + 3 * u * t * t * r[k] + t ** 3 * s[k];
			reach.push([on(0), on(1)]);
		}
	}
	const all = around(reach.map(([x, y]) => ({ x, y, w: 0, h: 0 })))!;
	const [x, y] = [Math.floor(all.x), Math.floor(all.y)];
	const [w, h] = [Math.max(1, Math.ceil(all.x + all.w) - x), Math.max(1, Math.ceil(all.y + all.h) - y)];
	const at = (px: number, py: number) =>
		[((px - x) / w) * 100, ((py - y) / h) * 100].map((n) => String(+n.toFixed(2))).join(" ");
	return { x, y, w, h, path: penLine(points, closed, at) };
}

/** The points of an element, to change them. Nothing for a line drawn by hand, which has too many. */
export function penPoints(box: Box & { path?: string }): { points: PenPoint[]; closed: boolean } | null {
	const parts = box.path?.match(/[MLCQZ][^MLCQZ]*/g) ?? [];
	const points: PenPoint[] = [];
	let closed = false;
	for (const [i, part] of parts.entries()) {
		const n = (part.match(/-?[\d.]+/g) ?? []).map((v, k) =>
			k % 2 === 0 ? box.x + (+v * box.w) / 100 : box.y + (+v * box.h) / 100,
		);
		const last = points.at(-1);
		if (part[0] === "Z" && i === parts.length - 1) closed = true;
		else if (part[0] === "M" && i === 0 && n.length === 2) points.push({ x: n[0]!, y: n[1]! });
		else if (part[0] === "L" && n.length === 2) points.push({ x: n[0]!, y: n[1]!, bx: 0, by: 0 });
		else if (part[0] === "C" && n.length === 6 && last) {
			Object.assign(last, { dx: n[0]! - last.x, dy: n[1]! - last.y });
			points.push({ x: n[4]!, y: n[5]!, bx: n[2]! - n[4]!, by: n[3]! - n[5]! });
		} else return null;
	}
	const [first, end] = [points[0], points.at(-1)];
	// A closed curve ends on its first point.
	if (closed && first && end && points.length > 2 && Math.hypot(first.x - end.x, first.y - end.y) < 0.6) {
		points.pop();
		Object.assign(first, { bx: end.bx, by: end.by });
	}
	return points.length < 2 || points.length > 120 ? null : { points, closed };
}

/** A line being drawn, or changed, on the canvas. */
export interface Pen {
	screen: string;
	/** The element whose line it is, once there is one. */
	shape?: string;
	points: PenPoint[];
	closed: boolean;
	/** Nothing was changed yet. */
	same?: boolean;
}
export type Grip = { part: "point" | "after" | "before" | "new" | "close"; index: number };

/** The line of an element, to change it where it shows. */
export function penOf(screen: MockupScreen, shape: Shape): Pen | null {
	const box = boxOf({ screen, shape });
	const found = penPoints({ ...box, path: shape.path });
	if (!found) return null;
	const angle = ((shape.rotate ?? 0) * Math.PI) / 180;
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
	const turn = (x: number, y: number): XY => [x * cos - y * sin, x * sin + y * cos];
	const points = found.points.map((p) => {
		const [x, y] = turn(p.x - cx, p.y - cy);
		const [dx, dy] = turn(p.dx ?? 0, p.dy ?? 0);
		const [bx, by] = turn(p.bx ?? -(p.dx ?? 0), p.by ?? -(p.dy ?? 0));
		return { x: x + cx, y: y + cy, dx, dy, bx, by };
	});
	return { screen: screen.id, shape: shape.id, points, closed: found.closed, same: true };
}

/** With a point, or the end of one of its handles, moved to x, y. `alone` leaves the other handle where it is. */
export function pulled(pen: Pen, { part, index }: Grip, x: number, y: number, alone = false): Pen {
	const change = (p: PenPoint): PenPoint => {
		if (part === "point") return { ...p, x, y };
		const [ex, ey] = [x - p.x, y - p.y];
		if (part === "new") return { x: p.x, y: p.y, dx: ex, dy: ey };
		if (part === "close") return { ...p, bx: -ex, by: -ey };
		const [dx, dy] = [p.dx ?? 0, p.dy ?? 0];
		const [bx, by] = [p.bx ?? -dx, p.by ?? -dy];
		const [mine, other]: [XY, XY] =
			part === "after"
				? [
						[dx, dy],
						[bx, by],
					]
				: [
						[bx, by],
						[dx, dy],
					];
		// Two handles on one line stay on one line, so that the curve stays smooth.
		const [long, far] = [Math.hypot(...mine), Math.hypot(...other)];
		const smooth = long > 0 && far > 0 && mine[0] * other[0] + mine[1] * other[1] < -0.999 * long * far;
		const by1 = far / (Math.hypot(ex, ey) || 1);
		const [ox, oy] = smooth && !alone ? [-ex * by1, -ey * by1] : other;
		return part === "after"
			? { ...p, dx: ex, dy: ey, bx: ox, by: oy }
			: { ...p, bx: ex, by: ey, dx: ox, dy: oy };
	};
	return { ...pen, same: false, points: pen.points.map((p, i) => (i === index ? change(p) : p)) };
}

/** A corner becomes a curve, and a curve a corner. */
export function rounded(pen: Pen, index: number): Pen {
	const { points, closed } = pen;
	const near = (i: number) => (closed ? points.at(i % points.length)! : (points[i] ?? points[index]!));
	const p = points[index]!;
	const curved = [p.dx, p.dy, p.bx, p.by].some((n) => n);
	const [a, b] = [near(index - 1 < 0 && !closed ? 0 : index - 1), near(index + 1)];
	const [dx, dy] = [(b.x - a.x) / 4, (b.y - a.y) / 4];
	const next = curved ? { x: p.x, y: p.y, bx: 0, by: 0 } : { x: p.x, y: p.y, dx, dy };
	return { ...pen, same: false, points: points.map((one, i) => (i === index ? next : one)) };
}

/** The closest place on a line of 45 degrees from another point. */
export function straightFrom(from: { x: number; y: number }, x: number, y: number) {
	const step = Math.PI / 4;
	const angle = Math.round(Math.atan2(y - from.y, x - from.x) / step) * step;
	const far = Math.hypot(x - from.x, y - from.y);
	return { x: Math.round(from.x + Math.cos(angle) * far), y: Math.round(from.y + Math.sin(angle) * far) };
}
