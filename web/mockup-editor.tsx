"use client";

import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
	type Box,
	type Guide,
	SIZES,
	TRANSPARENT,
	USUAL_SIZE,
	around,
	boxOf,
	find,
	look,
	merge,
	newId,
	paint,
	patch,
	rehome,
	restack,
	screenAt,
	snap,
	touches,
	without,
} from "./design.ts";
import { BarEdge } from "./bars.tsx";
import { ago, t, type TextKey } from "./i18n.ts";
import { type MockupDraft, useDraft } from "./mockup-draft.ts";
import { DescribeToAI, ShapeView } from "./mockups.tsx";
import { LIMITS } from "./shared.ts";
import type { Design, DocRevision, MockupScreen, Shape, ShapeType } from "./shared.ts";
import { api, attempt, nameOf, projectPath, showToast } from "./store.ts";
import {
	Choices,
	CloseOnBack,
	Dialog,
	Empty,
	Gone,
	Icon,
	type MenuItem,
	Top,
	useBack,
	useBackFallback,
	usePhone,
} from "./ui.tsx";

type Tool = "select" | "screen" | ShapeType;

const TOOLS: { tool: Tool; icon: Parameters<typeof Icon>[0]["name"]; label: TextKey; key: string }[] = [
	{ tool: "select", icon: "pointer", label: "toolSelect", key: "v" },
	{ tool: "screen", icon: "screen", label: "toolScreen", key: "f" },
	{ tool: "box", icon: "box", label: "toolBox", key: "r" },
	{ tool: "ellipse", icon: "ellipse", label: "toolEllipse", key: "o" },
	{ tool: "text", icon: "text", label: "toolText", key: "t" },
	{ tool: "button", icon: "button", label: "toolButton", key: "b" },
	{ tool: "input", icon: "input", label: "toolInput", key: "i" },
	{ tool: "image", icon: "image", label: "toolImage", key: "m" },
];
const labelOf = (type: Tool) => t(TOOLS.find((item) => item.tool === type)!.label);

