/** What a mockup looks like and how changes to it combine. No React and no page here, so tests can use it. */

import type { Design, MockupScreen, Shape, ShapeType } from "./shared.ts";

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1440, 900] } as const;

export const TRANSPARENT = "#0000";
export const LINE_HEIGHT = 1.35;
export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

interface Look {
	fill: string;
	color: string;
	border: string;
	radius: number;
	size: number;
	bold: boolean;
	align: "left" | "center" | "right";
	/** Space left and right of the text. */
	pad: number;
}

const PLAIN: Look = {
	fill: "#e5e7eb",
	color: "#1f2937",
	border: TRANSPARENT,
	radius: 0,
	size: 16,
	bold: false,
	align: "center",
	pad: 8,
};
const LOOKS: Record<ShapeType, Look> = {
	box: PLAIN,
	ellipse: PLAIN,
	text: { ...PLAIN, fill: TRANSPARENT, align: "left", pad: 0 },
	button: { ...PLAIN, fill: "#1f2937", color: "#ffffff", radius: 10, bold: true },
	input: {
		...PLAIN,
		fill: "#ffffff",
		color: "#6b7280",
		border: "#d1d5db",
		radius: 10,
		align: "left",
		pad: 12,
	},
	image: { ...PLAIN, color: "#6b7280", size: 14 },
};

/** An element's style, with what its type decides filled in. */
export function look(shape: Shape): Look {
	const usual = LOOKS[shape.type];
	return {
		fill: shape.fill || usual.fill,
		color: shape.color || usual.color,
		border: shape.border || usual.border,
		radius: shape.radius ?? usual.radius,
		size: shape.size || usual.size,
		bold: shape.bold ?? usual.bold,
		align: shape.align || usual.align,
		pad: usual.pad,
	};
}

/** The size of an element placed with a simple click. */
export const USUAL_SIZE: Record<ShapeType, readonly [number, number]> = {
	box: [160, 100],
	ellipse: [96, 96],
	text: [200, 24],
	button: [160, 48],
	input: [280, 48],
	image: [200, 140],
};

/** Not crypto.randomUUID: browsers only have it on secure pages. */
export function newId(): string {
	return Math.random().toString(36).slice(2, 10).padEnd(8, "0");
}

// ---------- finding ----------

export interface Found {
	screen: MockupScreen;
	/** Missing when the ID is the screen's own. */
	shape?: Shape;
}

export function find(design: Design, id: string): Found | undefined {
	for (const screen of design.screens) {
		if (screen.id === id) return { screen };
		const shape = screen.elements.find((e) => e.id === id);
		if (shape) return { screen, shape };
	}
	return undefined;
}

/** Where something is on the whole canvas. */
export function boxOf({ screen, shape }: Found): Box {
	const { x = 0, y = 0 } = screen;
	return shape
		? { x: x + shape.x, y: y + shape.y, w: shape.w, h: shape.h }
		: { x, y, w: screen.w, h: screen.h };
}

export function around(boxes: Box[]): Box | null {
	if (boxes.length === 0) return null;
	const x = Math.min(...boxes.map((b) => b.x));
	const y = Math.min(...boxes.map((b) => b.y));
	return {
		x,
		y,
		w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
		h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
	};
}

export const touches = (a: Box, b: Box) =>
	a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function screenAt(design: Design, x: number, y: number): MockupScreen | undefined {
	return design.screens.findLast((screen) => touches(boxOf({ screen }), { x, y, w: 0.01, h: 0.01 }));
}

// ---------- changing ----------

/** Changes screens and elements by ID. Everything else keeps its identity, so it is not drawn again. */
export function patch(
	design: Design,
	ids: ReadonlySet<string>,
	change: (item: MockupScreen | Shape) => Partial<Shape> & Partial<MockupScreen>,
): Design {
	return {
		screens: design.screens.map((screen) => {
			let next = screen;
			if (screen.elements.some((e) => ids.has(e.id))) {
				const elements = screen.elements.map((e) => (ids.has(e.id) ? { ...e, ...change(e) } : e));
				next = { ...next, elements };
			}
			return ids.has(screen.id) ? { ...next, ...change(screen) } : next;
		}),
	};
}

export function without(design: Design, ids: ReadonlySet<string>): Design {
	return {
		screens: design.screens
			.filter((screen) => !ids.has(screen.id))
			.map((screen) =>
				screen.elements.some((e) => ids.has(e.id))
					? { ...screen, elements: screen.elements.filter((e) => !ids.has(e.id)) }
					: screen,
			),
	};
}

