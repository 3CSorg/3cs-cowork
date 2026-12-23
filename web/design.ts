/** What a mockup looks like and how changes to it combine. No React and no page here, so tests can use it. */

import type { Action, Design, MockupScreen, Shape, ShapeType, Stack, Swatch, TextStyle } from "./shared.ts";

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1440, 900] } as const;

export const TRANSPARENT = "#0000";
export const LINE_HEIGHT = 1.35;
export const FONTS = {
	sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
	serif: 'ui-serif, Georgia, "Times New Roman", serif',
	mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
	round: 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, Nunito, sans-serif',
} as const;
/** How far down, how blurred and how dark. */
export const SHADOWS = { small: [1, 3, 0.18], medium: [4, 14, 0.16], large: [12, 40, 0.2] } as const;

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
	borderWidth: number;
	valign: "top" | "middle" | "bottom";
	lineHeight: number;
	font: string;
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
	borderWidth: 1,
	valign: "middle",
	lineHeight: LINE_HEIGHT,
	font: FONTS.sans,
};
const LINES: Look = { ...PLAIN, fill: TRANSPARENT, borderWidth: 2 };
const LOOKS: Record<ShapeType, Look> = {
	box: PLAIN,
	ellipse: PLAIN,
	text: { ...PLAIN, fill: TRANSPARENT, align: "left", pad: 0, valign: "top" },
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
	icon: LINES,
	path: LINES,
	instance: { ...PLAIN, fill: TRANSPARENT },
};

/** An element's style, with what its type decides filled in. */
export function look(shape: Shape): Look {
	const usual = LOOKS[shape.type];
	return {
		// Nothing behind a picture, which can be see-through.
		fill: shape.fill || (shape.picture ? TRANSPARENT : usual.fill),
		color: shape.color || usual.color,
		border: shape.border || usual.border,
		radius: shape.radius ?? usual.radius,
		size: shape.size || usual.size,
		bold: shape.bold ?? usual.bold,
		align: shape.align || usual.align,
		pad: usual.pad,
		borderWidth: shape.borderWidth || usual.borderWidth,
		valign: shape.valign || usual.valign,
		lineHeight: shape.lineHeight || usual.lineHeight,
		font: shape.font ? FONTS[shape.font] : usual.font,
	};
}

/** Whether an element shows its `text`. */
export const writes = (type: ShapeType) => type !== "icon" && type !== "path" && type !== "instance";

// ---------- shared colors ----------

/** Shown when a shared color no longer exists. */
const LOST = "#9ca3af";

/** For a style sheet. Shared colors are variables there, set by `palette` around the drawing. */
export const css = (color: string) => (color.startsWith("$") ? `var(--c-${color.slice(1)}, ${LOST})` : color);

export function palette(colors: Swatch[] = [], dark = false): Record<`--c-${string}`, string> {
	return Object.fromEntries(colors.map((c) => [`--c-${c.id}`, (dark && c.dark) || c.value]));
}

/** The color itself. */
export function plainColor(color: string, colors: Swatch[] = []): string {
	return color.startsWith("$") ? (colors.find((c) => c.id === color.slice(1))?.value ?? LOST) : color;
}

// ---------- components ----------

/** Components can hold instances of others, but not without end. */
export const MAX_DEPTH = 5;

export const componentOf = (design: Design, shape: Shape) =>
	design.screens.find((s) => s.component && s.id === shape.of);

/** The component's elements as an instance of this size shows them. The server has the same rules in design.go. */
export function inside(instance: Shape, component: MockupScreen): Shape[] {
	return component.elements.map((part) => {
		const [x, w] = pinned(part.pinX, part.x, part.w, component.w, instance.w);
		const [y, h] = pinned(part.pinY, part.y, part.h, component.h, instance.h);
		const text = instance.texts?.[part.id] ?? part.text;
		return { ...part, x, y, w, h, ...(text === undefined ? {} : { text }) };
	});
}