/** Where the canvas is looking: a point at x on it shows at view.x + x * view.zoom. */
interface View {
	x: number;
	y: number;
	zoom: number;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
/** On something small, all the handles would leave nothing to drag it by. */
const handlesFor = ({ width, height }: { width: number; height: number }) =>
	Math.min(width, height) < 36 ? HANDLES.filter((h) => h === "se" || (h === "e" && height > 24)) : HANDLES;
/** A finger needs 44 pixels for each, and room between them to drag the element. */
const handlesForTouch = ({ width, height }: { width: number; height: number }) =>
	Math.min(width, height) < 100 ? HANDLES.filter((h) => h === "se") : HANDLES.filter((h) => h.length === 2);
const NOTHING: ReadonlySet<string> = new Set();

type Gesture = { fromX: number; fromY: number; moved: boolean } & (
	| { kind: "pan"; view: View }
	| { kind: "pinch"; view: View; apart: number }
	| { kind: "move"; before: Design; ids: ReadonlySet<string>; single: string | null }
	| { kind: "resize"; before: Design; id: string; handle: string }
	| { kind: "marquee"; keep: ReadonlySet<string>; screen: string | null }
	| { kind: "draw"; tool: Exclude<Tool, "select">; screen: string | null }
);

/** Copied elements and screens. It survives going to another mockup of the project. */
let clipboard: { shapes: Shape[]; screens: MockupScreen[]; from: string } | null = null;

export function MockupEditor({ id }: { id: number }) {
	const draft = useDraft(id);
	const phone = usePhone();
	if (draft.missing) return phone ? <Gone /> : <Empty title={t("noResults")} />;
	if (!draft.server) return <div className="page">{phone && <Top back />}</div>;
	return <Editor id={id} draft={draft} />;
}

function Editor({ id, draft }: { id: number; draft: MockupDraft }) {
	const router = useRouter();
	const phone = usePhone();
	const back = useBack();
	/** What a phone shows under the canvas instead of its tools, or over it. */
	const [open, setOpen] = useState<"properties" | "layers" | "add" | "more" | "history" | null>(null);
	const canvas = useRef<HTMLDivElement>(null);
	const [tool, setTool] = useState<Tool>("select");
	const [view, setView] = useState<View>({ x: 40, y: 60, zoom: 0.5 });
	const [picked, setPicked] = useState<ReadonlySet<string>>(NOTHING);
	/** The design while something is being dragged. */
	const [live, setLive] = useState<Design | null>(null);
	const [guides, setGuides] = useState<Guide[]>([]);
	const [marquee, setMarquee] = useState<Box | null>(null);
	const [writing, setWriting] = useState<string | null>(null);
	const [previewing, setPreviewing] = useState<string | null>(null);
	const [asking, setAsking] = useState(false);
	const [history, setHistory] = useState<DocRevision[] | null>(null);
	const [old, setOld] = useState<{ rev: number; title: string; design: Design } | null>(null);
	const gesture = useRef<Gesture | null>(null);
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const lastTap = useRef({ id: "", at: 0 });
	const holdingSpace = useRef(false);

	const design = old?.design ?? live ?? draft.design;
	const selected = [...picked].flatMap((one) => find(design, one) ?? []);
	const shapes = selected.flatMap((found) => found.shape ?? []);
	const screens = selected.filter((found) => !found.shape).map((found) => found.screen);
	/** The screen new things go on. */
	const current = selected[0]?.screen ?? (design.screens.length === 1 ? design.screens[0] : undefined);

	// ---------- looking around ----------

	const zoomAt = (from: View, factor: number, x: number, y: number): View => {
		const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, from.zoom * factor));
		const by = zoom / from.zoom;
		return { zoom, x: x - (x - from.x) * by, y: y - (y - from.y) * by };
	};
	const zoomBy = (factor: number) => {
		const { clientWidth, clientHeight } = canvas.current!;
		setView((from) => zoomAt(from, factor, clientWidth / 2, clientHeight / 2));
	};
	const fit = () => {
		const all = around(draft.design.screens.map((screen) => boxOf({ screen })));
		if (!all || !canvas.current) return;
		const { clientWidth: width, clientHeight: height } = canvas.current;
		// Leaves room for the names above and the tools below. A phone has these outside the canvas.
		const [aside, above, below] = phone ? [32, 32, 16] : [60, 45, 85];
		const zoom = Math.max(MIN_ZOOM, Math.min(1, (width - aside) / all.w, (height - above - below) / all.h));
		setView({
			zoom,
			x: (width - all.w * zoom) / 2 - all.x * zoom,
			y: (height + above - below - all.h * zoom) / 2 - all.y * zoom,
		});
	};
	/** Moves the canvas so that what is picked shows whole, above what just opened under it. */
	const reveal = () => {
		const box = around(selected.map(boxOf));
		if (!box || !canvas.current) return;
		const { clientWidth: width, clientHeight: height } = canvas.current;
		const edge = 28;
		setView((from) => {
			const zoom = Math.max(
				MIN_ZOOM,
				Math.min(from.zoom, (width - 2 * edge) / box.w, (height - 2 * edge) / box.h),
			);
			const into = (now: number, at: number, size: number, room: number) =>
				Math.max(edge - at * zoom, Math.min(room - edge - (at + size) * zoom, now));
			return { zoom, x: into(from.x, box.x, box.w, width), y: into(from.y, box.y, box.h, height) };
		});
	};
	const revealed = useRef(reveal);
	revealed.current = reveal;
	const beside = phone && !old && (open === "properties" || open === "layers") ? open : null;
	useEffect(() => {
		if (!beside) return;
		// Once now, and again when the keyboard comes up.
		const observer = new ResizeObserver(() => revealed.current());
		observer.observe(canvas.current!);
		return () => observer.disconnect();
	}, [beside, [...picked].join()]);
	useEffect(() => {
		fit();
		const area = canvas.current!;
		// React cannot stop the page from zooming, as its wheel listeners are passive.
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			const box = area.getBoundingClientRect();
			const unit = event.deltaMode === 1 ? 16 : 1;
			const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
			if (event.ctrlKey || event.metaKey) {
				const factor = Math.exp(-Math.max(-60, Math.min(60, dy)) / 120);
				setView((from) => zoomAt(from, factor, event.clientX - box.left, event.clientY - box.top));
			} else {
				const [x, y] = event.shiftKey && !dx ? [dy, 0] : [dx, dy];
				setView((from) => ({ ...from, x: from.x - x, y: from.y - y }));
			}
		};
		area.addEventListener("wheel", wheel, { passive: false });
		return () => area.removeEventListener("wheel", wheel);
	}, [phone]);

	/** From the browser window to the canvas. */
	const toCanvas = (clientX: number, clientY: number, from = view) => {
		const box = canvas.current!.getBoundingClientRect();
		return { x: (clientX - box.left - from.x) / from.zoom, y: (clientY - box.top - from.y) / from.zoom };
	};

	// ---------- changing ----------

	const pick = (...ids: string[]) => setPicked(new Set(ids));
	const set = (change: Partial<Shape> & Partial<MockupScreen>, label = "") =>
		draft.change(
			patch(draft.design, picked, () => change),
			label && `${label} ${[...picked].join()}`,
		);
	const erase = () => {
		draft.change(without(draft.design, picked));
		setPicked(NOTHING);
	};
	const nudge = (dx: number, dy: number) =>
		draft.change(
			patch(draft.design, picked, ({ x = 0, y = 0 }) => ({ x: x + dx, y: y + dy })),
			`nudge ${[...picked].join()}`,
		);

	const addScreen = (box: Box): void => {
		const screen = {
			id: newId(),
			name: t("screenN", { n: draft.design.screens.length + 1 }),
			...box,
			elements: [],
		};
		draft.change({ screens: [...draft.design.screens, screen] });
		pick(screen.id);
	};
	const addShapes = (screenId: string, added: Shape[]): void => {
		draft.change({
			screens: draft.design.screens.map((screen) =>
				screen.id === screenId ? { ...screen, elements: [...screen.elements, ...added] } : screen,
			),
		});
		pick(...added.map((shape) => shape.id));
	};
	const copy = () => {
		if (shapes.length + screens.length === 0) return;
		// In the order they are drawn, not the order they were picked.
		const ordered = design.screens
			.flatMap((screen) => screen.elements)
			.filter((shape) => picked.has(shape.id));
		clipboard = { shapes: ordered, screens, from: selected[0].screen.id };
	};
	const paste = () => {
		if (!clipboard) return;
		if (clipboard.screens.length > 0) {
			const all = around(draft.design.screens.map((screen) => boxOf({ screen })));
			const from = around(clipboard.screens.map((screen) => boxOf({ screen })))!;
			const by = all ? all.x + all.w + 80 - from.x : 0;
			const copies = clipboard.screens.map((screen) => ({
				...screen,
				id: newId(),
				x: (screen.x ?? 0) + by,
				elements: screen.elements.map((shape) => ({ ...shape, id: newId() })),
			}));
			draft.change({ screens: [...draft.design.screens, ...copies] });
			pick(...copies.map((screen) => screen.id));
			return;
		}
		const target = current ?? draft.design.screens[0];
		if (!target) return;
		const by = target.id === clipboard.from ? 16 : 0;
		const copies = clipboard.shapes.map((shape) => ({
			...shape,
			id: newId(),
			x: shape.x + by,
			y: shape.y + by,
		}));
		addShapes(target.id, copies);
		clipboard = { ...clipboard, shapes: copies, from: target.id };
	};
	/** A phone has no tool to draw with: what is added lands in the middle, ready to be moved. */
	const insert = (kind: Exclude<Tool, "select">) => {
		setOpen(null);
		if (kind === "screen") {
			const all = around(draft.design.screens.map((screen) => boxOf({ screen })));
			const [w, h] = SIZES.phone;
			addScreen({ x: all ? all.x + all.w + 80 : 0, y: all?.y ?? 0, w, h });
			requestAnimationFrame(() => revealed.current());
			return;
		}
		const { clientWidth, clientHeight } = canvas.current!;
		const at = { x: (clientWidth / 2 - view.x) / view.zoom, y: (clientHeight / 2 - view.y) / view.zoom };
		const screen = current ?? screenAt(draft.design, at.x, at.y) ?? draft.design.screens[0];
		if (!screen) return showToast(t("screenFirst"));
		const [w, h] = USUAL_SIZE[kind];
		// In the middle of what is in view, or of the screen when that falls outside it.
		const within = (middle: number, size: number, room: number) =>
			Math.round(
				Math.max(0, Math.min(room - size, (middle > 0 && middle < room ? middle : room / 2) - size / 2)),
			);
		addShapes(screen.id, [
			newShape(kind, {
				x: within(at.x - (screen.x ?? 0), w, screen.w),
				y: within(at.y - (screen.y ?? 0), h, screen.h),
				w,
				h,
			}),
		]);
		if (kind === "text") setOpen("properties");
	};
	const duplicate = () => {
		const kept = clipboard;
		copy();
		paste();
		clipboard = kept;
	};

	/** One element lines up with its screen, several with each other. */
	const align = (side: "left" | "center" | "right" | "top" | "middle" | "bottom") => {
		const items = selected.filter((found) => found.shape);
		const only = items.length === 1;
		const all = around(items.map((found) => boxOf(only ? { screen: found.screen } : found)));
		if (!all) return;
		const targets = new Map(
			items.map((found) => {
				const box = boxOf(found);
				const x = { left: all.x, center: all.x + (all.w - box.w) / 2, right: all.x + all.w - box.w };
				const y = { top: all.y, middle: all.y + (all.h - box.h) / 2, bottom: all.y + all.h - box.h };
				const move =
					side in x
						? { x: Math.round(x[side as keyof typeof x] - (found.screen.x ?? 0)) }
						: { y: Math.round(y[side as keyof typeof y] - (found.screen.y ?? 0)) };
				return [found.shape!.id, move];
			}),
		);
		draft.change(patch(draft.design, new Set(targets.keys()), (item) => targets.get(item.id)!));
	};

	const download = () =>
		void attempt(async () => {
			const chosen = current && picked.size > 0 ? [current] : design.screens;
			if (chosen.length === 0) return;
			const name = chosen.length === 1 ? `${draft.title} - ${chosen[0].name}` : draft.title;
			const picture = await new Promise<Blob | null>((resolve) => paint(chosen).toBlob(resolve));
			if (!picture) throw new Error("The picture is too large.");
			const link = document.createElement("a");
			link.href = URL.createObjectURL(picture);
			link.download = name.replace(/[\\/:*?"<>|]/g, "-") + ".png";
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 1000);
		});

	// ---------- the pointer ----------

	const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.target instanceof HTMLTextAreaElement) return;
		if (event.button > 1) return;
		(document.activeElement as HTMLElement | null)?.blur(); // Finishes what was being typed.
		event.currentTarget.setPointerCapture(event.pointerId);
		pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const start = { fromX: event.clientX, fromY: event.clientY, moved: false };
		if (pointers.current.size === 2) {
			const [a, b] = [...pointers.current.values()];
			setLive(null);
			setGuides([]);
			setMarquee(null);
			gesture.current = {
				kind: "pinch",
				view,
				apart: Math.hypot(a.x - b.x, a.y - b.y) || 1,
				fromX: (a.x + b.x) / 2,
				fromY: (a.y + b.y) / 2,
				moved: true,
			};
			return;
		}
		if (pointers.current.size > 2) return;
		if (event.button === 1 || holdingSpace.current || old) {
			event.preventDefault();
			gesture.current = { ...start, kind: "pan", view };
			return;
		}
		const at = toCanvas(event.clientX, event.clientY);
		const under = screenAt(draft.design, at.x, at.y);
		if (tool !== "select") {
			if (tool !== "screen" && !under) {
				showToast(t("drawOnScreen"));
				return;
			}
			gesture.current = { ...start, kind: "draw", tool, screen: under?.id ?? null };
			return;
		}
		const target = event.target as HTMLElement;
		const handle = target.dataset.handle;
		if (handle) {
			gesture.current = { ...start, kind: "resize", before: draft.design, id: [...picked][0], handle };
			return;
		}
		const hit = target.closest<HTMLElement>("[data-id]")?.dataset.id ?? null;
		if (!hit) {
			gesture.current =
				event.pointerType === "touch"
					? { ...start, kind: "pan", view }
					: { ...start, kind: "marquee", keep: event.shiftKey ? picked : NOTHING, screen: under?.id ?? null };
			return;
		}
		const twice = lastTap.current.id === hit && event.timeStamp - lastTap.current.at < 400;
		lastTap.current = { id: hit, at: event.timeStamp };
		if (twice && find(draft.design, hit)?.shape) {
			event.preventDefault(); // Keeps the focus for the text field.
			pick(hit);
			// On a phone, the keyboard would cover it.
			if (phone) setOpen("properties");
			else setWriting(hit);
			return;
		}
		if (event.shiftKey) {
			const next = new Set(picked);
			if (!next.delete(hit)) next.add(hit);
			setPicked(next);
			return;
		}
		const ids = picked.has(hit) ? picked : new Set([hit]);
		setPicked(ids);
		gesture.current = {
			...start,
			kind: "move",
			before: draft.design,
			ids,
			single: ids.size > 1 ? hit : null,
		};
	};

	const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
		if (!pointers.current.has(event.pointerId)) return;
		pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const now = gesture.current;
		if (!now) return;
		if (now.kind === "pinch") {
			const [a, b] = [...pointers.current.values()];
			if (!b) return;
			const box = canvas.current!.getBoundingClientRect();
			const factor = Math.hypot(a.x - b.x, a.y - b.y) / now.apart;
			const next = zoomAt(now.view, factor, now.fromX - box.left, now.fromY - box.top);
			setView({ ...next, x: next.x + (a.x + b.x) / 2 - now.fromX, y: next.y + (a.y + b.y) / 2 - now.fromY });
			return;
		}
		const [px, py] = [event.clientX - now.fromX, event.clientY - now.fromY];
		// A click with a shaky hand is still a click.
		if (!now.moved && Math.hypot(px, py) < (event.pointerType === "touch" ? 8 : 3)) return;
		now.moved = true;
		const [dx, dy] = [px / view.zoom, py / view.zoom];
		const from = toCanvas(now.fromX, now.fromY);
		const area = {
			x: Math.min(from.x, from.x + dx),
			y: Math.min(from.y, from.y + dy),
			w: Math.abs(dx),
			h: Math.abs(dy),
		};
		switch (now.kind) {
			case "pan":
				setView({ ...now.view, x: now.view.x + px, y: now.view.y + py });
				break;
			case "marquee": {
				setMarquee(area);
				const inside = draft.design.screens.flatMap((screen) =>
					screen.elements.filter((shape) => touches(area, boxOf({ screen, shape }))).map((shape) => shape.id),
				);
				setPicked(new Set([...now.keep, ...inside]));
				break;
			}
			case "draw":
				setMarquee(area);
				break;
			case "resize": {
				const box = find(now.before, now.id);
				if (box) setLive(patch(now.before, new Set([now.id]), (item) => resized(item, now.handle, dx, dy)));
				break;
			}
			case "move": {
				const moving = [...now.ids].flatMap((one) => find(now.before, one) ?? []);
				const box = around(moving.map(boxOf));
				if (!box) break;
				const others = moving.some((found) => !found.shape)
					? now.before.screens.filter((screen) => !now.ids.has(screen.id)).map((screen) => boxOf({ screen }))
					: [moving[0].screen].flatMap((screen) => [
							boxOf({ screen }),
							...screen.elements.filter((s) => !now.ids.has(s.id)).map((shape) => boxOf({ screen, shape })),
						]);
				const near = event.altKey ? [] : others; // Alt moves freely.
				const line = snap({ ...box, x: box.x + dx, y: box.y + dy }, near, 6 / view.zoom);
				setGuides(line.guides);
				setLive(moved(now.before, now.ids, dx + line.dx, dy + line.dy));
				break;
			}
		}
	};

	const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
		pointers.current.delete(event.pointerId);
		const now = gesture.current;
		if (!now) return;
		gesture.current = null;
		setGuides([]);
		setMarquee(null);
		setLive(null);
		if (event.type === "pointercancel") return;
		if ((now.kind === "move" || now.kind === "resize") && now.moved && live) {
			const after = now.kind === "move" ? rehome(live, now.ids) : live;
			// Someone else may have saved meanwhile.
			draft.change(merge(now.before, after, draft.design));
		} else if (now.kind === "move" && !now.moved && now.single) {
			pick(now.single);
		} else if (now.kind === "marquee" && !now.moved) {
			setPicked(now.screen ? new Set([now.screen]) : now.keep);
		} else if (now.kind === "pan" && !now.moved && event.button === 0 && !holdingSpace.current) {
			const at = toCanvas(event.clientX, event.clientY);
			const under = screenAt(draft.design, at.x, at.y);
			setPicked(under ? new Set([under.id]) : NOTHING);
		} else if (now.kind === "draw") {
			setTool("select");
			const from = toCanvas(now.fromX, now.fromY);
			const to = toCanvas(event.clientX, event.clientY);
			const [w, h] = now.tool === "screen" ? SIZES.phone : USUAL_SIZE[now.tool];
			const drawn = now.moved
				? {
						x: Math.min(from.x, to.x),
						y: Math.min(from.y, to.y),
						w: Math.abs(to.x - from.x),
						h: Math.abs(to.y - from.y),
					}
				: { x: from.x, y: from.y, w, h };
			const box = {
				x: Math.round(drawn.x),
				y: Math.round(drawn.y),
				w: Math.max(1, Math.round(drawn.w)),
				h: Math.max(1, Math.round(drawn.h)),
			};
			if (now.tool === "screen") return addScreen(box);
			const screen = draft.design.screens.find((s) => s.id === now.screen);
			if (!screen) return;
			const shape = newShape(now.tool, {
				...box,
				x: box.x - (screen.x ?? 0),
				y: box.y - (screen.y ?? 0),
			});
			addShapes(screen.id, [shape]);
			if (now.tool === "text") setWriting(shape.id);
		}
	};

	// ---------- the keyboard ----------

	const keyDown = (event: KeyboardEvent) => {
		const target = event.target as HTMLElement;
		if (target.closest("input, textarea, select, dialog") || previewing || asking || old) return;
		const command = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		const step = event.shiftKey ? 10 : 1;
		const act = (action: () => void) => {
			event.preventDefault();
			action();
		};
		if (event.key === " " && !target.closest("button, a")) return act(() => (holdingSpace.current = true));
		if (command) {
			if (key === "z") return act(() => (event.shiftKey ? draft.redo() : draft.undo()));
			if (key === "y") return act(() => draft.redo());
			if (key === "d") return act(duplicate);
			if (key === "a" && current) return act(() => pick(...current.elements.map((shape) => shape.id)));
			if (key === "c" && !getSelection()?.toString()) return copy();
			if (key === "x" && picked.size > 0) {
				copy();
				return act(erase);
			}
			if (key === "v" && clipboard) return act(paste);
			if (key === "0") return act(fit);
			return;
		}
		if (event.altKey) return;
		if (event.key === "Escape") {
			setTool("select");
			return setPicked(NOTHING);
		}
		if (picked.size > 0) {
			if (event.key === "Delete" || event.key === "Backspace") return act(erase);
			if (event.key === "ArrowLeft") return act(() => nudge(-step, 0));
			if (event.key === "ArrowRight") return act(() => nudge(step, 0));
			if (event.key === "ArrowUp") return act(() => nudge(0, -step));
			if (event.key === "ArrowDown") return act(() => nudge(0, step));
			if (event.key === "Enter" && shapes.length === 1 && !target.closest("button, a")) {
				return act(() => setWriting(shapes[0].id));
			}
			if (key === "]") return act(() => draft.change(restack(draft.design, picked, true)));
			if (key === "[") return act(() => draft.change(restack(draft.design, picked, false)));
		}
		const chosen = TOOLS.find((item) => item.key === key);
		if (chosen) setTool(chosen.tool);
	};
	const onKey = useRef(keyDown);
	onKey.current = keyDown;
	useEffect(() => {
		const down = (event: KeyboardEvent) => onKey.current(event);
		const release = (event: Event) => {
			if (event.type === "blur" || (event as KeyboardEvent).key === " ") holdingSpace.current = false;
		};
		addEventListener("keydown", down);
		addEventListener("keyup", release);
		addEventListener("blur", release);
		return () => {
			removeEventListener("keydown", down);
			removeEventListener("keyup", release);
			removeEventListener("blur", release);
		};
	}, []);

	// ---------- the page ----------

	const place = (box: Box) => ({
		left: view.x + box.x * view.zoom,
		top: view.y + box.y * view.zoom,
		width: box.w * view.zoom,
		height: box.h * view.zoom,
	});
	const written = writing ? find(design, writing) : undefined;
	const mockup = draft.server!;
	const openHistory = async () => setHistory(await api("GET", `/mockups/${id}/history`));
	const openVersion = async (revision: DocRevision) => {
		if (revision === history?.[0]) return setOld(null);
		const found = await api<{ title: string; design: Design }>(
			"GET",
			`/mockups/${id}/history/${revision.rev}`,
		);
		setPicked(NOTHING);
		setWriting(null);
		setOld({ rev: revision.rev, ...found });
	};
	const restore = ({ design, title, rev }: NonNullable<typeof old>) =>
		void attempt(async () => {
			await draft.restore(design, title, t("restoredVersion", { n: rev }));
			setOld(null);
			await openHistory();
		});
	const archive = async (archived: boolean) => {
		await draft.sync();
		await api("POST", `/mockups/${id}/archive`, { archived });
	};
	const name = (
		<input
			className="mockup-title"
			value={old?.title ?? draft.title}
			readOnly={old !== null}
			maxLength={LIMITS.title}
			aria-label={t("mockupTitle")}
			onChange={(event) => draft.rename(event.currentTarget.value)}
			onBlur={() => !draft.title.trim() && draft.rename(mockup.title)}
		/>
	);
	const status = t(({ saved: "saved", saving: "saving", failed: "notSaved" } as const)[draft.status]);
	const properties = selected.length > 0 && (
		<Properties
			key={[...picked].join()}
			design={design}
			shapes={shapes}
			screens={screens}
			set={set}
			align={align}
			restack={(up) => draft.change(restack(draft.design, picked, up))}
			duplicate={duplicate}
			erase={erase}
			{...(phone ? { onClose: () => setOpen(null) } : {})}
		/>
	);
	const versions = (chosen: () => void) => (
		<ul>
			{history?.map((revision) => (
				<li key={revision.rev}>
					<button
						type="button"
						aria-current={old ? old.rev === revision.rev : revision === history[0]}
						onClick={() => void attempt(() => openVersion(revision)).then(chosen)}
					>
						<span className="strong">{t("version", { n: revision.rev })}</span>
						<span className="muted">
							{nameOf(revision.authorId)}, {ago(revision.createdAt)}
						</span>
						{revision.note && <span>{revision.note}</span>}
					</button>
				</li>
			))}
		</ul>
	);
	const dialogs = (
		<>
			{previewing && <Preview design={design} start={previewing} onClose={() => setPreviewing(null)} />}
			{asking && (
				<DescribeToAI
					title={t("changeWithAI")}
					label={t("describeChange")}
					draft={(what) =>
						current && picked.size > 0
							? t("changeScreenDraft", { id, title: draft.title, screen: current.name, what })
							: t("changeDraft", { id, title: draft.title, what })
					}
					onClose={() => setAsking(false)}
				/>
			)}
		</>
	);
	const drawing = (
		<div
			ref={canvas}
			className={`canvas ${tool === "select" ? "" : "drawing"} ${live ? "dragging" : ""}`}
			onPointerDown={pointerDown}
			onPointerMove={pointerMove}
			onPointerUp={pointerUp}
			onPointerCancel={pointerUp}
		>
			<div className="world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
				{design.screens.map((screen) => (
					<div
						key={screen.id}
						className="screen"
						style={{
							left: screen.x ?? 0,
							top: screen.y ?? 0,
							width: screen.w,
							height: screen.h,
							background: screen.fill || "#ffffff",
						}}
					>
						{screen.elements.map((shape) => (
							<ShapeView key={shape.id} shape={shape} hideText={shape.id === writing} />
						))}
					</div>
				))}
			</div>
			{design.screens.map((screen) => {
				const { left, top, width } = place(boxOf({ screen }));
				return (
					<span
						key={screen.id}
						className={`screen-name ${picked.has(screen.id) ? "picked" : ""}`}
						data-id={screen.id}
						style={{ left, top, maxWidth: Math.max(40, width) }}
					>
						{screen.name}
					</span>
				);
			})}
			{selected.map((found) => (
				<div
					key={found.shape?.id ?? found.screen.id}
					className="outline"
					style={place(boxOf(found))}
					aria-hidden="true"
				>
					{selected.length === 1 &&
						!writing &&
						!old &&
						(phone ? handlesForTouch : handlesFor)(place(boxOf(found))).map((handle) => (
							<i key={handle} className={handle} data-handle={handle} />
						))}
				</div>
			))}
			{guides.map((guide, i) => (
				<div
					key={i}
					className="guide"
					style={
						guide.x === undefined
							? { top: view.y + guide.y! * view.zoom, left: 0, right: 0, height: 1 }
							: { left: view.x + guide.x * view.zoom, top: 0, bottom: 0, width: 1 }
					}
				/>
			))}
			{marquee && <div className="marquee" style={place(marquee)} />}
			{written?.shape && !old && (
				<WriteOn
					key={writing}
					shape={written.shape}
					style={place(boxOf(written))}
					zoom={view.zoom}
					done={(text) => {
						const only = new Set([written.shape!.id]);
						if (text !== (written.shape!.text ?? "")) {
							draft.change(patch(draft.design, only, () => ({ text })));
						}
						setWriting(null);
					}}
				/>
			)}
		</div>
	);

	if (phone) {
		const close = () => setOpen(null);
		const more: MenuItem[] = [
			{
				icon: "chat",
				label: t("changeWithAI"),
				action: () => {
					close();
					setAsking(true);
				},
			},
			{
				icon: "undo",
				label: t("history"),
				action: () => void attempt(openHistory).then((worked) => worked && setOpen("history")),
			},
			{
				icon: "box",
				label: t(mockup.archived ? "unarchive" : "archive"),
				action: () => {
					close();
					void attempt(async () => {
						await archive(!mockup.archived);
						if (!mockup.archived)
							showToast(t("mockupArchived"), {
								label: t("undo"),
								act: () => void attempt(() => archive(false)),
							});
						back();
					});
				},
			},
		];
		if (design.screens.length > 0)
			more.splice(2, 0, {
				icon: "down",
				label: t("downloadPng"),
				action: () => {
					close();
					download();
				},
			});
		const dock = (icon: Parameters<typeof Icon>[0]["name"], text: string, act: () => void, on = true) => (
			<button type="button" className="tab" disabled={!on} onClick={act}>
				<Icon name={icon} />
				{text}
			</button>
		);
		return (
			<div className="page mockup">
				<Top
					back={old ? () => setOld(null) : true}
					field={name}
					sub={old ? t("version", { n: old.rev }) : <span role="status">{status}</span>}
				>
					<button
						type="button"
						className="primary small"
						disabled={design.screens.length === 0}
						onClick={() => setPreviewing((current ?? design.screens[0]).id)}
					>
						{t("preview")}
					</button>
					{!old && (
						<button
							type="button"
							className="quiet square"
							aria-label={t("moreActions")}
							onClick={() => setOpen("more")}
						>
							<Icon name="dots" />
						</button>
					)}
				</Top>
				<div className="mockup-layout">
					{drawing}
					{beside && (
						<aside className="panel" aria-label={t(beside)}>
							<CloseOnBack close={close} />
							{beside === "properties" ? (
								properties
							) : (
								<>
									<div className="row">
										<h2 className="grow">{t("layers")}</h2>
										<ToolButton icon="close" label="close" onClick={close} />
									</div>
									<Layers
										design={design}
										picked={picked}
										current={current}
										pick={(one) => {
											pick(one);
											setOpen("properties");
										}}
									/>
								</>
							)}
						</aside>
					)}
				</div>
				{old && (
					<div className="bottom-bar">
						<CloseOnBack close={() => setOld(null)} />
						<button type="button" onClick={() => setOld(null)}>
							{t("currentVersion")}
						</button>
						<button type="button" className="primary" onClick={() => restore(old)}>
							{t("restoreShort")}
						</button>
					</div>
				)}
				{/* The first two stay where they are, whatever is picked. */}
				{!old && !beside && (
					<div className="dock" role="toolbar" aria-label={t("mockups")}>
						{dock("plus", t("add"), () => setOpen("add"))}
						{dock("undo", t("undo"), () => draft.undo(), draft.canUndo)}
						{picked.size > 0 ? (
							<>
								{dock("edit", t("edit"), () => setOpen("properties"))}
								{dock("copy", t("duplicate"), duplicate)}
								{dock("trash", t("deleteShape"), erase)}
							</>
						) : (
							<>
								{dock("redo", t("redo"), () => draft.redo(), draft.canRedo)}
								{dock("layers", t("layers"), () => setOpen("layers"))}
								{dock("fit", t("fitShort"), fit)}
							</>
						)}
					</div>
				)}
				{open === "add" && (
					<Choices
						title={t("add")}
						onClose={close}
						items={TOOLS.flatMap(({ tool, icon, label }) =>
							tool === "select" ? [] : { icon, label: t(label), action: () => insert(tool) },
						)}
					/>
				)}
				{open === "more" && <Choices title={draft.title} items={more} onClose={close} />}
				{open === "history" && (
					<Dialog title={t("history")} className="versions" onClose={close}>
						{versions(close)}
					</Dialog>
				)}
				{dialogs}
			</div>
		);
	}

	return (
		<div className="page mockup">
			<header className="page-head row">
				<button
					type="button"
					className="quiet square"
					aria-label={t("allMockups")}
					title={t("allMockups")}
					onClick={() => router.push(projectPath("/mockups"))}
				>
					<Icon name="back" />
				</button>
				{name}
				<p className="grow muted" role="status">
					{status}
				</p>
				<button
					type="button"
					className="quiet square"
					aria-label={t("undo")}
					title={t("undo")}
					disabled={!draft.canUndo || old !== null}
					onClick={() => draft.undo()}
				>
					<Icon name="undo" />
				</button>
				<button
					type="button"
					className="quiet square"
					aria-label={t("redo")}
					title={t("redo")}
					disabled={!draft.canRedo || old !== null}
					onClick={() => draft.redo()}
				>
					<Icon name="redo" />
				</button>
				<button
					type="button"
					className="quiet"
					aria-expanded={history !== null}
					onClick={() => {
						setOld(null);
						if (history) setHistory(null);
						else void attempt(openHistory);
					}}
				>
					{t("history")}
				</button>
				<button
					type="button"
					className="quiet"
					onClick={() =>
						void attempt(async () => {
							await archive(!mockup.archived);
							router.push(projectPath("/mockups"));
						})
					}
				>
					{t(mockup.archived ? "unarchive" : "archive")}
				</button>
				<button type="button" className="quiet" disabled={design.screens.length === 0} onClick={download}>
					{t("downloadPng")}
				</button>
				<button type="button" onClick={() => setAsking(true)}>
					{t("changeWithAI")}
				</button>
				<button
					type="button"
					className="primary row"
					disabled={design.screens.length === 0}
					onClick={() => setPreviewing((current ?? design.screens[0]).id)}
				>
					<Icon name="play" />
					{t("preview")}
				</button>
			</header>
			{old && (
				<div className="note row old-version">
					<p className="grow">{t("viewingVersion", { n: old.rev })}</p>
					<button type="button" className="quiet" onClick={() => setOld(null)}>
						{t("backToCurrent")}
					</button>
					<button type="button" onClick={() => restore(old)}>
						{t("restore")}
					</button>
				</div>
			)}
			<div className="mockup-layout">
				{drawing}
				{!old && (
					<div className="tools" role="toolbar" aria-label={t("mockups")}>
						{TOOLS.map((item) => (
							<button
								key={item.tool}
								type="button"
								className="quiet square"
								aria-label={t(item.label)}
								title={`${t(item.label)} (${item.key.toUpperCase()})`}
								aria-pressed={tool === item.tool}
								onClick={() => setTool(item.tool)}
							>
								<Icon name={item.icon} />
							</button>
						))}
					</div>
				)}
				<div className="zoom">
					<ToolButton icon="minus" label="zoomOut" onClick={() => zoomBy(1 / 1.25)} />
					<span>{Math.round(view.zoom * 100)}%</span>
					<ToolButton icon="plus" label="zoomIn" onClick={() => zoomBy(1.25)} />
					<ToolButton icon="fit" label="zoomFit" onClick={fit} />
				</div>
				<BarEdge name="panel" canFold={!history} />
				{history ? (
					<aside className="history" aria-label={t("history")}>
						{versions(() => {})}
					</aside>
				) : (
					<aside className={`panel ${picked.size > 0 ? "" : "idle"}`} aria-label={t("properties")}>
						{properties}
						<Layers design={design} picked={picked} current={current} pick={(one) => pick(one)} />
					</aside>
				)}
			</div>
			{dialogs}
		</div>
	);
}

