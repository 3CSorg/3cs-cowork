"use client";

import { type CSSProperties, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
	type Box,
	type Guide,
	SIZES,
	TRANSPARENT,
	USUAL_SIZE,
	actionsOf,
	around,
	boxOf,
	componentOf,
	copied,
	drawnPath,
	find,
	firstScreen,
	fitInto,
	inside,
	leadsTo,
	lineUp,
	look,
	loops,
	merge,
	newId,
	paint,
	palette,
	patch,
	picturesIn,
	placeNext,
	plainColor,
	rehome,
	restack,
	screenAt,
	snap,
	stretch,
	touches,
	withGroups,
	without,
	withVariant,
} from "./design.ts";
import { BarEdge } from "./bars.tsx";
import { CodeDialog } from "./code-dialog.tsx";
import { compressPicture } from "./compress.ts";
import { ago, t } from "./i18n.ts";
import { MOCKUP_ICONS } from "./icons.ts";
import { type Block, placed } from "./mockup-blocks.ts";
import { Comments, type Pinned, pinAt, useComments } from "./mockup-comments.tsx";
import { type MockupDraft, useDraft } from "./mockup-draft.ts";
import {
	AddDialog,
	type Doing,
	Layers,
	Properties,
	Prototype,
	Shared,
	describe,
	TOOLS,
	type Tool,
	ToolButton,
	labelOf,
} from "./mockup-panel.tsx";
import { PenView } from "./mockup-pen.tsx";
import { Preview } from "./mockup-play.tsx";
import { DescribeToAI, Drawing, ShapeView, pictureUrl, screenStyle } from "./mockups.tsx";
import { type Grip, type Pen, penOf, penPath, pulled, rounded, straightFrom } from "./pen.ts";
import { LIMITS } from "./shared.ts";
import type { Design, DocRevision, MockupScreen, Shape, ShapeType, Stack } from "./shared.ts";
import { copiedInto, dropped, setStack, settle, stackBox, stackOf, stacked, wholeStacks } from "./stacks.ts";
import { api, attempt, nameOf, projectPath, showToast, state } from "./store.ts";
import {
	Choices,
	ContextMenu,
	CloseOnBack,
	Dialog,
	Empty,
	Gone,
	Icon,
	type MenuItem,
	Top,
	useBack,
	usePhone,
} from "./ui.tsx";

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
/** What copying a style takes. */
const STYLE = [
	"fill",
	"fill2",
	"angle",
	"color",
	"border",
	"borderWidth",
	"radius",
	"shadow",
	"opacity",
	"size",
	"bold",
	"italic",
	"underline",
	"font",
	"lineHeight",
	"spacing",
	"align",
	"valign",
	"style",
] as const;
let copiedStyle: Partial<Shape> | null = null;