// ---------- variants ----------

/** What comes before the slash: "Button / Hover" and "Button / Disabled" are states of the same thing. */
export const familyOf = (name: string) => name.split("/")[0]!.trim();
export const variantOf = (name: string) => name.split("/").slice(1).join("/").trim();

/** The component itself and its other states, when it has some. */
export function variantsOf(design: Design, component: MockupScreen): MockupScreen[] {
	const family = familyOf(component.name);
	if (!family || !component.name.includes("/")) return [component];
	return design.screens.filter((s) => s.component && s.name.includes("/") && familyOf(s.name) === family);
}

/** The texts of an instance, once it shows another component: they go to the elements that match. */
export function carried(texts: Shape["texts"], from: MockupScreen | undefined, to: MockupScreen) {
	if (!texts || !from || from === to) return texts;
	const next = Object.entries(texts).flatMap(([id, text]) => {
		const at = from.elements.findIndex((e) => e.id === id);
		const old = from.elements[at];
		if (!old) return [];
		const named = old.name ? to.elements.find((e) => e.name === old.name) : undefined;
		const match = named ?? (to.elements[at]?.type === old.type ? to.elements[at] : undefined);
		return match ? [[match.id, text] as const] : [];
	});
	return next.length > 0 ? Object.fromEntries(next) : undefined;
}

/** Another state of a component, below the others. One that reacts to the pointer already works in the preview. */
export function withVariant(
	design: Design,
	component: MockupScreen,
	names: { usual: string; hover: string; press: string; disabled: string; other: (n: number) => string },
): { design: Design; id: string } {
	const family = familyOf(component.name) || component.name;
	const all = variantsOf(design, component);
	const taken = new Set(all.map((s) => variantOf(s.name)));
	const kind = (["hover", "press", "disabled"] as const).find((k) => !taken.has(names[k]));
	const [copy] = copied([component]);
	const below = Math.max(...all.map((s) => (s.y ?? 0) + s.h)) + 72;
	copy!.name = `${family} / ${kind ? names[kind] : names.other(all.length + 1)}`;
	copy!.y = below;
	copy!.x = component.x;
	delete copy!.actions;
	if (kind === "disabled")
		copy!.elements = copy!.elements.map((e) => ({ ...e, opacity: +((e.opacity ?? 1) * 0.5).toFixed(2) }));
	const reacts = kind === "hover" || kind === "press";
	return {
		id: copy!.id,
		design: {
			...design,
			screens: [
				...design.screens.map((s) => {
					if (s !== component) return s;
					const name = s.name.includes("/") ? s.name : `${family} / ${names.usual}`;
					if (!reacts || (s.actions ?? []).some((a) => a.when === kind)) return { ...s, name };
					const action: Action = { when: kind, do: "change", to: copy!.id };
					return { ...s, name, actions: [...(s.actions ?? []), action] };
				}),
				copy!,
			],
		},
	};
}

export function pinned(
	pin: Shape["pinX"] | Shape["pinY"],
	at: number,
	size: number,
	from: number,
	to: number,
): [number, number] {
	if (from === to) return [at, size];
	const after = from - at - size;
	if (!pin && Math.abs(at - after) <= 1) pin = size >= from / 2 ? "both" : "center";
	else if (!pin && after < at && at > from / 2) pin = "right";
	const by = to - from;
	if (pin === "right" || pin === "bottom") return [at + by, size];
	if (pin === "both") return [at, Math.max(1, size + by)];
	if (pin === "center") return [at + by / 2, size];
	if (pin === "scale") return [(at * to) / from, (size * to) / from];
	return [at, size];
}

/** Whether `inner` is, or holds, `outer`: putting it there would never end. */
export function loops(design: Design, outer: string, inner: string, depth = 0): boolean {
	if (outer === inner || depth > MAX_DEPTH) return true;
	const component = design.screens.find((s) => s.id === inner);
	return !!component?.elements.some(
		(e) => e.type === "instance" && !!e.of && loops(design, outer, e.of, depth + 1),
	);
}