const newShape = (type: ShapeType, box: Box): Shape => ({
	...box,
	id: newId(),
	type,
	...(["text", "button", "input"].includes(type) ? { text: labelOf(type) } : {}),
});

function moved(design: Design, ids: ReadonlySet<string>, dx: number, dy: number): Design {
	return patch(design, ids, ({ x = 0, y = 0 }) => ({ x: Math.round(x + dx), y: Math.round(y + dy) }));
}

function resized({ x = 0, y = 0, w, h }: MockupScreen | Shape, handle: string, dx: number, dy: number): Box {
	let [left, top, right, bottom] = [x, y, x + w, y + h];
	if (handle.includes("w")) left = Math.min(Math.round(left + dx), right - 1);
	if (handle.includes("e")) right = Math.max(Math.round(right + dx), left + 1);
	if (handle.includes("n")) top = Math.min(Math.round(top + dy), bottom - 1);
	if (handle.includes("s")) bottom = Math.max(Math.round(bottom + dy), top + 1);
	return { x: left, y: top, w: right - left, h: bottom - top };
}

function ToolButton(props: {
	icon: Parameters<typeof Icon>[0]["name"];
	label: TextKey;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			className="quiet square"
			aria-label={t(props.label)}
			title={t(props.label)}
			onClick={props.onClick}
		>
			<Icon name={props.icon} />
		</button>
	);
}