type Gesture = { fromX: number; fromY: number; moved: boolean } & (
	| { kind: "pan"; view: View }
	| { kind: "pinch"; view: View; apart: number }
	| {
			kind: "move";
			before: Design;
			ids: ReadonlySet<string>;
			single: string | null;
			copies: boolean;
			raw?: Design;
	  }
	| { kind: "resize"; before: Design; ids: ReadonlySet<string>; handle: string }
	| { kind: "rotate"; before: Design; id: string }
	| { kind: "connect"; id: string }
	| { kind: "pencil"; screen: string; points: { x: number; y: number }[] }
	| { kind: "pen"; base: Pen; grip: Grip }
	| { kind: "marquee"; keep: ReadonlySet<string>; screen: string | null }
	| { kind: "draw"; tool: Exclude<Tool, "select" | "comment" | "path" | "pen">; screen: string | null }
);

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
	const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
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
	/** The line being drawn by hand, or on its way to a screen, on the canvas. */
	const [line, setLine] = useState<{ x: number; y: number }[] | null>(null);
	const [tab, setTab] = useState<"design" | "prototype" | "comments">("design");
	const talks = useComments(id);
	const [talk, setTalk] = useState<number | null>(null);
	/** Where a comment that is being written will go. */
	const [fresh, setFresh] = useState<Pinned | null>(null);
	const openTalk = (one: number | null) => {
		setFresh(null);
		setTalk(one);
		setTab("comments");
		if (phone) setOpen("properties");
	};
	const [adding, setAdding] = useState<"all" | "icon" | "another icon" | null>(null);
	// A link can open the preview right away.
	const [previewing, setPreviewing] = useState<string | null>(() => {
		const start = new URLSearchParams(location.search).get("play");
		return draft.design.screens.some((s) => s.id === start) ? start : null;
	});
	const [asking, setAsking] = useState(false);
	const [history, setHistory] = useState<DocRevision[] | null>(null);
	const [old, setOld] = useState<{ rev: number; title: string; design: Design } | null>(null);
	const gesture = useRef<Gesture | null>(null);
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const lastTap = useRef({ id: "", at: 0 });
	const holdingSpace = useRef(false);
	const pictures = useRef<HTMLInputElement>(null);

	/** The line being made with the pen, and where the pointer is meanwhile. */
	const [pen, setPen] = useState<Pen | null>(null);
	const [aim, setAim] = useState<{ x: number; y: number } | null>(null);
	/** The screen whose code shows. */
	const [coding, setCoding] = useState<string | null>(null);

	const base = draft.design;
	const bent = useMemo(() => (pen?.shape && !pen.same ? withPen(base, pen) : base), [base, pen]);
	const design = old?.design ?? live ?? bent;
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
	const fit = (boxes?: Box[]) => {
		const all = around(boxes ?? draft.design.screens.map((screen) => boxOf({ screen })));
		if (!all || !canvas.current) return;
		const { clientWidth: width, clientHeight: height } = canvas.current;
		// Leaves room for the names above and the tools below. A phone has these outside the canvas.
		const [aside, above, below] = phone ? [32, 32, 16] : [150, 45, 40];
		const zoom = Math.max(
			MIN_ZOOM,
			Math.min(boxes ? 3 : 1, (width - aside) / all.w, (height - above - below) / all.h),
		);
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
	const setDesign: Doing["setDesign"] = (change, label) =>
		draft.change({ ...draft.design, ...change }, label);
	const erase = () => {
		draft.change(without(draft.design, picked));
		setPicked(NOTHING);
	};
	const nudge = (dx: number, dy: number) => {
		const within = shapes.length === 1 && picked.size === 1 ? stackOf(design, shapes) : undefined;
		if (within && shapes[0].id !== within.frame) {
			// In a row or a column, the arrows change places.
			const [at, size, by] = within.down ? (["y", "h", dy] as const) : (["x", "w", dx] as const);
			const line = current!.elements
				.filter((e) => e.group === within.id && e.id !== within.frame && !e.hidden)
				.sort((a, b) => a[at] - b[at]);
			const other = line[line.indexOf(shapes[0]) + Math.sign(by)];
			if (!by || !other) return;
			const to = other[at] + (other[size] - shapes[0][size]) / 2 + Math.sign(by);
			return draft.change(patch(draft.design, picked, () => ({ [at]: to })));
		}
		draft.change(
			patch(draft.design, picked, ({ x = 0, y = 0 }) => ({ x: x + dx, y: y + dy })),
			`nudge ${[...picked].join()}`,
		);
	};

	const addScreen = (box: Box): void => {
		const screen = {
			id: newId(),
			name: t("screenN", { n: draft.design.screens.length + 1 }),
			...box,
			elements: [],
		};
		draft.change({ ...draft.design, screens: [...draft.design.screens, screen] });
		pick(screen.id);
	};
	const addShapes = (screenId: string, wanted: Shape[], stacks: Stack[] = []): void => {
		// A component inside itself would never end.
		const added = wanted.filter((e) => e.type !== "instance" || !loops(draft.design, screenId, e.of!));
		if (added.length === 0) return showToast(t("noLoops"));
		const next = {
			...draft.design,
			screens: draft.design.screens.map((screen) =>
				screen.id === screenId
					? {
							...screen,
							elements: [...screen.elements, ...added],
							...(stacks.length > 0 ? { stacks: [...(screen.stacks ?? []), ...stacks] } : {}),
						}
					: screen,
			),
		};
		// What lands in a box that arranges its elements becomes one of them.
		draft.change(dropped(next, new Set(added.map((shape) => shape.id)), draft.design));
		pick(...added.map((shape) => shape.id));
	};
	const copy = () => {
		if (shapes.length + screens.length === 0) return;
		// In the order they are drawn, not the order they were picked.
		const ordered = design.screens
			.flatMap((screen) => screen.elements)
			.filter((shape) => picked.has(shape.id));
		const groups = new Set(ordered.map((shape) => shape.group));
		const stacks = design.screens.flatMap((screen) => screen.stacks ?? []).filter((s) => groups.has(s.id));
		state.clipboard = { shapes: ordered, stacks, screens, from: selected[0].screen.id };
	};
	const paste = () => {
		const { clipboard } = state;
		if (!clipboard) return;
		if (clipboard.screens.length > 0) {
			const all = around(draft.design.screens.map((screen) => boxOf({ screen })));
			const from = around(clipboard.screens.map((screen) => boxOf({ screen })))!;
			const by = all ? all.x + all.w + 80 - from.x : 0;
			const copies = copied(clipboard.screens).map((screen) => ({ ...screen, x: (screen.x ?? 0) + by }));
			draft.change({ ...draft.design, screens: [...draft.design.screens, ...copies] });
			pick(...copies.map((screen) => screen.id));
			return;
		}
		const target = current ?? draft.design.screens[0];
		if (!target) return;
		const by = target.id === clipboard.from ? 16 : 0;
		const made = copiedInto(target, clipboard.shapes, clipboard.stacks);
		const copies = made.shapes.map((shape) => ({ ...shape, x: shape.x + by, y: shape.y + by }));
		addShapes(target.id, copies, made.stacks);
		const stacks = [...clipboard.stacks, ...made.stacks];
		state.clipboard = { ...clipboard, shapes: copies, stacks, from: target.id };
	};
	/** A phone has no tool to draw with: what is added lands in the middle, ready to be moved. */
	const insert = (kind: Exclude<Tool, "select">) => {
		setOpen(null);
		if (kind === "path" || kind === "pen" || kind === "comment") return choose(kind);
		if (kind === "screen") {
			const all = around(draft.design.screens.map((screen) => boxOf({ screen })));
			const [w, h] = SIZES.phone;
			addScreen({ x: all ? all.x + all.w + 80 : 0, y: all?.y ?? 0, w, h });
			requestAnimationFrame(() => revealed.current());
			return;
		}
		const [w, h] = USUAL_SIZE[kind];
		insertShapes(w, h, (x, y) => [newShape(kind, { x, y, w, h })]);
		if (kind === "text") setOpen("properties");
	};
	/** In the middle of what is in view, or of the screen when that falls outside it. */
	const insertShapes = (w: number, h: number, make: (x: number, y: number) => Shape[]) => {
		const { clientWidth, clientHeight } = canvas.current!;
		const at = { x: (clientWidth / 2 - view.x) / view.zoom, y: (clientHeight / 2 - view.y) / view.zoom };
		const screen = current ?? screenAt(draft.design, at.x, at.y) ?? draft.design.screens[0];
		if (!screen) return showToast(t("screenFirst"));
		const within = (middle: number, size: number, room: number) =>
			Math.round(
				Math.max(0, Math.min(room - size, (middle > 0 && middle < room ? middle : room / 2) - size / 2)),
			);
		addShapes(
			screen.id,
			make(within(at.x - (screen.x ?? 0), w, screen.w), within(at.y - (screen.y ?? 0), h, screen.h)),
		);
	};
	const accent = draft.design.colors?.[0] ? "$" + draft.design.colors[0].id : "#2563eb";
	const addBlock = (block: Block) => {
		setAdding(null);
		insertShapes(block.w, block.h, (x, y) => {
			// Bars go where they belong.
			const place = { blockTopBar: 0, blockMenuBar: 0, blockTabBar: 1e6 }[block.name as "blockTopBar"];
			const height = (current ?? draft.design.screens[0])?.h ?? 0;
			return placed(block, x, place === undefined ? y : Math.min(place, height - block.h), accent);
		});
	};
	const addPictures = (files: Iterable<File>) =>
		void attempt(async () => {
			for (const file of [...files].filter((f) => f.type.startsWith("image/"))) {
				const small = await compressPicture(file);
				const { id: picture } = await api<{ id: string }>("POST", "/mockup-pictures", small);
				const only = shapes.length === 1 && shapes[0].type === "image" ? shapes[0].id : null;
				if (only) {
					draft.change(patch(draft.design, new Set([only]), () => ({ picture })));
					return;
				}
				const image = Object.assign(new Image(), { src: pictureUrl(picture) });
				await image.decode();
				// An SVG may not say its size.
				const [width, height] = [image.naturalWidth || 200, image.naturalHeight || 200];
				const by = Math.min(1, 300 / width, 300 / height);
				const [w, h] = [Math.max(1, Math.round(width * by)), Math.max(1, Math.round(height * by))];
				insertShapes(w, h, (x, y) => [{ ...newShape("image", { x, y, w, h }), picture }]);
			}
		});

	const group = (together: boolean) => {
		const name = together ? newId() : undefined;
		draft.change(patch(draft.design, new Set(shapes.map((s) => s.id)), () => ({ group: name })));
	};
	/** What is picked makes room for each other from now on, or what a lone box holds. */
	const stack = () => {
		if (shapes.length === 0 || stackOf(draft.design, shapes)) return;
		const [box] = shapes;
		const home = find(draft.design, box.id)?.screen;
		const held = (e: Shape) =>
			!e.locked && e.x >= box.x && e.y >= box.y && e.x + e.w <= box.x + box.w && e.y + e.h <= box.y + box.h;
		const ids = new Set(
			shapes.length > 1
				? shapes.map((e) => e.id)
				: home?.elements
						.slice(home.elements.indexOf(box))
						.filter(held)
						.map((e) => e.id),
		);
		const next = stacked(draft.design, ids);
		if (next === draft.design) return showToast(t("stackNeedsMore"));
		draft.change(next);
		pick(...ids);
	};
	const arrange: Doing["arrange"] = (down, gap) => {
		const items = selected.filter((found) => found.shape);
		const boxes = lineUp(items.map(boxOf), down, gap);
		const places = new Map(
			items.map(({ screen, shape }, i) => [
				shape!.id,
				{ x: boxes[i].x - (screen.x ?? 0), y: boxes[i].y - (screen.y ?? 0) },
			]),
		);
		draft.change(patch(draft.design, new Set(places.keys()), (item) => places.get(item.id)!));
	};
	/** What is picked becomes the component, beside the screens, with an instance of it in its place. */
	const makeComponent = () => {
		const home = selected[0].screen;
		const parts = home.elements.filter((e) => picked.has(e.id));
		const box = around(parts);
		const all = around(draft.design.screens.map((screen) => boxOf({ screen })));
		if (!box || !all) return;
		const n = draft.design.screens.filter((s) => s.component).length + 1;
		const component: MockupScreen = {
			id: newId(),
			name: parts[0].name || t("componentN", { n }),
			component: true,
			x: all.x + all.w + 80,
			y: home.y ?? 0,
			w: box.w,
			h: box.h,
			fill: TRANSPARENT,
			elements: parts.map((e) => ({ ...e, x: e.x - box.x, y: e.y - box.y })),
		};
		const stacks = wholeStacks(home, picked).filter((s) => parts.some((e) => e.group === s.id));
		if (stacks.length > 0) component.stacks = stacks;
		const { x, y, w, h } = box;
		const instance: Shape = { id: newId(), type: "instance", of: component.id, x, y, w, h };
		if (parts.every((e) => e.fixed)) instance.fixed = true;
		const top = parts.at(-1)!;
		draft.change({
			...draft.design,
			screens: [
				...draft.design.screens.map((screen) =>
					screen.id === home.id
						? {
								...screen,
								elements: screen.elements.flatMap((e) =>
									e === top ? [instance] : picked.has(e.id) ? [] : [e],
								),
							}
						: screen,
				),
				component,
			],
		});
		pick(instance.id);
	};
	const addVariant = () => {
		const component = screens[0];
		if (!component) return;
		const made = withVariant(draft.design, component, {
			usual: t("variantUsual"),
			hover: t("variantHover"),
			press: t("variantPress"),
			disabled: t("variantDisabled"),
			other: (n) => t("variantN", { n }),
		});
		draft.change(made.design);
		goTo(made.id);
	};
	const detach = () => {
		const [{ screen, shape }] = selected;
		const component = shape && componentOf(draft.design, shape);
		if (!shape || !component) return;
		const name = newId();
		const parts = copied(inside(shape, component)).map((e) => ({
			...e,
			x: Math.round(e.x + shape.x),
			y: Math.round(e.y + shape.y),
			w: Math.max(1, Math.round(e.w)),
			h: Math.max(1, Math.round(e.h)),
			group: name,
		}));
		// When all of it is one row or column, it still is.
		const only = component.stacks?.find((one) => component.elements.every((e) => e.group === one.id));
		const frame = parts[component.elements.findIndex((e) => e.id === only?.frame)]?.id;
		const stacks = [...(screen.stacks ?? []), ...(only ? [{ ...only, id: name, frame }] : [])];
		draft.change({
			...draft.design,
			screens: draft.design.screens.map((s) =>
				s.id === screen.id
					? {
							...s,
							...(only ? { stacks } : {}),
							elements: s.elements.flatMap((e) => (e.id === shape.id ? parts : [e])),
						}
					: s,
			),
		});
		pick(...parts.map((e) => e.id));
	};
	const copyStyle = () => {
		if (shapes[0]) copiedStyle = Object.fromEntries(STYLE.map((key) => [key, shapes[0][key]]));
	};
	const pasteStyle = () => {
		if (copiedStyle) set(copiedStyle);
	};
	const duplicate = () => {
		const kept = state.clipboard;
		copy();
		paste();
		state.clipboard = kept;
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
			const shown = new Map<string, HTMLImageElement>();
			await Promise.all(
				[...picturesIn(design, chosen)].map(async (one) => {
					const image = Object.assign(new Image(), { src: pictureUrl(one) });
					// One that cannot be read is left out.
					if (
						await image.decode().then(
							() => true,
							() => false,
						)
					)
						shown.set(one, image);
				}),
			);
			const drawing = paint(design, chosen, shown, MOCKUP_ICONS);
			const picture = await new Promise<Blob | null>((resolve) => drawing.toBlob(resolve));
			if (!picture) throw new Error("The picture is too large.");
			const link = document.createElement("a");
			link.href = URL.createObjectURL(picture);
			link.download = name.replace(/[\\/:*?"<>|]/g, "-") + ".png";
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 1000);
		});

	/** Shows a screen or component, picked. */
	const goTo = (id: string, near = false) => {
		const found = find(draft.design, id);
		if (!found) return;
		pick(id);
		// An element is shown with its screen around it.
		fit([boxOf(near ? { screen: found.screen } : found)]);
	};

	// ---------- the pen ----------

	const choose = (next: Tool) => {
		if (pen) finishPen(pen);
		setTool(next);
	};
	const finishPen = (done: Pen) => {
		setPen(null);
		setAim(null);
		setTool("select");
		if (done.shape) {
			if (!done.same) draft.change(withPen(draft.design, done));
			return pick(done.shape);
		}
		const screen = draft.design.screens.find((s) => s.id === done.screen);
		const made = penPath(done.points, done.closed);
		if (!screen || !made) return;
		const place = { x: made.x - (screen.x ?? 0), y: made.y - (screen.y ?? 0) };
		addShapes(screen.id, [{ ...made, ...place, id: newId(), type: "path", borderWidth: 2 }]);
	};
	const undoPoint = () => {
		if (!pen || pen.shape || pen.points.length < 2) return setPen(null);
		setPen({ ...pen, points: pen.points.slice(0, -1) });
	};
	const penDown = (event: PointerEvent, start: { fromX: number; fromY: number; moved: boolean }) => {
		const place = toCanvas(event.clientX, event.clientY);
		const last = pen?.points.at(-1);
		const at =
			event.shiftKey && last
				? straightFrom(last, place.x, place.y)
				: { x: Math.round(place.x), y: Math.round(place.y) };
		const hit = (event.target as Element).closest<SVGElement>("[data-pen]")?.dataset.pen ?? "";
		const [part, n] = [hit.split(" ")[0] as Grip["part"], Number(hit.split(" ")[1])];
		const twice = lastTap.current.id === "pen " + hit && event.timeStamp - lastTap.current.at < 400;
		lastTap.current = { id: "pen " + hit, at: event.timeStamp };
		const hold = (base: Pen, grip: Grip) => {
			setPen(base);
			setAim(null);
			gesture.current = { ...start, kind: "pen", base, grip };
		};
		if (!pen) {
			const under = screenAt(draft.design, at.x, at.y);
			if (!under) return showToast(t("drawOnScreen"));
			return hold({ screen: under.id, points: [at], closed: false }, { part: "new", index: 0 });
		}
		const count = pen.points.length;
		if (pen.shape) {
			if (!hit) return finishPen(pen);
			if (part === "point" && event.altKey) {
				if (count > 2) setPen({ ...pen, same: false, points: pen.points.filter((_, i) => i !== n) });
				return;
			}
			if (part === "point" && twice) return setPen(rounded(pen, n));
			return hold(pen, { part, index: n });
		}
		if (hit === "point 0" && count > 1) return hold({ ...pen, closed: true }, { part: "close", index: 0 });
		// The last point again, as with a double click, ends the line.
		if (hit === `point ${count - 1}`) return count > 1 ? finishPen(pen) : undefined;
		hold({ ...pen, points: [...pen.points, at] }, { part: "new", index: count });
	};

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
			// The first finger was not there to add a point.
			const held = gesture.current;
			if (held?.kind === "pen" && held.grip.part === "new") {
				const points = held.base.points.slice(0, -1);
				setPen(points.length > 0 ? { ...held.base, points } : null);
			}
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
		if (pen || tool === "pen") return penDown(event, start);
		const at = toCanvas(event.clientX, event.clientY);
		const under = screenAt(draft.design, at.x, at.y);
		const pin = (event.target as HTMLElement).closest<HTMLElement>("[data-pin]")?.dataset.pin;
		if (pin) return openTalk(Number(pin));
		if (tool === "comment") {
			if (!under) return showToast(t("commentOnScreen"));
			// What a comment is on takes it along when it moves.
			const on = (event.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id ?? under.id;
			const box = boxOf(find(draft.design, on)!);
			setTool("select");
			openTalk(null);
			setFresh({ target: on, x: Math.round(at.x - box.x), y: Math.round(at.y - box.y) });
			return;
		}
		if (tool !== "select") {
			if (tool !== "screen" && !under) {
				showToast(t("drawOnScreen"));
				return;
			}
			gesture.current =
				tool === "path"
					? { ...start, kind: "pencil", screen: under!.id, points: [at] }
					: { ...start, kind: "draw", tool, screen: under?.id ?? null };
			return;
		}
		const target = event.target as HTMLElement;
		const handle = target.dataset.handle;
		if (handle) {
			const before = draft.design;
			gesture.current =
				handle === "connect"
					? { ...start, kind: "connect", id: [...picked][0] }
					: handle === "rotate"
						? { ...start, kind: "rotate", before, id: [...picked][0] }
						: { ...start, kind: "resize", before, ids: picked, handle };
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
		const double = find(draft.design, hit)?.shape;
		if (twice && double) {
			event.preventDefault(); // Keeps the focus for the text field.
			const wasAlone = picked.size === 1;
			pick(hit);
			// The first time goes into its group.
			if (double.group && !wasAlone) return void (lastTap.current.at = 0);
			if (double.type === "instance") return goTo(double.of!);
			if (double.type === "image") return pictures.current!.click();
			if (double.type === "icon") return setAdding("another icon");
			if (double.type === "path") {
				const line = penOf(find(draft.design, hit)!.screen, double);
				if (line) setPicked(NOTHING);
				return setPen(line);
			}
			// On a phone, the keyboard would cover it.
			if (phone) setOpen("properties");
			else setWriting(hit);
			return;
		}
		// With Ctrl, only this one out of its group.
		const one = event.ctrlKey || event.metaKey ? new Set([hit]) : withGroups(draft.design, [hit]);
		if (event.shiftKey) {
			const next = new Set(picked);
			for (const id of one)
				if (picked.has(hit)) next.delete(id);
				else next.add(id);
			setPicked(next);
			return;
		}
		const ids = picked.has(hit) ? picked : one;
		setPicked(ids);
		gesture.current = {
			...start,
			kind: "move",
			before: draft.design,
			ids,
			single: ids.size > 1 ? hit : null,
			copies: event.altKey,
		};
	};

	const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
		if (!pointers.current.has(event.pointerId)) {
			if (pen && !pen.shape && event.pointerType !== "touch") {
				const at = toCanvas(event.clientX, event.clientY);
				setAim(event.shiftKey ? straightFrom(pen.points.at(-1)!, at.x, at.y) : at);
			}
			return;
		}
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
					screen.elements
						.filter((e) => !e.locked && !e.hidden && touches(area, boxOf({ screen, shape: e })))
						.map((shape) => shape.id),
				);
				setPicked(withGroups(draft.design, [...now.keep, ...inside]));
				break;
			}
			case "draw":
				setMarquee(area);
				break;
			case "pen": {
				const at = toCanvas(event.clientX, event.clientY);
				const { points } = now.base;
				const { part, index } = now.grip;
				const near = part === "point" ? (points[index - 1] ?? points[index + 1]) : points[index];
				const to = event.shiftKey && near ? straightFrom(near, at.x, at.y) : at;
				setPen(pulled(now.base, now.grip, Math.round(to.x), Math.round(to.y), event.altKey));
				break;
			}
			case "pencil":
				now.points.push(toCanvas(event.clientX, event.clientY));
				setLine([...now.points]);
				break;
			case "connect":
				setLine([from, toCanvas(event.clientX, event.clientY)]);
				break;
			case "rotate": {
				const found = find(now.before, now.id);
				if (!found) break;
				const box = boxOf(found);
				const to = toCanvas(event.clientX, event.clientY);
				const angle = (Math.atan2(to.y - box.y - box.h / 2, to.x - box.x - box.w / 2) * 180) / Math.PI + 90;
				const step = event.shiftKey ? 15 : 1;
				const rotate = ((Math.round(angle / step) * step + 540) % 360) - 180;
				setLive(patch(now.before, new Set([now.id]), () => ({ rotate: rotate || undefined })));
				break;
			}
			case "resize": {
				const items = [...now.ids].flatMap((one) => find(now.before, one) ?? []);
				const box = around(items.map(boxOf));
				if (!box) break;
				const rotate = items.length === 1 ? items[0].shape?.rotate : 0;
				const next = stretch(box, now.handle, dx, dy, { ratio: event.shiftKey, rotate });
				const boxes = new Map(
					items.map((found) => {
						const placed = fitInto(boxOf(found), box, next);
						const { x = 0, y = 0 } = found.shape ? found.screen : {};
						return [found.shape?.id ?? found.screen.id, { ...placed, x: placed.x - x, y: placed.y - y }];
					}),
				);
				setLive(
					settle(
						patch(now.before, now.ids, (item) => boxes.get(item.id)!),
						now.before,
					),
				);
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
				const near = event.ctrlKey || event.metaKey ? [] : others; // Ctrl moves freely.
				// Shift keeps it on one line.
				const [ax, ay] = !event.shiftKey ? [dx, dy] : Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
				const line = snap({ ...box, x: box.x + ax, y: box.y + ay }, near, 6 / view.zoom);
				setGuides(line.guides);
				now.raw = moved(now.before, now.ids, ax + line.dx, ay + line.dy);
				setLive(now.copies ? now.raw : makingRoom(now.raw, now.ids, now.before));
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
		setLine(null);
		if (event.type === "pointercancel") return;
		if (now.kind === "pen") {
			if (now.grip.part === "close" && pen) finishPen(pen);
			return;
		}
		if (now.kind === "connect") {
			const at = toCanvas(event.clientX, event.clientY);
			const to = now.moved && screenAt(draft.design, at.x, at.y);
			const from = find(draft.design, now.id);
			if (!to || !from || to === from.screen || to.component) return;
			const item = from.shape ?? from.screen;
			draft.change(
				patch(draft.design, new Set([now.id]), () => ({
					actions: [...actionsOf(item), { do: "open", to: to.id }],
					link: undefined,
				})),
			);
			return;
		}
		if (now.kind === "pencil") {
			setTool("select");
			const screen = draft.design.screens.find((s) => s.id === now.screen);
			const drawn = drawnPath(now.points);
			if (!screen || !drawn) return;
			const place = { x: drawn.x - (screen.x ?? 0), y: drawn.y - (screen.y ?? 0) };
			return addShapes(screen.id, [{ ...drawn, ...place, id: newId(), type: "path", borderWidth: 3 }]);
		}
		if (now.kind === "move" && now.moved && live && now.copies) {
			// The originals stay, and copies land where they were dragged.
			const moving = live.screens.flatMap((screen) =>
				screen.elements.filter((e) => now.ids.has(e.id)).map((e) => ({ screen, shape: e })),
			);
			if (moving.length === 0) return;
			const target = screenAt(live, ...middleOf(around(moving.map(boxOf))!)) ?? moving[0].screen;
			const all = new Set(moving.map((found) => found.shape.group));
			const stacks = live.screens.flatMap((s) => s.stacks ?? []).filter((s) => all.has(s.id));
			const into = draft.design.screens.find((s) => s.id === target.id) ?? target;
			const made = copiedInto(
				into,
				moving.map((found) => found.shape),
				stacks,
			);
			const copies = made.shapes.map((shape, i) => {
				const copy = {
					...shape,
					x: shape.x + (moving[i].screen.x ?? 0) - (target.x ?? 0),
					y: shape.y + (moving[i].screen.y ?? 0) - (target.y ?? 0),
				};
				// A copy taken out of its row or column is not in it.
				const there = into.stacks?.find((s) => s.id === copy.group);
				const area = there && stackBox(into, there);
				if (area && !touches(area, boxOf({ screen: into, shape: copy }))) delete copy.group;
				return copy;
			});
			return addShapes(target.id, copies, made.stacks);
		}
		if ((now.kind === "move" || now.kind === "resize" || now.kind === "rotate") && now.moved && live) {
			const after =
				now.kind === "move" ? dropped(rehome(now.raw ?? live, now.ids), now.ids, now.before) : live;
			// Someone else may have saved meanwhile.
			draft.change(merge(now.before, after, draft.design));
		} else if (now.kind === "move" && !now.moved && now.single) {
			setPicked(withGroups(draft.design, [now.single]));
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
		if (target.closest("input, textarea, select, dialog") || previewing || asking || adding || old) return;
		const command = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		const step = event.shiftKey ? 10 : 1;
		const act = (action: () => void) => {
			event.preventDefault();
			action();
		};
		if (event.key === " " && !target.closest("button, a")) return act(() => (holdingSpace.current = true));
		if (pen) {
			if (event.key === "Enter" || event.key === "Escape") return act(() => finishPen(pen));
			if (event.key === "Backspace" || event.key === "Delete" || (command && key === "z"))
				return act(undoPoint);
			if (command) return;
		}
		if (command) {
			if (event.altKey && event.code === "KeyC") return act(copyStyle);
			if (event.altKey && event.code === "KeyV") return act(pasteStyle);
			if (event.altKey) return;
			if (key === "g" && shapes.length > 0) return act(() => group(!event.shiftKey));
			if (key === "z") return act(() => (event.shiftKey ? draft.redo() : draft.undo()));
			if (key === "y") return act(() => draft.redo());
			if (key === "d") return act(duplicate);
			if (key === "a" && current) return act(() => pick(...current.elements.map((shape) => shape.id)));
			if (key === "c" && !getSelection()?.toString()) return copy();
			if (key === "x" && picked.size > 0) {
				copy();
				return act(erase);
			}
			if (key === "0") return act(() => fit());
			return;
		}
		if (event.altKey) return;
		if (event.shiftKey && event.code === "Digit1") return act(() => fit());
		if (event.shiftKey && event.code === "Digit2" && picked.size > 0) {
			return act(() => fit(selected.map(boxOf)));
		}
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
			if (
				event.key === "Enter" &&
				shapes.length === 1 &&
				shapes[0].type !== "instance" &&
				!target.closest("button, a")
			) {
				return act(() => setWriting(shapes[0].id));
			}
			if (key === "]") return act(() => draft.change(restack(draft.design, picked, true)));
			if (key === "[") return act(() => draft.change(restack(draft.design, picked, false)));
		}
		if (key === "a" && event.shiftKey && shapes.length > 0) return act(stack);
		if (key === "a") return act(() => setAdding("all"));
		const chosen = TOOLS.find((item) => item.key === key);
		if (chosen) choose(chosen.tool);
	};
	const pasted = (event: ClipboardEvent) => {
		const target = event.target as HTMLElement;
		if (target.closest("input, textarea, select, dialog") || previewing || asking || adding || old) return;
		const files = [...(event.clipboardData?.files ?? [])];
		if (files.some((f) => f.type.startsWith("image/"))) addPictures(files);
		else paste();
		event.preventDefault();
	};
	const onPaste = useRef(pasted);
	onPaste.current = pasted;
	const onKey = useRef(keyDown);
	onKey.current = keyDown;
	useEffect(() => {
		const down = (event: KeyboardEvent) => onKey.current(event);
		const release = (event: Event) => {
			if (event.type === "blur" || (event as KeyboardEvent).key === " ") holdingSpace.current = false;
		};
		const put = (event: ClipboardEvent) => onPaste.current(event);
		addEventListener("keydown", down);
		addEventListener("paste", put);
		addEventListener("keyup", release);
		addEventListener("blur", release);
		return () => {
			removeEventListener("keydown", down);
			removeEventListener("paste", put);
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
	const world = useMemo(() => ({ design }), [design]);
	const handles = (box: { width: number; height: number }, turns: boolean) =>
		!writing &&
		!old &&
		!pen &&
		(tab === "prototype" ? (
			selected.length === 1 && <i className="connect" data-handle="connect" />
		) : (
			<>
				{(phone ? handlesForTouch : handlesFor)(box).map((handle) => (
					<i key={handle} className={handle} data-handle={handle} />
				))}
				{turns && <i className="turn" data-handle="rotate" />}
			</>
		));
	/** From everything that opens a screen, to that screen. */
	const wires =
		tab === "prototype" &&
		design.screens.flatMap((screen) =>
			[undefined, ...screen.elements].flatMap((shape) =>
				actionsOf(shape ?? screen).flatMap((action, i) => {
					const to = design.screens.find((s) => s.id === leadsTo(action));
					if (!to || to === screen) return [];
					const [a, b] = [place(boxOf({ screen, shape })), place(boxOf({ screen: to }))];
					const right = b.left + b.width / 2 > a.left + a.width / 2;
					const [x1, y1] = [right ? a.left + a.width : a.left, a.top + a.height / 2];
					const [x2, y2] = [right ? b.left - 6 : b.left + b.width + 6, b.top + Math.min(b.height / 2, 60)];
					const bend = Math.max(30, Math.abs(x2 - x1) / 2) * (right ? 1 : -1);
					const side = right ? -7 : 7;
					const id = shape?.id ?? screen.id;
					return (
						<g key={`${id} ${i}`} className={picked.has(id) ? "picked" : ""}>
							<path d={`M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`} />
							<path d={`M${x2 + side} ${y2 - 5}L${x2} ${y2}L${x2 + side} ${y2 + 5}`} />
							<circle cx={x1} cy={y1} r={3} />
						</g>
					);
				}),
			),
		);
	/** Marks everything that does something. */
	const marks =
		tab === "prototype" &&
		!live &&
		design.screens.flatMap((screen) =>
			screen.elements.flatMap((shape) => {
				const actions = [...actionsOf(shape), ...(componentOf(design, shape)?.actions ?? [])];
				if (actions.length === 0 || shape.hidden) return [];
				const box = place(boxOf({ screen, shape }));
				return (
					<div
						key={shape.id}
						className="acts"
						style={{ ...box, rotate: `${shape.rotate ?? 0}deg` }}
						aria-hidden="true"
					>
						{box.width > 60 && !leadsTo(actions[0]) && <span>{describe(design, actions[0])}</span>}
					</div>
				);
			}),
		);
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
		setPen(null);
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
	const waiting = talks.filter(({ first }) => !first.resolved).length;
	const doing: Doing = {
		set,
		setDesign,
		align,
		arrange,
		stack,
		setStack: (id, change) => draft.change(setStack(draft.design, id, change), `stack ${id}`),
		restack: (up) => draft.change(restack(draft.design, picked, up)),
		duplicate,
		erase,
		group,
		makeComponent,
		addVariant,
		showCode: setCoding,
		detach,
		choosePicture: () => pictures.current!.click(),
		chooseIcon: () => setAdding("another icon"),
		goTo,
		play: setPreviewing,
	};
	const about = { design, shapes, screens, doing };
	const properties = (
		<>
			<div className="row panel-head">
				<div className="segmented grow" role="group">
					{(["design", "prototype", "comments"] as const).map((name) => (
						<button
							key={name}
							type="button"
							aria-pressed={tab === name}
							aria-label={name === "comments" ? `${t(name)} (${waiting})` : undefined}
							title={t(name)}
							onClick={() => setTab(name)}
						>
							{name === "comments" ? (
								<>
									<Icon name="chat" /> {waiting > 0 && waiting}
								</>
							) : (
								t(name)
							)}
						</button>
					))}
				</div>
				{phone && <ToolButton icon="close" label="close" onClick={() => setOpen(null)} />}
			</div>
			{selected.length > 0 && tab !== "comments" && (
				<div className="row picked-name">
					<h2 className="grow">
						{selected.length === 1
							? labelOf(shapes[0]?.type ?? "screen")
							: t("selectedCount", { n: selected.length })}
					</h2>
					{tab === "design" && shapes.length > 0 && (
						<>
							<ToolButton icon="send" label="forward" onClick={() => doing.restack(true)} />
							<span className="flip">
								<ToolButton icon="send" label="backward" onClick={() => doing.restack(false)} />
							</span>
						</>
					)}
				</div>
			)}
			{tab === "comments" ? (
				<Comments
					id={id}
					design={design}
					talks={talks}
					open={talk}
					onOpen={openTalk}
					fresh={fresh}
					onDone={() => setFresh(null)}
				/>
			) : tab === "prototype" ? (
				<Prototype key={[...picked].join()} {...about} pick={(id) => goTo(id, true)} />
			) : (
				selected.length > 0 && <Properties key={[...picked].join()} {...about} />
			)}
		</>
	);
	const layers = (chosen: (id: string, add: boolean) => void) => (
		<Layers
			design={design}
			picked={picked}
			current={current}
			pick={chosen}
			change={(id, change) =>
				draft.change(
					patch(draft.design, new Set([id]), () => change),
					`layer ${id}`,
				)
			}
			move={(id, other, above) => draft.change(placeNext(draft.design, id, other, above))}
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
			<input
				ref={pictures}
				type="file"
				accept="image/*"
				hidden
				onChange={(event) => {
					addPictures([...(event.currentTarget.files ?? [])]);
					event.currentTarget.value = "";
				}}
			/>
			{adding && (
				<AddDialog
					design={design}
					accent={accent}
					icons={adding !== "all"}
					onClose={() => setAdding(null)}
					onBlock={addBlock}
					onComponent={(of) => {
						setAdding(null);
						const { w, h } = of;
						insertShapes(w, h, (x, y) => [{ id: newId(), type: "instance", of: of.id, x, y, w, h }]);
					}}
					onIcon={(icon) => {
						setAdding(null);
						if (adding === "another icon") return set({ icon });
						insertShapes(24, 24, (x, y) => [{ ...newShape("icon", { x, y, w: 24, h: 24 }), icon }]);
					}}
				/>
			)}
			{coding && design.screens.length > 0 && (
				<CodeDialog
					design={design}
					screen={design.screens.find((s) => s.id === coding) ?? firstScreen(design)}
					onClose={() => setCoding(null)}
				/>
			)}
			{asking && (
				<DescribeToAI
					title={t("changeWithAI")}
					label={t("describeChange")}
					draft={(what) =>
						current && picked.size > 0
							? t("changeScreenDraft", { id, screen: current.id, what })
							: t("changeDraft", { id, what })
					}
					onClose={() => setAsking(false)}
				/>
			)}
		</>
	);
	const board = (
		<div
			ref={canvas}
			className={`canvas ${tool === "select" && (!pen || pen.shape) ? "" : "drawing"} ${live ? "dragging" : ""}`}
			onPointerDown={pointerDown}
			onPointerMove={pointerMove}
			onPointerUp={pointerUp}
			onPointerCancel={pointerUp}
			onDragOver={(event) => event.preventDefault()}
			onDrop={(event) => {
				event.preventDefault();
				if (!old) addPictures([...event.dataTransfer.files]);
			}}
		>
			<Drawing value={world}>
				<div
					className="world"
					style={{
						...palette(design.colors),
						transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
					}}
				>
					{design.screens.map((screen) => (
						<div
							key={screen.id}
							className={`screen ${screen.component ? "component" : ""}`}
							style={{ ...screenStyle(design, screen), left: screen.x ?? 0, top: screen.y ?? 0 }}
						>
							{screen.elements.map((shape) => (
								<ShapeView key={shape.id} shape={shape} hideText={shape.id === writing} />
							))}
						</div>
					))}
				</div>
			</Drawing>
			{(tab === "prototype" || line) && !old && (
				<svg className="wires" aria-hidden="true">
					{tab === "prototype" && !live && wires}
					{line && (
						<path
							className={gesture.current?.kind === "pencil" ? "pencil" : "new"}
							d={line
								.map((p, i) => `${i ? "L" : "M"}${view.x + p.x * view.zoom} ${view.y + p.y * view.zoom}`)
								.join("")}
						/>
					)}
				</svg>
			)}
			{design.screens.map((screen) => {
				const { left, top, width } = place(boxOf({ screen }));
				return (
					<span
						key={screen.id}
						className={`screen-name ${picked.has(screen.id) ? "picked" : ""} ${screen.component ? "component" : ""}`}
						data-id={screen.id}
						style={{ left, top, maxWidth: Math.max(40, width) }}
					>
						{design.start === screen.id && "▶ "}
						{screen.name}
					</span>
				);
			})}
			{!old && marks}
			{!old &&
				tab === "comments" &&
				[
					...talks.filter(({ first }) => !first.resolved || first.id === talk).map(({ first }) => first),
					...(fresh ? [{ ...fresh, id: 0 }] : []),
				].map((pinned) => {
					const at = pinAt(design, pinned);
					return (
						at && (
							<button
								key={pinned.id}
								type="button"
								className={`pin ${pinned.id === (talk ?? 0) ? "open" : ""}`}
								data-pin={pinned.id || undefined}
								aria-label={t("comments")}
								style={{ left: place(at).left, top: place(at).top }}
								onClick={() => pinned.id && openTalk(pinned.id)}
							>
								<Icon name="chat" />
							</button>
						)
					);
				})}
			{selected.map((found) => (
				<div
					key={found.shape?.id ?? found.screen.id}
					className="outline"
					style={{ ...place(boxOf(found)), rotate: `${found.shape?.rotate ?? 0}deg` }}
					aria-hidden="true"
				>
					{selected.length === 1 && handles(place(boxOf(found)), !!found.shape && !phone)}
				</div>
			))}
			{selected.length > 1 && screens.length === 0 && (
				<div className="outline all" style={place(around(selected.map(boxOf))!)} aria-hidden="true">
					{handles(place(around(selected.map(boxOf))!), false)}
				</div>
			)}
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
			{pen && <PenView pen={pen} aim={aim} at={(x, y) => [view.x + x * view.zoom, view.y + y * view.zoom]} />}
			{written?.shape && !old && (
				<WriteOn
					key={writing}
					shape={written.shape}
					style={{ ...place(boxOf(written)), rotate: `${written.shape.rotate ?? 0}deg` }}
					zoom={view.zoom}
					colors={design.colors}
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

	const drawing = (
		<>
			{board}
			{(pen || tool === "pen") && !old && (
				<div className="pen-bar" role="status">
					<span>{t(pen?.shape ? "penEditHint" : "penHint")}</span>
					<button
						type="button"
						className="primary small"
						onClick={() => (pen ? finishPen(pen) : choose("select"))}
					>
						{t("penDone")}
					</button>
				</div>
			)}
		</>
	);
	const showCode = () => setCoding((picked.size > 0 && current ? current : firstScreen(design)).id);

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
		more.unshift({
			icon: "flow",
			label: t(tab === "prototype" ? "leavePrototype" : "showPrototype"),
			hint: t("showPrototypeHint"),
			action: () => {
				setTab(tab === "prototype" ? "design" : "prototype");
				close();
				fit();
			},
		});
		more.unshift({ icon: "chat", label: t("comments"), action: () => openTalk(null) });
		if (design.screens.length > 0)
			more.splice(4, 0, {
				icon: "down",
				label: t("downloadPng"),
				action: () => {
					close();
					download();
				},
			});
		if (design.screens.length > 0)
			more.splice(5, 0, {
				icon: "code",
				label: t("screenCode"),
				action: () => {
					close();
					showCode();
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
						onClick={() =>
							setPreviewing(
								(picked.size > 0 && current && !current.component ? current : firstScreen(design)).id,
							)
						}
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
									<Shared design={design} setDesign={setDesign} />
									{layers((one) => {
										pick(one);
										setOpen("properties");
									})}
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
						{dock("undo", t("undo"), pen ? undoPoint : () => draft.undo(), !!pen || draft.canUndo)}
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
								{dock("fit", t("fitShort"), () => fit())}
							</>
						)}
					</div>
				)}
				{open === "add" && (
					<Choices
						title={t("add")}
						onClose={close}
						items={[
							{
								icon: "blocks",
								label: t("insert"),
								hint: t("insertHint"),
								action: () => {
									close();
									setAdding("all");
								},
							},
							...TOOLS.flatMap(({ tool, icon, label }) =>
								tool === "select" ? [] : { icon, label: t(label), action: () => insert(tool) },
							),
						]}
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
					disabled={(!draft.canUndo && !pen) || old !== null}
					onClick={() => (pen ? undoPoint() : draft.undo())}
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
					className="row"
					aria-pressed={tab === "prototype"}
					title={t("showPrototypeHint")}
					onClick={() => setTab(tab === "prototype" ? "design" : "prototype")}
				>
					<Icon name="flow" />
					{t("prototype")}
				</button>
				<button
					type="button"
					className="quiet square"
					aria-label={t("moreActions")}
					title={t("moreActions")}
					aria-haspopup="menu"
					onClick={(event) => {
						const { left, bottom } = event.currentTarget.getBoundingClientRect();
						setMenuAt({ x: left, y: bottom + 6 });
					}}
				>
					<Icon name="dots" />
				</button>
				<button type="button" onClick={() => setAsking(true)}>
					{t("changeWithAI")}
				</button>
				<button
					type="button"
					className="primary row"
					disabled={design.screens.length === 0}
					onClick={() =>
						setPreviewing(
							(picked.size > 0 && current && !current.component ? current : firstScreen(design)).id,
						)
					}
				>
					<Icon name="play" />
					{t("preview")}
				</button>
			</header>
			{menuAt && (
				<ContextMenu
					{...menuAt}
					onClose={() => setMenuAt(null)}
					items={[
						...(design.screens.length > 0
							? [
									{ icon: "download" as const, label: t("downloadPng"), action: download },
									{ icon: "code" as const, label: t("screenCode"), action: showCode },
								]
							: []),
						{
							icon: "box",
							label: t(mockup.archived ? "unarchive" : "archive"),
							action: () =>
								void attempt(async () => {
									await archive(!mockup.archived);
									router.push(projectPath("/mockups"));
								}),
						},
					]}
				/>
			)}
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
								onClick={() => choose(item.tool)}
							>
								<Icon name={item.icon} />
							</button>
						))}
						<button
							type="button"
							className="quiet square"
							aria-label={t("insert")}
							title={`${t("insert")} (A)`}
							onClick={() => setAdding("all")}
						>
							<Icon name="blocks" />
						</button>
					</div>
				)}
				<div className="zoom">
					<ToolButton icon="minus" label="zoomOut" onClick={() => zoomBy(1 / 1.25)} />
					<span>{Math.round(view.zoom * 100)}%</span>
					<ToolButton icon="plus" label="zoomIn" onClick={() => zoomBy(1.25)} />
					<ToolButton icon="fit" label="zoomFit" onClick={() => fit()} />
				</div>
				<BarEdge name="panel" canFold={!history} />
				{history ? (
					<aside className="history" aria-label={t("history")}>
						{versions(() => {})}
					</aside>
				) : (
					<aside
						className={`panel ${picked.size > 0 || tab !== "design" ? "" : "idle"}`}
						aria-label={t("properties")}
					>
						{properties}
						{tab === "design" && selected.length === 0 && <Shared design={design} setDesign={setDesign} />}
						{layers((one, add) => setPicked(add ? new Set([...picked, one]) : new Set([one])))}
					</aside>
				)}
			</div>
			{dialogs}
		</div>
	);
}

