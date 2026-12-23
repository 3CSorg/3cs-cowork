/**
 * What a canvas arranges by itself: rows and columns whose elements make room for each other, and texts that
 * follow a shared style. No page here, so tests can use it. The server has the same rules in stacks.go.
 */

import { type Box, around, boxOf, copied, equal, find, newId, touches } from "./design.ts";
import type { Design, MockupScreen, Shape, Stack, TextStyle } from "./shared.ts";

/** What a shared style decides. */
export const TEXT_FIELDS = ["size", "bold", "italic", "underline", "font", "lineHeight", "spacing"] as const;

export const styleOf = (shape: Shape, name: string, id: string): TextStyle => ({
	id,
	name,
	...Object.fromEntries(TEXT_FIELDS.flatMap((key) => (shape[key] === undefined ? [] : [[key, shape[key]]]))),
});

/**
 * Puts everything where its row or column wants it, and gives texts their shared style. `before` is the design
 * before the last change: it tells what was dragged from what only has to make room. What stays the same keeps
 * its identity.
 */
export function settle(design: Design, before?: Design): Design {
	const styled = dress(design, before);
	if (!styled.screens.some((screen) => screen.stacks)) return styled;
	return {
		...styled,
		screens: styled.screens.map((screen) => {
			if (!screen.stacks) return screen;
			return arrange(screen, before && find(before, screen.id)?.screen);
		}),
	};
}

function dress(design: Design, before?: Design): Design {
	const styles = new Map(design.styles?.map((style) => [style.id, style]));
	if (!design.screens.some((screen) => screen.elements.some((e) => e.style))) return design;
	const old = new Map(before?.styles?.map((style) => [style.id, style]));
	const was = new Map(before?.screens.flatMap((screen) => screen.elements).map((e) => [e.id, e]));
	const wear = (shape: Shape): Shape => {
		if (!shape.style) return shape;
		const { style: id, ...plain } = shape;
		const style = styles.get(id);
		if (!style) return plain;
		const last = was.get(shape.id);
		// Changing the size of one text by hand takes it out of its style.
		const byHand = last?.style === id && equal(style, old.get(id));
		if (byHand && TEXT_FIELDS.some((key) => shape[key] !== last[key])) return plain;
		if (TEXT_FIELDS.every((key) => shape[key] === style[key])) return shape;
		return { ...shape, ...Object.fromEntries(TEXT_FIELDS.map((key) => [key, style[key]])) };
	};
	return {
		...design,
		screens: design.screens.map((screen) => {
			const elements = screen.elements.map(wear);
			return elements.every((e, i) => e === screen.elements[i]) ? screen : { ...screen, elements };
		}),
	};
}

const partsOf = (screen: MockupScreen, { id, frame }: Stack) =>
	screen.elements.filter((e) => e.group === id && e.id !== frame && !e.hidden);

function arrange(screen: MockupScreen, before?: MockupScreen): MockupScreen {
	const places = new Map<string, Box>();
	const stacks: Stack[] = [];
	for (const stack of screen.stacks!) {
		const parts = partsOf(screen, stack);
		if (parts.length === 0) continue;
		const frame = screen.elements.find((e) => e.id === stack.frame);
		const { frame: _, pad: __, ...bare } = stack;
		const kept = frame || !stack.frame ? stack : bare;
		stacks.push(kept);
		for (const [id, box] of layOut(kept, parts, frame, before)) places.set(id, box);
	}
	const elements = screen.elements.map((e) => {
		const at = places.get(e.id);
		return !at || (at.x === e.x && at.y === e.y && at.w === e.w && at.h === e.h) ? e : { ...e, ...at };
	});
	const { stacks: _, ...rest } = screen;
	return { ...rest, ...(stacks.length > 0 ? { stacks } : {}), elements };
}