/** Typing right on the canvas. */
function WriteOn(props: {
	shape: Shape;
	style: { left: number; top: number; width: number; height: number };
	zoom: number;
	done: (text: string) => void;
}) {
	const area = useRef<HTMLTextAreaElement>(null);
	const [text, setText] = useState(props.shape.text ?? "");
	const css = look(props.shape);
	useEffect(() => area.current?.select(), []);
	return (
		<textarea
			ref={area}
			className="write-on"
			value={text}
			autoFocus
			maxLength={2000}
			aria-label={t("shapeText")}
			style={{
				...props.style,
				color: css.color,
				textAlign: css.align,
				fontSize: css.size * props.zoom,
				fontWeight: css.bold ? 650 : 400,
			}}
			onChange={(event) => setText(event.currentTarget.value)}
			onKeyDown={(event) => {
				if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
					event.currentTarget.blur();
				}
			}}
			onBlur={() => props.done(text)}
		/>
	);
}

// ---------- the panel ----------

function Properties(props: {
	design: Design;
	shapes: Shape[];
	screens: MockupScreen[];
	set: (change: Partial<Shape> & Partial<MockupScreen>, label?: string) => void;
	align: (side: "left" | "center" | "right" | "top" | "middle" | "bottom") => void;
	restack: (up: boolean) => void;
	duplicate: () => void;
	erase: () => void;
	/** On a phone, where they open under the canvas. */
	onClose?: () => void;
}) {
	const { shapes, screens, set } = props;
	const items = [...shapes, ...screens];
	const [item] = items;
	const only = items.length === 1;
	const shape = shapes[0];
	const style = shape && look(shape);
	return (
		<section className="properties">
			<div className="row">
				<h2 className="grow">
					{only ? labelOf(shape ? shape.type : "screen") : t("selectedCount", { n: items.length })}
				</h2>
				{shape && (
					<>
						<button
							type="button"
							className="quiet square"
							title={t("forward") + " (])"}
							aria-label={t("forward")}
							onClick={() => props.restack(true)}
						>
							<Icon name="send" />
						</button>
						<button
							type="button"
							className="quiet square flip"
							title={t("backward") + " ([)"}
							aria-label={t("backward")}
							onClick={() => props.restack(false)}
						>
							<Icon name="send" />
						</button>
					</>
				)}
				{props.onClose && <ToolButton icon="close" label="close" onClick={props.onClose} />}
			</div>
			{shape && screens.length === 0 && (
				<div className="row tight">
					<ToolButton icon="left" label="alignLeft" onClick={() => props.align("left")} />
					<ToolButton icon="center" label="alignCenter" onClick={() => props.align("center")} />
					<ToolButton icon="right" label="alignRight" onClick={() => props.align("right")} />
					<ToolButton icon="top" label="alignTop" onClick={() => props.align("top")} />
					<ToolButton icon="middle" label="alignMiddle" onClick={() => props.align("middle")} />
					<ToolButton icon="bottom" label="alignBottom" onClick={() => props.align("bottom")} />
				</div>
			)}
			{only && screens.length === 1 && (
				<>
					<label className="prop">
						<span>{t("mockupTitle")}</span>
						<input
							value={screens[0].name}
							maxLength={LIMITS.title}
							onChange={(event) => set({ name: event.currentTarget.value }, "name")}
						/>
					</label>
					<div className="segmented">
						{(Object.keys(SIZES) as (keyof typeof SIZES)[]).map((name) => {
							const [w, h] = SIZES[name];
							return (
								<button
									key={name}
									type="button"
									aria-pressed={screens[0].w === w && screens[0].h === h}
									onClick={() => set({ w, h })}
								>
									{t(name)}
								</button>
							);
						})}
					</div>
				</>
			)}
			{only && (
				<div className="pair">
					<NumberField label="X" value={item.x ?? 0} min={-50_000} onChange={(x) => set({ x }, "x")} />
					<NumberField label="Y" value={item.y ?? 0} min={-50_000} onChange={(y) => set({ y }, "y")} />
					<NumberField label={t("shapeWidth")} value={item.w} min={1} onChange={(w) => set({ w }, "w")} />
					<NumberField label={t("shapeHeight")} value={item.h} min={1} onChange={(h) => set({ h }, "h")} />
				</div>
			)}
			{only && shape && (
				<label className="prop tall">
					<span>{t("shapeText")}</span>
					<textarea
						rows={2}
						value={shape.text ?? ""}
						maxLength={2000}
						onChange={(event) => set({ text: event.currentTarget.value }, "text")}
					/>
				</label>
			)}
			{shape && style && screens.length === 0 && (
				<>
					<div className="pair">
						<NumberField
							label={t("shapeSize")}
							value={style.size}
							min={1}
							max={400}
							onChange={(size) => set({ size }, "size")}
						/>
						<NumberField
							label={t("shapeRadius")}
							value={style.radius}
							min={0}
							onChange={(radius) => set({ radius }, "radius")}
						/>
					</div>
					<div className="row">
						<div className="segmented" role="group" aria-label={t("alignText")}>
							{(["left", "center", "right"] as const).map((align) => (
								<button
									key={align}
									type="button"
									aria-pressed={style.align === align}
									aria-label={t(
										({ left: "alignLeft", center: "alignCenter", right: "alignRight" } as const)[align],
									)}
									onClick={() => set({ align })}
								>
									<TextLines align={align} />
								</button>
							))}
						</div>
						<label className="check">
							<input
								type="checkbox"
								checked={style.bold}
								onChange={(event) => set({ bold: event.currentTarget.checked })}
							/>
							{t("shapeBold")}
						</label>
					</div>
				</>
			)}
			{(screens.length === 0 || shapes.length === 0) && (
				<ColorField
					label={t("shapeFill")}
					value={style ? style.fill : screens[0].fill || "#ffffff"}
					clearable={screens.length === 0}
					onChange={(fill) => set({ fill }, "fill")}
				/>
			)}
			{style && screens.length === 0 && (
				<>
					<ColorField
						label={t("shapeColor")}
						value={style.color}
						onChange={(color) => set({ color }, "color")}
					/>
					<ColorField
						label={t("shapeBorder")}
						value={style.border}
						clearable
						onChange={(border) => set({ border }, "border")}
					/>
					<label className="prop">
						<span>{t("shapeLink")}</span>
						<select
							value={shape.link ?? ""}
							onChange={(event) => set({ link: event.currentTarget.value || undefined })}
						>
							<option value="">{t("noLink")}</option>
							{props.design.screens.map((screen) => (
								<option key={screen.id} value={screen.id}>
									{screen.name}
								</option>
							))}
						</select>
					</label>
				</>
			)}
			<div className="row">
				<button type="button" onClick={props.duplicate}>
					{t("duplicate")}
				</button>
				<button type="button" className="danger" onClick={props.erase}>
					{t("deleteShape")}
				</button>
			</div>
		</section>
	);
}