/** Elements dropped over another screen now belong to it, on top. */
export function rehome(design: Design, ids: ReadonlySet<string>): Design {
	const moving = new Map<string, Shape[]>();
	const gone = new Set<string>();
	for (const screen of design.screens) {
		for (const shape of screen.elements) {
			if (!ids.has(shape.id)) continue;
			const { x, y, w, h } = boxOf({ screen, shape });
			const target = screenAt(design, x + w / 2, y + h / 2);
			if (!target || target === screen) continue;
			gone.add(shape.id);
			const moved = { ...shape, x: x - (target.x ?? 0), y: y - (target.y ?? 0) };
			moving.set(target.id, [...(moving.get(target.id) ?? []), moved]);
		}
	}
	if (gone.size === 0) return design;
	return {
		screens: without(design, gone).screens.map((screen) =>
			moving.has(screen.id)
				? { ...screen, elements: [...screen.elements, ...moving.get(screen.id)!] }
				: screen,
		),
	};
}

/** Moves elements one step up or down among the others of their screen. */
export function restack(design: Design, ids: ReadonlySet<string>, up: boolean): Design {
	return {
		screens: design.screens.map((screen) => {
			if (!screen.elements.some((e) => ids.has(e.id))) return screen;
			const elements = [...screen.elements];
			const order = elements.map((_, i) => i);
			for (const i of up ? order.reverse() : order) {
				const other = up ? i + 1 : i - 1;
				if (!ids.has(elements[i].id) || !elements[other] || ids.has(elements[other].id)) continue;
				[elements[i], elements[other]] = [elements[other], elements[i]];
			}
			return { ...screen, elements };
		}),
	};
}

export interface Guide {
	/** A vertical line at this x, or a horizontal one at this y. */
	x?: number;
	y?: number;
}

/** How far to nudge a moving box so its edges or center line up with others, and where they do. */
export function snap(box: Box, others: Box[], reach: number): { dx: number; dy: number; guides: Guide[] } {
	const stops = (start: number, size: number) => [start, start + size / 2, start + size];
	const nearest = (mine: number[], theirs: number[]) => {
		let best: { by: number; at: number } | null = null;
		for (const at of theirs) {
			for (const from of mine) {
				const by = at - from;
				if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at };
			}
		}
		return best;
	};
	const across = nearest(
		stops(box.x, box.w),
		others.flatMap((o) => stops(o.x, o.w)),
	);
	const down = nearest(
		stops(box.y, box.h),
		others.flatMap((o) => stops(o.y, o.h)),
	);
	return {
		dx: across?.by ?? 0,
		dy: down?.by ?? 0,
		guides: [...(across ? [{ x: across.at }] : []), ...(down ? [{ y: down.at }] : [])],
	};
}

// ---------- combining ----------

/** Compares data. A missing field equals an undefined one. */
export function equal(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) {
		return false;
	}
	const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
	return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((k) => equal(left[k], right[k]));
}

/**
 * Applies what changed between `base` and `mine` on top of `theirs`. When both changed the same thing,
 * mine wins. It also undoes: going from after to before, on top of whatever is there now.
 */
export function merge(base: Design, mine: Design, theirs: Design): Design {
	if (base === mine) return theirs;
	if (base === theirs) return mine;
	return { screens: mergeList(base.screens, mine.screens, theirs.screens) };
}

type Item = MockupScreen | Shape;

function mergeItem<T extends Item>(base: T, mine: T, theirs: T): T {
	if (equal(base, mine)) return theirs;
	if (equal(base, theirs)) return mine;
	const result: Record<string, unknown> = {};
	const [from, own, other] = [base, mine, theirs] as unknown as Record<string, unknown>[];
	for (const key of new Set([...Object.keys(own), ...Object.keys(other)])) {
		const value =
			key === "elements"
				? mergeList(from[key] as Shape[], own[key] as Shape[], other[key] as Shape[])
				: equal(from[key], own[key])
					? other[key]
					: own[key];
		if (value !== undefined) result[key] = value;
	}
	return result as unknown as T;
}

function mergeList<T extends Item>(base: T[], mine: T[], theirs: T[]): T[] {
	const [before, own, other] = [base, mine, theirs].map((list) => new Map(list.map((i) => [i.id, i])));
	const kept = new Map<string, T>();
	for (const id of new Set([...own.keys(), ...other.keys()])) {
		const [b, m, o] = [before.get(id), own.get(id), other.get(id)];
		if (m && o) kept.set(id, mergeItem(b ?? o, m, o));
		else if (!b) kept.set(id, (m ?? o)!); // Someone added it.
		// Otherwise one of us deleted it.
	}
	const common = (list: T[]) => list.map((i) => i.id).filter((id) => own.has(id) && before.has(id));
	const reordered = !equal(common(base), common(mine));
	const [lead, follow] = reordered ? [mine, theirs] : [theirs, mine];
	const order = lead.map((i) => i.id).filter((id) => kept.has(id));
	const placed = new Set(order);
	follow.forEach(({ id }, i) => {
		if (!kept.has(id) || placed.has(id)) return;
		// Next to what it was next to.
		const neighbour = follow.slice(0, i).findLast((n) => placed.has(n.id));
		order.splice(neighbour ? order.indexOf(neighbour.id) + 1 : 0, 0, id);
		placed.add(id);
	});
	return order.map((id) => kept.get(id)!);
}