/** With what the pen did to an element. */
function withPen(design: Design, pen: Pen): Design {
	const screen = design.screens.find((s) => s.id === pen.screen);
	const made = penPath(pen.points, pen.closed);
	if (!screen || !made || !pen.shape) return design;
	const place = { x: made.x - (screen.x ?? 0), y: made.y - (screen.y ?? 0), rotate: undefined };
	return patch(design, new Set([pen.shape]), () => ({ ...made, ...place }));
}

/** While something is dragged, its row or column already shows where it would land. */
function makingRoom(raw: Design, ids: ReadonlySet<string>, before: Design): Design {
	if (!raw.screens.some((screen) => screen.stacks)) return raw;
	const places = new Map(raw.screens.flatMap((s) => [s, ...s.elements]).map((e) => [e.id, e]));
	return patch(settle(dropped(raw, ids, before), before), ids, ({ id }) => {
		const { x, y } = places.get(id)!;
		return { x, y };
	});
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

const middleOf = ({ x, y, w, h }: Box): [number, number] => [x + w / 2, y + h / 2];

/** Typing right on the canvas. */
function WriteOn(props: {
	shape: Shape;
	style: CSSProperties;
	zoom: number;
	colors: Design["colors"];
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
				color: plainColor(css.color, props.colors),
				textAlign: css.align,
				fontSize: css.size * props.zoom,
				fontWeight: css.bold ? 650 : 400,
				fontFamily: css.font,
				fontStyle: props.shape.italic ? "italic" : undefined,
				lineHeight: css.lineHeight,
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