function layOut(stack: Stack, parts: Shape[], frame: Shape | undefined, before?: MockupScreen) {
	const { down = false, gap = 0, align = "start", pad = 0 } = stack;
	const [at, size, over, wide] = down ? (["y", "h", "x", "w"] as const) : (["x", "w", "y", "h"] as const);
	const old = new Map(
		before?.elements.filter((e) => e.group === stack.id && !e.hidden).map((e) => [e.id, e]),
	);
	const still = parts.filter((e) => old.get(e.id)?.x === e.x && old.get(e.id)?.y === e.y);
	const all = still.length === 0;
	// What was dragged goes where its middle is, among the places of the others before that.
	const spot = (e: Shape) => {
		const box = (still.includes(e) && old.get(e.id)) || e;
		return all ? box[at] : box[at] + box[size] / 2;
	};
	const order = parts
		.map((e) => ({ e, spot: spot(e) }))
		.sort((a, b) => a.spot - b.spot || a.e[over] - b.e[over]);

	const now = around(parts)!;
	const was = around([...old.values()].filter((e) => e.id !== stack.frame));
	const from = frame ? { x: frame.x + pad, y: frame.y + pad } : all || !was ? now : was;
	const resized = parts.find((e) => old.has(e.id) && old.get(e.id)![wide] !== e[wide]);
	const room =
		align !== "stretch"
			? Math.max(...parts.map((e) => e[wide]))
			: frame
				? Math.max(1, frame[wide] - 2 * pad)
				: (resized?.[wide] ?? Math.max(...parts.map((e) => e[wide])));
	const places = new Map<string, Box>();
	let next = from[at];
	for (const { e } of order) {
		const cross = align === "stretch" ? room : e[wide];
		const aside = align === "center" ? (room - cross) / 2 : align === "end" ? room - cross : 0;
		const box = { x: e.x, y: e.y, w: e.w, h: e.h, [at]: next, [over]: Math.round(from[over] + aside) };
		places.set(e.id, { ...box, [wide]: cross });
		next += e[size] + gap;
	}
	if (frame) {
		const box = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
		places.set(frame.id, {
			...box,
			[size]: Math.max(1, next - gap - from[at] + 2 * pad),
			[wide]: room + 2 * pad,
		});
	}
	return places;
}

/** The row or column these elements are in. */
export function stackOf(design: Design, shapes: Shape[]): Stack | undefined {
	const group = shapes[0]?.group;
	if (!group || shapes.some((e) => e.group !== group)) return undefined;
	return find(design, shapes[0]!.id)?.screen.stacks?.find((stack) => stack.id === group);
}

/** Makes a row or a column of what is picked, as close as can be to how it already looks. */
export function stacked(design: Design, ids: ReadonlySet<string>): Design {
	const home = design.screens.find((screen) => screen.elements.some((e) => ids.has(e.id)));
	const all = home?.elements.filter((e) => ids.has(e.id)) ?? [];
	const holds = (e: Shape) =>
		e.type === "box" &&
		all.every(
			(o) => o === e || (o.x >= e.x && o.y >= e.y && o.x + o.w <= e.x + e.w && o.y + o.h <= e.y + e.h),
		);
	const frame = all.length > 1 ? all.find(holds) : undefined;
	const parts = all.filter((e) => e !== frame);
	if (!home || parts.length === 0 || (parts.length === 1 && !frame)) return design;
	const spread = (at: "x" | "y", size: "w" | "h") => {
		const middles = parts.map((e) => e[at] + e[size] / 2);
		return Math.max(...middles) - Math.min(...middles);
	};
	const down = spread("y", "h") >= spread("x", "w");
	const [at, size, over, wide] = down ? (["y", "h", "x", "w"] as const) : (["x", "w", "y", "h"] as const);
	const line = [...parts].sort((a, b) => a[at] - b[at]);
	const gaps = line.slice(1).map((e, i) => e[at] - line[i]![at] - line[i]![size]);
	const gap = Math.max(0, Math.round(gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 8));
	const same = (of: (e: Shape) => number) => parts.every((e) => Math.abs(of(e) - of(parts[0]!)) <= 1);
	const align = same((e) => e[over])
		? parts.length > 1 && frame && same((e) => e[wide])
			? "stretch"
			: "start"
		: same((e) => e[over] + e[wide] / 2)
			? "center"
			: same((e) => e[over] + e[wide])
				? "end"
				: "start";
	const inner = around(parts)!;
	const pad = frame && Math.max(0, Math.round(Math.min(inner.x - frame.x, inner.y - frame.y)));
	const id = newId();
	const stack: Stack = { id, down, gap, align, ...(frame ? { frame: frame.id, pad } : {}) };
	return {
		...design,
		screens: design.screens.map((screen) =>
			screen === home
				? {
						...screen,
						stacks: [...(screen.stacks ?? []), stack],
						elements: screen.elements.map((e) => (ids.has(e.id) ? { ...e, group: id } : e)),
					}
				: screen,
		),
	};
}