// ---------- prototyping ----------

export function actionsOf(item: { link?: string; actions?: Action[] }): Action[] {
	return item.link ? [{ to: item.link }, ...(item.actions ?? [])] : (item.actions ?? []);
}

/** The IDs of the screens an action can lead to. */
export const leadsTo = ({ do: deed = "open", to }: Action) =>
	to && (deed === "open" || deed === "overlay") ? to : undefined;

export const firstScreen = (design: Design) =>
	design.screens.find((s) => s.id === design.start) ??
	design.screens.find((s) => !s.component) ??
	design.screens[0];

/** The size of an element placed with a simple click. */
export const USUAL_SIZE: Record<ShapeType, readonly [number, number]> = {
	box: [160, 100],
	ellipse: [96, 96],
	text: [200, 24],
	button: [160, 48],
	input: [280, 48],
	image: [200, 140],
	icon: [24, 24],
	path: [120, 60],
	instance: [200, 60],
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
		...design,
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
		...design,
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
	const taken = new Map<Stack, string>();
	for (const screen of design.screens) {
		for (const shape of screen.elements) {
			if (!ids.has(shape.id)) continue;
			const { x, y, w, h } = boxOf({ screen, shape });
			const target = screenAt(design, x + w / 2, y + h / 2);
			if (!target || target === screen) continue;
			gone.add(shape.id);
			const moved: Shape = { ...shape, x: x - (target.x ?? 0), y: y - (target.y ?? 0) };
			// One out of a row or column leaves it. All of them take it along.
			const stack = screen.stacks?.find((s) => s.id === shape.group);
			if (stack) {
				if (screen.elements.some((e) => e.group === stack.id && !ids.has(e.id))) delete moved.group;
				else taken.set(stack, target.id);
			}
			moving.set(target.id, [...(moving.get(target.id) ?? []), moved]);
		}
	}
	if (gone.size === 0) return design;
	return {
		...design,
		screens: without(design, gone).screens.map((screen) => {
			if (!moving.has(screen.id)) return screen;
			const stacks = [...taken].flatMap(([stack, to]) => (to === screen.id ? [stack] : []));
			return {
				...screen,
				...(stacks.length > 0 ? { stacks: [...(screen.stacks ?? []), ...stacks] } : {}),
				elements: [...screen.elements, ...moving.get(screen.id)!],
			};
		}),
	};
}