function TextLines({ align }: { align: "left" | "center" | "right" }) {
	const start = { left: 3, center: 5, right: 7 }[align];
	return (
		<svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
			<path d={`M3 4h10M${start} 8h6M3 12h10`} />
		</svg>
	);
}

/** Keeps what is typed until it is a number, so a field can be emptied on the way to another value. */
function NumberField(props: {
	label: string;
	value: number;
	min: number;
	max?: number;
	onChange: (n: number) => void;
}) {
	const { min, max = 50_000 } = props;
	const [typed, setTyped] = useState<string | null>(null);
	return (
		<label className="prop">
			<span>{props.label}</span>
			<input
				type="number"
				min={min}
				max={max}
				value={typed ?? props.value}
				onChange={(event) => {
					setTyped(event.currentTarget.value);
					const n = Math.round(event.currentTarget.valueAsNumber);
					if (n >= min && n <= max) props.onChange(n);
				}}
				onBlur={() => setTyped(null)}
			/>
		</label>
	);
}

function ColorField(props: {
	label: string;
	value: string;
	clearable?: boolean;
	onChange: (color: string) => void;
}) {
	const [typed, setTyped] = useState<string | null>(null);
	const digits = props.value.slice(1);
	const none =
		(digits.length === 4 && digits.endsWith("0")) || (digits.length === 8 && digits.endsWith("00"));
	// The browser's color picker only knows six digits.
	const solid = digits.length < 6 ? [...digits.slice(0, 3)].map((d) => d + d).join("") : digits.slice(0, 6);
	return (
		<div className="prop color">
			<span>{props.label}</span>
			<input
				type="color"
				className={none ? "none" : ""}
				aria-label={props.label}
				value={"#" + (none ? "ffffff" : solid)}
				onChange={(event) => props.onChange(event.currentTarget.value)}
			/>
			<input
				value={typed ?? (none ? "" : props.value)}
				placeholder={t("shapeNone")}
				aria-label={props.label}
				spellCheck={false}
				maxLength={9}
				onChange={(event) => {
					const next = event.currentTarget.value.trim().toLowerCase();
					setTyped(next);
					const color = next.startsWith("#") ? next : "#" + next;
					if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(color)) props.onChange(color);
				}}
				onBlur={() => setTyped(null)}
			/>
			{props.clearable && !none && (
				<button
					type="button"
					className="quiet square"
					aria-label={`${props.label}: ${t("shapeNone")}`}
					title={t("shapeNone")}
					onClick={() => props.onChange(TRANSPARENT)}
				>
					<Icon name="close" />
				</button>
			)}
		</div>
	);
}