export function setStack(design: Design, id: string, change: Partial<Stack> | null): Design {
	return {
		...design,
		screens: design.screens.map((screen) => {
			if (!screen.stacks?.some((stack) => stack.id === id)) return screen;
			const stacks = screen.stacks.flatMap((s) => (s.id !== id ? [s] : change ? [{ ...s, ...change }] : []));
			return { ...screen, stacks: stacks.length > 0 ? stacks : undefined };
		}),
	};
}

/** Elements dragged out of their row or column leave it, and those dropped inside a framed one join it. */
export function dropped(design: Design, ids: ReadonlySet<string>, before: Design): Design {
	return {
		...design,
		screens: design.screens.map((screen) => {
			if (!screen.stacks) return screen;
			const elements = screen.elements.map((e) => {
				if (!ids.has(e.id)) return e;
				const stack = screen.stacks!.find((one) => one.id === e.group);
				if (stack) {
					const old = find(before, e.id)?.screen;
					const members = old?.elements.filter((o) => o.group === stack.id) ?? [];
					// Moving all of it is not taking one out.
					if (e.id === stack.frame || members.every((o) => ids.has(o.id))) return e;
					const area = around(members);
					return area && !touches(area, e) ? { ...e, group: undefined } : e;
				}
				if (e.group) return e;
				const middle = { x: e.x + e.w / 2, y: e.y + e.h / 2, w: 0.01, h: 0.01 };
				const into = screen.stacks!.findLast((one) => {
					const frame = screen.elements.find((o) => o.id === one.frame);
					return frame && !ids.has(frame.id) && touches(frame, middle);
				});
				return into ? { ...e, group: into.id } : e;
			});
			return elements.every((e, i) => e === screen.elements[i]) ? screen : { ...screen, elements };
		}),
	};
}

/** Copies for a screen. A whole row or column stays one, and a copy of one of its elements goes next to it. */
export function copiedInto(target: MockupScreen, shapes: Shape[], stacks: Stack[] = []) {
	const copies = copied(shapes);
	const added: Stack[] = [];
	for (const stack of stacks) {
		const mine = shapes.flatMap((e, i) => (e.group === stack.id ? [i] : []));
		if (mine.length === 0) continue;
		const taken = new Set(mine.map((i) => shapes[i]!.id));
		const there = target.stacks?.some((one) => one.id === stack.id);
		if (there && target.elements.some((e) => e.group === stack.id && !taken.has(e.id))) {
			for (const i of mine) copies[i]!.group = shapes[i]!.id === stack.frame ? undefined : stack.id;
			continue;
		}
		const { frame, pad, ...bare } = stack;
		const at = shapes.findIndex((e) => e.id === frame);
		const own = at >= 0 ? { frame: copies[at]!.id, pad } : {};
		added.push({ ...bare, ...own, id: copies[mine[0]!]!.group! });
	}
	return { shapes: copies, stacks: added };
}

/** The rows and columns that are whole among these elements. */
export const wholeStacks = (screen: MockupScreen, ids: ReadonlySet<string>) =>
	(screen.stacks ?? []).filter((stack) =>
		screen.elements.every((e) => e.group !== stack.id || ids.has(e.id)),
	);

export const stackBox = (screen: MockupScreen, stack: Stack): Box | null =>
	around(screen.elements.filter((e) => e.group === stack.id).map((shape) => boxOf({ screen, shape })));