// ---------- drawing on a picture ----------

type Pen = CanvasRenderingContext2D;

function lines(pen: Pen, text: string, width: number, limit: number): string[] {
	const result: string[] = [];
	for (const paragraph of text.split("\n")) {
		let line = "";
		for (const word of paragraph.split(/(?<=\s)/)) {
			if (line && pen.measureText((line + word).trimEnd()).width > width) {
				result.push(line.trimEnd());
				if (result.length >= limit) return result;
				line = "";
			}
			line += word;
			if (line.length > 1 && pen.measureText(line.trimEnd()).width > width) {
				// Grow each fragment forward, keeping surrogate pairs together.
				let part = "";
				for (const char of line) {
					if (part && pen.measureText((part + char).trimEnd()).width > width) {
						result.push(part);
						if (result.length >= limit) return result;
						part = "";
					}
					part += char;
				}
				line = part;
			}
		}
		result.push(line.trimEnd());
		if (result.length >= limit) return result;
	}
	return result;
}

function paintShape(pen: Pen, shape: Shape, bottom: number): void {
	const { x, y, w, h, type, text } = shape;
	const style = look(shape);
	const outline = (inset: number) => {
		pen.beginPath();
		if (type === "ellipse") {
			pen.ellipse(
				x + w / 2,
				y + h / 2,
				Math.max(0, w / 2 - inset),
				Math.max(0, h / 2 - inset),
				0,
				0,
				2 * Math.PI,
			);
		} else {
			const radius = Math.max(0, Math.min(style.radius, w / 2, h / 2) - inset);
			pen.roundRect(x + inset, y + inset, Math.max(0, w - 2 * inset), Math.max(0, h - 2 * inset), radius);
		}
	};
	pen.save();
	outline(0);
	pen.fillStyle = style.fill;
	pen.fill();
	pen.lineWidth = 1;
	if (type === "image") {
		pen.save();
		pen.clip();
		pen.strokeStyle = "#0000001f";
		pen.beginPath();
		pen.moveTo(x, y);
		pen.lineTo(x + w, y + h);
		pen.moveTo(x + w, y);
		pen.lineTo(x, y + h);
		pen.stroke();
		pen.restore();
	}
	outline(0.5);
	pen.strokeStyle = style.border;
	pen.stroke();
	if (text) {
		pen.font = `${style.bold ? 650 : 400} ${style.size}px ${FONT}`;
		pen.fillStyle = style.color;
		pen.textAlign = style.align;
		pen.textBaseline = "middle";
		const step = style.size * LINE_HEIGHT;
		const limit = type === "text" ? Math.max(1, Math.ceil((bottom - y) / step) + 1) : Infinity;
		const all = lines(pen, text, w - 2 * style.pad + 0.5, limit);
		const left = { left: x + style.pad, center: x + w / 2, right: x + w - style.pad }[style.align];
		const top = type === "text" ? y : y + (h - all.length * step) / 2;
		all.forEach((line, i) => pen.fillText(line, left, top + (i + 0.5) * step));
	}
	pen.restore();
}

/** Screens as one picture, at twice their size for sharp displays when that fits. */
export function paint(screens: MockupScreen[]): HTMLCanvasElement {
	const margin = screens.length > 1 ? 40 : 0;
	const all = around(screens.map((screen) => boxOf({ screen })))!;
	const [width, height] = [all.w + 2 * margin, all.h + 2 * margin];
	// Browsers refuse larger pictures.
	const scale = Math.min(2, 8000 / width, 8000 / height);
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	const pen = canvas.getContext("2d")!;
	pen.scale(scale, scale);
	pen.translate(margin - all.x, margin - all.y);
	for (const screen of screens) {
		pen.save();
		pen.translate(screen.x ?? 0, screen.y ?? 0);
		pen.beginPath();
		pen.rect(0, 0, screen.w, screen.h);
		pen.clip();
		pen.fillStyle = screen.fill || "#ffffff";
		pen.fillRect(0, 0, screen.w, screen.h);
		for (const shape of screen.elements) paintShape(pen, shape, screen.h);
		pen.restore();
	}
	return canvas;
}