/** Moves elements one step up or down among the others of their screen. */
export function restack(design: Design, ids: ReadonlySet<string>, up: boolean): Design {
	return {
		...design,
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

/** With the other elements of their groups. */
export function withGroups(design: Design, ids: Iterable<string>): Set<string> {
	const all = new Set(ids);
	for (const screen of design.screens) {
		const groups = new Set(screen.elements.flatMap((e) => (all.has(e.id) && e.group) || []));
		if (groups.size > 0) for (const e of screen.elements) if (e.group && groups.has(e.group)) all.add(e.id);
	}
	return all;
}

/** Copies with new IDs. Groups, and links between the copies, stay among them. */
export function copied<T extends Shape | MockupScreen>(items: T[]): T[] {
	const names = new Map<string, string>();
	const renamed = (id: string) => names.get(id) ?? names.set(id, newId()).get(id)!;
	const all = items.flatMap((item) => ("elements" in item ? [item, ...item.elements] : [item]));
	for (const item of all) renamed(item.id);
	const known = (id: string | undefined) => (id ? (names.get(id) ?? id) : id);
	const copy = <I extends Shape | MockupScreen>(item: I): I => {
		const next = { ...item, id: renamed(item.id) };
		if (item.actions)
			next.actions = item.actions.map((a) => (a.do === "url" ? a : { ...a, to: known(a.to) }));
		if ("elements" in item) {
			const elements = item.elements.map(copy);
			if (!item.stacks) return { ...next, elements };
			const stacks = item.stacks.map((s) => ({ ...s, id: renamed("group " + s.id), frame: known(s.frame) }));
			return { ...next, stacks, elements };
		}
		if (item.group) (next as Shape).group = renamed("group " + item.group);
		if (item.link) (next as Shape).link = known(item.link);
		if (item.of) (next as Shape).of = known(item.of);
		if (item.texts)
			(next as Shape).texts = Object.fromEntries(
				Object.entries(item.texts).map(([id, v]) => [known(id)!, v]),
			);
		return next;
	};
	return items.map(copy);
}

/** Moves an element right above or below another one, in the order they are drawn. */
export function placeNext(design: Design, id: string, other: string, above: boolean): Design {
	const [from, to] = [find(design, id), find(design, other)];
	if (!from?.shape || !to?.shape || id === other || from.screen !== to.screen) return design;
	const elements = from.screen.elements.filter((e) => e.id !== id);
	elements.splice(elements.indexOf(to.shape) + (above ? 1 : 0), 0, from.shape);
	return { ...design, screens: design.screens.map((s) => (s === from.screen ? { ...s, elements } : s)) };
}

/** Puts boxes one after the other, in the order they already have. Without a gap, the ends stay in place. */
export function lineUp(boxes: Box[], down: boolean, gap?: number): Box[] {
	const [at, size] = down ? (["y", "h"] as const) : (["x", "w"] as const);
	const order = boxes.map((_, i) => i).sort((a, b) => boxes[a][at] - boxes[b][at]);
	const all = around(boxes);
	if (!all) return [];
	const room = all[size] - boxes.reduce((sum, box) => sum + box[size], 0);
	const space = gap ?? room / Math.max(1, boxes.length - 1);
	const result = [...boxes];
	let next = all[at];
	for (const i of order) {
		result[i] = { ...boxes[i], [at]: Math.round(next) };
		next += boxes[i][size] + space;
	}
	return result;
}

/** The new box after dragging a handle. Of a turned element, the opposite side stays where it is. */
export function stretch(
	box: Box,
	handle: string,
	dx: number,
	dy: number,
	{ ratio = false, rotate = 0 }: { ratio?: boolean; rotate?: number } = {},
): Box {
	const angle = (rotate * Math.PI) / 180;
	const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
	const [ax, ay] = [dx * cos + dy * sin, dy * cos - dx * sin];
	const sideways = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
	const down = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
	let w = Math.max(1, Math.round(box.w + sideways * ax));
	let h = Math.max(1, Math.round(box.h + down * ay));
	if (ratio) {
		const by = Math.max(sideways ? w / box.w : 0, down ? h / box.h : 0) || 1;
		[w, h] = [Math.max(1, Math.round(box.w * by)), Math.max(1, Math.round(box.h * by))];
	}
	const [mx, my] = [(sideways * (w - box.w)) / 2, (down * (h - box.h)) / 2];
	return {
		x: Math.round(box.x + box.w / 2 + mx * cos - my * sin - w / 2),
		y: Math.round(box.y + box.h / 2 + mx * sin + my * cos - h / 2),
		w,
		h,
	};
}

/** What was at `box` inside `from`, at the same place inside `to`. */
export function fitInto(box: Box, from: Box, to: Box): Box {
	const [sx, sy] = [to.w / from.w, to.h / from.h];
	return {
		x: Math.round(to.x + (box.x - from.x) * sx),
		y: Math.round(to.y + (box.y - from.y) * sy),
		w: Math.max(1, Math.round(box.w * sx)),
		h: Math.max(1, Math.round(box.h * sy)),
	};
}

/** A drawn line as an element: a smooth path in its own box. */
export function drawnPath(points: { x: number; y: number }[]): (Box & { path: string }) | null {
	// Points close to each other only record a shaky hand.
	const kept = points.filter((p, i) => i === 0 || i === points.length - 1 || i % 2 === 0);
	const line: typeof points = [];
	for (const p of kept) {
		const last = line.at(-1);
		if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 2) line.push(p);
	}
	if (line.length < 2) return null;
	const all = around(line.map((p) => ({ ...p, w: 0, h: 0 })))!;
	const box = {
		x: Math.floor(all.x),
		y: Math.floor(all.y),
		w: Math.ceil(all.w) || 1,
		h: Math.ceil(all.h) || 1,
	};
	const at = (x: number, y: number) =>
		[((x - box.x) / box.w) * 100, ((y - box.y) / box.h) * 100]
			.map((n) => +Math.max(0, Math.min(100, n)).toFixed(1))
			.join(" ");
	let path = `M${at(line[0].x, line[0].y)}`;
	for (let i = 1; i < line.length - 1 && path.length < 19_000; i++) {
		const [p, next] = [line[i], line[i + 1]];
		path += `Q${at(p.x, p.y)} ${at((p.x + next.x) / 2, (p.y + next.y) / 2)}`;
	}
	const end = line.at(-1)!;
	return { ...box, path: `${path}L${at(end.x, end.y)}` };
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
	const colors = mergeList(base.colors ?? [], mine.colors ?? [], theirs.colors ?? []);
	const styles = mergeList(base.styles ?? [], mine.styles ?? [], theirs.styles ?? []);
	const start = base.start === mine.start ? theirs.start : mine.start;
	return {
		...(colors.length > 0 ? { colors } : {}),
		...(styles.length > 0 ? { styles } : {}),
		...(start ? { start } : {}),
		screens: mergeList(base.screens, mine.screens, theirs.screens),
	};
}

type Item = MockupScreen | Shape | Swatch | Stack | TextStyle;

function mergeItem<T extends Item>(base: T, mine: T, theirs: T): T {
	if (equal(base, mine)) return theirs;
	if (equal(base, theirs)) return mine;
	const result: Record<string, unknown> = {};
	const [from, own, other] = [base, mine, theirs] as unknown as Record<string, unknown>[];
	for (const key of new Set([...Object.keys(own), ...Object.keys(other)])) {
		const value =
			key === "elements" || key === "stacks"
				? mergeList((from[key] ?? []) as Shape[], (own[key] ?? []) as Shape[], (other[key] ?? []) as Shape[])
				: equal(from[key], own[key])
					? other[key]
					: own[key];
		if (key === "stacks" && (value as Stack[]).length === 0) continue;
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

/** What `paint` needs besides the screens. */
interface Paints {
	design: Design;
	pictures: ReadonlyMap<string, CanvasImageSource & { width: number; height: number }>;
	icons: Readonly<Record<string, string>>;
	/** How many more elements to draw. */
	left: number;
}

function paintShape(pen: Pen, shape: Shape, bottom: number, paints: Paints, depth = 0): void {
	if (shape.hidden || paints.left-- <= 0) return;
	const { w, h, type, text } = shape;
	const style = look(shape);
	const color = (value: string) => plainColor(value, paints.design.colors);
	const outline = (inset: number) => {
		pen.beginPath();
		if (type === "ellipse") {
			pen.ellipse(w / 2, h / 2, Math.max(0, w / 2 - inset), Math.max(0, h / 2 - inset), 0, 0, 2 * Math.PI);
		} else {
			const radius = Math.max(0, Math.min(style.radius, w / 2, h / 2) - inset);
			pen.roundRect(inset, inset, Math.max(0, w - 2 * inset), Math.max(0, h - 2 * inset), radius);
		}
	};
	pen.save();
	pen.translate(shape.x + w / 2, shape.y + h / 2);
	if (shape.rotate) pen.rotate((shape.rotate * Math.PI) / 180);
	pen.translate(-w / 2, -h / 2);
	if (shape.opacity !== undefined) pen.globalAlpha *= shape.opacity;
	outline(0);
	pen.fillStyle = color(style.fill);
	if (shape.fill2) {
		const angle = ((shape.angle ?? 180) * Math.PI) / 180;
		const [dx, dy] = [Math.sin(angle), -Math.cos(angle)];
		const reach = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
		const mix = pen.createLinearGradient(
			w / 2 - dx * reach,
			h / 2 - dy * reach,
			w / 2 + dx * reach,
			h / 2 + dy * reach,
		);
		mix.addColorStop(0, color(style.fill));
		mix.addColorStop(1, color(shape.fill2));
		pen.fillStyle = mix;
	}
	if (shape.shadow) {
		// Shadows ignore the scale of the drawing.
		const zoom = pen.getTransform().a || 1;
		const [down, blur, dark] = SHADOWS[shape.shadow];
		pen.save();
		pen.shadowColor = `rgb(15 23 42 / ${dark})`;
		pen.shadowOffsetY = down * Math.abs(zoom);
		pen.shadowBlur = blur * Math.abs(zoom);
		pen.fill();
		pen.restore();
	} else pen.fill();
	pen.lineWidth = 1;
	if (type === "instance") {
		const component = componentOf(paints.design, shape);
		if (component && depth < MAX_DEPTH) {
			if (!shape.fill && component.fill) {
				pen.fillStyle = color(component.fill);
				pen.fill();
			}
			pen.save();
			pen.clip();
			for (const part of inside(shape, component)) paintShape(pen, part, h, paints, depth + 1);
			pen.restore();
		}
		pen.restore();
		return;
	}
	if (type === "icon" || type === "path") {
		pen.strokeStyle = color(style.color);
		pen.lineCap = pen.lineJoin = "round";
		pen.lineWidth = style.borderWidth;
		const [sx, sy] = type === "icon" ? [Math.min(w, h) / 24, Math.min(w, h) / 24] : [w / 100, h / 100];
		if (type === "icon") pen.translate((w - 24 * sx) / 2, (h - 24 * sy) / 2);
		const path = new Path2D();
		path.addPath(new Path2D(type === "icon" ? paints.icons[shape.icon ?? "star"] : shape.path), {
			a: sx,
			d: sy,
		});
		if (type === "icon") pen.lineWidth *= sx;
		else if (shape.fill) pen.fill(path);
		pen.stroke(path);
		pen.restore();
		return;
	}
	const picture = type === "image" && shape.picture ? paints.pictures.get(shape.picture) : undefined;
	if (picture) {
		pen.save();
		pen.clip();
		let [sx, sy] = [w / picture.width, h / picture.height];
		if (shape.fit !== "fill") sx = sy = shape.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
		const [pw, ph] = [picture.width * sx, picture.height * sy];
		pen.drawImage(picture, (w - pw) / 2, (h - ph) / 2, pw, ph);
		pen.restore();
	} else if (type === "image") {
		pen.save();
		pen.clip();
		pen.strokeStyle = "#0000001f";
		pen.beginPath();
		pen.moveTo(0, 0);
		pen.lineTo(w, h);
		pen.moveTo(w, 0);
		pen.lineTo(0, h);
		pen.stroke();
		pen.restore();
	}
	outline(style.borderWidth / 2);
	pen.lineWidth = style.borderWidth;
	pen.strokeStyle = color(style.border);
	pen.stroke();
	if (text && !shape.picture) {
		pen.font = `${shape.italic ? "italic " : ""}${style.bold ? 650 : 400} ${style.size}px ${style.font}`;
		pen.letterSpacing = `${shape.spacing ?? 0}px`;
		pen.fillStyle = color(style.color);
		pen.textAlign = style.align;
		pen.textBaseline = "middle";
		const step = style.size * style.lineHeight;
		const limit = type === "text" ? Math.max(1, Math.ceil((bottom - shape.y) / step) + 1) : Infinity;
		const all = lines(pen, text, w - 2 * style.pad + 0.5, limit);
		const left = { left: style.pad, center: w / 2, right: w - style.pad }[style.align];
		const top = { top: 0, middle: (h - all.length * step) / 2, bottom: h - all.length * step }[style.valign];
		all.forEach((line, i) => {
			const y = top + (i + 0.5) * step;
			pen.fillText(line, left, y);
			if (!shape.underline) return;
			const wide = pen.measureText(line).width;
			const from = { left, center: left - wide / 2, right: left - wide }[style.align];
			pen.fillRect(from, y + style.size * 0.42, wide, Math.max(1, style.size / 16));
		});
	}
	pen.restore();
}

/** The pictures these screens show, those in their components included. */
export function picturesIn(design: Design, screens: MockupScreen[]): Set<string> {
	const found = new Set<string>();
	const seen = new Set<string>();
	const search = (screen: MockupScreen | undefined) => {
		if (!screen || seen.has(screen.id)) return;
		seen.add(screen.id);
		for (const e of screen.elements) {
			if (e.type === "image" && e.picture) found.add(e.picture);
			if (e.type === "instance") search(componentOf(design, e));
		}
	};
	screens.forEach(search);
	return found;
}

/** Screens as one picture, at twice their size for sharp displays when that fits. */
export function paint(
	design: Design,
	screens: MockupScreen[],
	pictures: Paints["pictures"] = new Map(),
	icons: Paints["icons"] = {},
): HTMLCanvasElement {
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
	const paints = { design, pictures, icons, left: 20_000 };
	for (const screen of screens) {
		pen.save();
		pen.translate(screen.x ?? 0, screen.y ?? 0);
		pen.beginPath();
		pen.rect(0, 0, screen.w, screen.h);
		pen.clip();
		pen.fillStyle = plainColor(screen.fill || "#ffffff", design.colors);
		pen.fillRect(0, 0, screen.w, screen.h);
		for (const shape of screen.elements) paintShape(pen, shape, screen.h, paints);
		pen.restore();
	}
	return canvas;
}

// ---------- for whoever builds it ----------

/** An element as a style sheet would write it. */
export function asCss(shape: Shape, colors?: Swatch[]): string {
	const style = look(shape);
	const color = (value: string) => plainColor(value, colors);
	const rules = [`width: ${shape.w}px`, `height: ${shape.h}px`];
	if (writes(shape.type) && shape.type !== "text" && shape.type !== "image") {
		const fill = shape.fill2
			? `linear-gradient(${shape.angle ?? 180}deg, ${color(style.fill)}, ${color(shape.fill2)})`
			: color(style.fill);
		rules.push(`background: ${fill}`);
	}
	if (shape.type === "ellipse") rules.push("border-radius: 50%");
	else if (style.radius > 0) rules.push(`border-radius: ${style.radius}px`);
	if (style.border !== TRANSPARENT) rules.push(`border: ${style.borderWidth}px solid ${color(style.border)}`);
	if (shape.shadow) {
		const [down, blur, dark] = SHADOWS[shape.shadow];
		rules.push(`box-shadow: 0 ${down}px ${blur}px rgb(15 23 42 / ${dark * 100}%)`);
	}
	if (shape.opacity !== undefined && shape.opacity < 1) rules.push(`opacity: ${shape.opacity}`);
	if (shape.rotate) rules.push(`rotate: ${shape.rotate}deg`);
	if (shape.text || !writes(shape.type)) rules.push(`color: ${color(style.color)}`);
	if (shape.text && writes(shape.type)) {
		rules.push(
			`font: ${shape.italic ? "italic " : ""}${style.bold ? 650 : 400} ${style.size}px/${style.lineHeight} ${style.font}`,
			`text-align: ${style.align}`,
		);
		if (shape.spacing) rules.push(`letter-spacing: ${shape.spacing}px`);
		if (shape.underline) rules.push("text-decoration: underline");
	}
	return rules.map((rule) => rule + ";").join("\n");
}