function Layers(props: {
	design: Design;
	picked: ReadonlySet<string>;
	current: MockupScreen | undefined;
	pick: (id: string) => void;
}) {
	const row = (
		id: string,
		icon: Parameters<typeof Icon>[0]["name"],
		name: string,
		nested: boolean,
	): ReactNode => (
		<li key={id}>
			<button
				type="button"
				className={`nav-item ${nested ? "nested" : ""}`}
				aria-pressed={props.picked.has(id)}
				onClick={() => props.pick(id)}
			>
				<Icon name={icon} />
				<span className="grow">{name}</span>
			</button>
		</li>
	);
	return (
		<section className="layers">
			<h2>{t("layers")}</h2>
			<ul>
				{props.design.screens.flatMap((screen) => [
					row(screen.id, "screen", screen.name || t("toolScreen"), false),
					// The one on top comes first, as on the canvas.
					...(screen === props.current
						? screen.elements
								.toReversed()
								.map((e) => row(e.id, e.type, e.text?.trim() || labelOf(e.type), true))
						: []),
				])}
			</ul>
		</section>
	);
}

// ---------- trying it ----------

/** One screen at a time. Clicking an element with a link opens its screen, like the real thing would. */
function Preview({ design, start, onClose }: { design: Design; start: string; onClose: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [trail, setTrail] = useState([start]);
	const [space, setSpace] = useState({ width: 0, height: 0 });
	const phone = usePhone();
	useBackFallback(onClose);
	const screen = design.screens.find((s) => s.id === trail.at(-1)) ?? design.screens[0];
	useEffect(() => {
		if (!dialog.current!.open) dialog.current!.showModal();
		// On a phone it takes the whole width, and what does not fit scrolls, as it would for real.
		const measure = () =>
			phone
				? setSpace({ width: dialog.current!.clientWidth, height: Infinity })
				: setSpace({ width: innerWidth - 32, height: innerHeight - 90 });
		measure();
		addEventListener("resize", measure);
		return () => removeEventListener("resize", measure);
	}, [phone]);
	if (!screen) return null;
	const linked = screen.elements.some((shape) => design.screens.some((s) => s.id === shape.link));
	const zoom = Math.max(0.05, Math.min(phone ? 1.25 : 1, space.width / screen.w, space.height / screen.h));
	return (
		<dialog
			ref={dialog}
			className="preview"
			aria-label={t("preview")}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
		>
			<header className="row">
				<button
					type="button"
					className="quiet square"
					aria-label={t("previousScreen")}
					disabled={trail.length < 2}
					onClick={() => setTrail(trail.slice(0, -1))}
				>
					<Icon name="back" />
				</button>
				<p className="grow">
					<span className="strong">{screen.name}</span>{" "}
					{(!phone || linked) && <span className="muted">{t(phone ? "previewTouch" : "previewHint")}</span>}
				</p>
				<button type="button" className="quiet square" aria-label={t("close")} onClick={onClose}>
					<Icon name="close" />
				</button>
			</header>
			<div className="stage" style={{ width: screen.w * zoom, height: screen.h * zoom }}>
				<div
					className="screen"
					style={{
						width: screen.w,
						height: screen.h,
						background: screen.fill || "#ffffff",
						scale: String(zoom),
					}}
				>
					{screen.elements.map((shape) => (
						<ShapeView key={shape.id} shape={shape} />
					))}
					{screen.elements.map(
						(shape) =>
							design.screens.some((s) => s.id === shape.link) && (
								<button
									key={shape.id}
									type="button"
									className="hotspot"
									aria-label={shape.text || design.screens.find((s) => s.id === shape.link)!.name}
									style={{ left: shape.x, top: shape.y, width: shape.w, height: shape.h }}
									onClick={() => setTrail([...trail, shape.link!])}
								/>
							),
					)}
				</div>
			</div>
		</dialog>
	);
}
