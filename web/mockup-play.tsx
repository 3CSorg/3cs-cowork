"use client";

import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { type Box, MAX_DEPTH, actionsOf, css, inside, look } from "./design.ts";
import { t } from "./i18n.ts";
import { Drawing, ShapeView, screenStyle } from "./mockups.tsx";
import type { Action, Design, MockupScreen, Shape } from "./shared.ts";
import { projectPath, showToast } from "./store.ts";
import { Icon, useBackFallback, usePhone } from "./ui.tsx";

/** Trying a mockup, as the real thing would work. */

type Motion = NonNullable<Action["motion"]>;

/** A screen on the way we came, with what is open over it. */
interface Visit {
	key: number;
	screen: string;
	overlays: Overlay[];
	/** How it came in, to leave the same way. */
	motion: Motion;
	ms: number;
	scroll: number;
}

interface Overlay {
	key: number;
	screen: string;
	at: NonNullable<Action["at"]>;
	/** What it opened from, in the part of the screen that shows. */
	from?: Box;
	motion: Motion;
	ms: number;
	/** It goes away with the pointer, so it does not cover the rest. */
	light: boolean;
}

/** Something drawn, inside instances too. */
interface Part {
	path: string;
	shape: Shape;
	box: Box;
	stays: Stays;
	actions: Action[];
	/** The instance a change applies to. */
	instance?: string;
}

/** The side of what shows that an element keeps its place from, while its screen scrolls. */
type Stays = "top" | "bottom" | "";
const staysAt = (shape: Shape, screen: MockupScreen): Stays =>
	!shape.fixed ? "" : shape.y + shape.h / 2 > screen.h / 2 ? "bottom" : "top";

const OPPOSITE: Partial<Record<Motion, Motion>> = { left: "right", right: "left", up: "down", down: "up" };
const EASE = "cubic-bezier(0.3, 0, 0.1, 1)";
const MAX_PARTS = 5000;

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function partsOf(design: Design, screen: MockupScreen, swaps: ReadonlyMap<string, string>): Part[] {
	const all: Part[] = [];
	const add = (
		shapes: Shape[],
		within: string,
		x: number,
		y: number,
		stays: Stays | null,
		instance?: string,
	) => {
		for (const shape of shapes) {
			if (shape.hidden || all.length >= MAX_PARTS) continue;
			const path = `${within}/${shape.id}`;
			const box = { x: x + shape.x, y: y + shape.y, w: shape.w, h: shape.h };
			const part: Part = {
				path,
				shape,
				box,
				stays: stays ?? staysAt(shape, screen),
				actions: actionsOf(shape),
			};
			if (shape.type === "instance") part.instance = path;
			else if (instance) part.instance = instance;
			all.push(part);
			if (shape.type !== "instance") continue;
			const component = design.screens.find((s) => s.component && s.id === (swaps.get(path) ?? shape.of));
			if (!component || path.split("/").length > MAX_DEPTH + 1) continue;
			part.actions = [...part.actions, ...actionsOf(component)];
			add(inside(shape, component), path, box.x, box.y, part.stays, path);
		}
	};
	add(screen.elements, screen.id, 0, 0, null);
	return all;
}

// ---------- motion ----------

/** What moves smoothly from one look to another. */
const SMOOTH = [
	"left",
	"top",
	"width",
	"height",
	"opacity",
	"rotate",
	"backgroundColor",
	"color",
	"borderRadius",
	"boxShadow",
	"fontSize",
	"padding",
] as const;

interface Pose {
	match: string;
	kind: string;
	style: Record<string, string>;
}

const drawn = (root: Element) => [...root.querySelectorAll<HTMLElement>("[data-match]")];

function poseOf(element: HTMLElement, scrolled = 0): Pose {
	const now = getComputedStyle(element);
	const style = Object.fromEntries(SMOOTH.map((name) => [name, now[name]]));
	// The screen it is on may have scrolled.
	if (scrolled) style.top = `${parseFloat(style.top) - scrolled}px`;
	return { match: element.dataset.match!, kind: element.classList[1], style };
}

/** Elements start as their pair was, and those without one appear. */
function smart(
	before: Pose[],
	after: HTMLElement[],
	timing: KeyframeAnimationOptions,
	loose = false,
): Animation[] {
	const left = [...before];
	const take = (test: (pose: Pose) => boolean) => {
		const at = left.findIndex(test);
		return at < 0 ? undefined : left.splice(at, 1)[0];
	};
	const pairs = after.map((element) => take((pose) => pose.match === element.dataset.match));
	return after.map((element, i) => {
		// Two states of one component rarely have the same texts, but they have the same kinds of elements.
		const from = pairs[i] ?? (loose ? take((pose) => pose.kind === element.classList[1]) : undefined);
		if (!from) return element.animate([{ opacity: 0 }, {}], timing);
		const to = poseOf(element).style;
		const changed = SMOOTH.filter((name) => from.style[name] !== to[name]);
		return element.animate(
			[
				Object.fromEntries(changed.map((name) => [name, from.style[name]])),
				Object.fromEntries(changed.map((name) => [name, to[name]])),
			],
			timing,
		);
	});
}

function enter(element: HTMLElement, motion: Motion, timing: KeyframeAnimationOptions): Animation[] {
	const from = { left: "100% 0", right: "-100% 0", up: "0 100%", down: "0 -100%" }[motion as "left"];
	if (from) return [element.animate([{ translate: from }, { translate: "0 0" }], timing)];
	return motion === "none" ? [] : [element.animate([{ opacity: 0 }, { opacity: 1 }], timing)];
}

function leave(element: HTMLElement, motion: Motion, timing: KeyframeAnimationOptions): Animation[] {
	const to = { left: "-100% 0", right: "100% 0", up: "0 -100%", down: "0 100%" }[motion as "left"];
	return to ? [element.animate([{ translate: "0 0" }, { translate: to }], timing)] : [];
}

/** Both screens are there while one turns into the other. The one that leaves is on top. */
function turnInto(old: HTMLElement, next: HTMLElement, timing: KeyframeAnimationOptions): Animation[] {
	const scrollOf = (root: Element) => root.querySelector(".scroller")?.scrollTop ?? 0;
	const moved = scrollOf(old) - scrollOf(next);
	const poses = drawn(old)
		.filter(isOuter)
		.map((e) => poseOf(e, e.closest(".pinned") ? 0 : moved));
	const incoming = drawn(next).filter(isOuter);
	const kept = new Set(incoming.map((e) => e.dataset.match));
	const gone = drawn(old)
		.filter(isOuter)
		.map((e) =>
			kept.has(e.dataset.match)
				? e.animate([{ visibility: "hidden" }, { visibility: "hidden" }], timing)
				: e.animate([{}, { opacity: 0 }], timing),
		);
	const [from, to] = [old, next].map((root) => root.querySelector<HTMLElement>(".screen")!);
	const color = getComputedStyle(from).backgroundColor;
	return [
		...smart(poses, incoming, timing),
		...gone,
		from.animate([{ background: "none" }, { background: "none" }], timing),
		to.animate(
			[{ backgroundColor: color }, { backgroundColor: getComputedStyle(to).backgroundColor }],
			timing,
		),
	];
}

/** Not inside an instance, which moves as one. */
const isOuter = (element: HTMLElement) => !element.parentElement!.closest("[data-match]");

// ---------- the stage ----------

let lastKey = 0;

export function Preview({ design, start, onClose }: { design: Design; start: string; onClose: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const visit = (screen: string, motion: Motion = "none", ms = 0): Visit => ({
		key: ++lastKey,
		screen,
		overlays: [],
		motion,
		ms,
		scroll: 0,
	});
	const [trail, setTrail] = useState<Visit[]>(() => [visit(start)]);
	/** The screen that is on its way out. */
	const [leaving, setLeaving] = useState<{ visit: Visit; motion: Motion; ms: number } | null>(null);
	const [swaps, setSwaps] = useState<ReadonlyMap<string, string>>(new Map());
	const [values, setValues] = useState<ReadonlyMap<string, string>>(new Map());
	const [dark, setDark] = useState(false);
	const [hint, setHint] = useState(false);
	const [space, setSpace] = useState({ width: 0, height: 0 });
	const phone = usePhone();
	useBackFallback(onClose);

	const now = trail.at(-1)!;
	const screenOf = (id: string) => design.screens.find((s) => s.id === id);
	const screen = screenOf(now.screen) ?? design.screens[0];
	useEffect(() => {
		if (!dialog.current!.open) dialog.current!.showModal();
		const measure = () =>
			phone
				? setSpace({ width: dialog.current!.clientWidth, height: dialog.current!.clientHeight - 57 })
				: setSpace({ width: innerWidth - 32, height: innerHeight - 90 });
		measure();
		addEventListener("resize", measure);
		return () => removeEventListener("resize", measure);
	}, [phone]);

	// ---------- what things do ----------

	/** Undoes what a hover or a press did, by the element it is on. */
	const undo = useRef(new Map<string, () => void>());

	const go = (next: Visit, back = false) => {
		undo.current.clear();
		const motion = back ? (OPPOSITE[now.motion] ?? now.motion) : next.motion;
		const ms = still() ? 0 : back ? now.ms : next.ms;
		setLeaving(motion === "none" || ms === 0 ? null : { visit: now, motion, ms });
		setTrail(back ? trail.slice(0, -1) : [...trail.slice(0, -1), { ...now, overlays: [] }, next]);
	};
	const goBack = () => {
		if (now.overlays.length > 0) closeOverlay();
		else if (trail.length > 1) go(trail.at(-2)!, true);
	};
	const setOverlays = (change: (overlays: Overlay[]) => Overlay[]) =>
		setTrail((all) => all.map((v) => (v.key === now.key ? { ...v, overlays: change(v.overlays) } : v)));
	const closeOverlay = (key = now.overlays.at(-1)?.key) =>
		setOverlays((overlays) => overlays.filter((o) => o.key !== key));

	const swap = (path: string, to: string | undefined, motion: Motion, ms: number) => {
		const find = () => stage.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
		const old = find();
		const poses = old && motion !== "none" && ms > 0 && !still() ? drawn(old).map((e) => poseOf(e)) : [];
		// Drawn right away, so that it can move from how it was.
		flushSync(() =>
			setSwaps((all) => {
				const next = new Map(all);
				// What was changed inside belongs to the state before.
				for (const key of next.keys()) if (key.startsWith(path + "/")) next.delete(key);
				if (to) next.set(path, to);
				else next.delete(path);
				return next;
			}),
		);
		const next = poses.length > 0 && find();
		if (next) smart(poses, drawn(next), { duration: ms, easing: EASE }, true);
	};

	const run = (action: Action, part?: Part, within = now.screen) => {
		const { do: deed = "open", to = "", when = "click" } = action;
		const passing = when === "hover" || when === "press";
		const ms = action.ms ?? 300;
		const motion = action.motion ?? (deed === "open" ? "none" : deed === "change" ? "smart" : "fade");
		switch (deed) {
			case "open":
				if (screenOf(to)) go(visit(to, motion, ms));
				break;
			case "overlay": {
				if (!screenOf(to) || now.overlays.some((o) => o.screen === to)) break;
				const element =
					part && stage.current?.querySelector<HTMLElement>(`[data-spot="${CSS.escape(part.path)}"]`);
				const from = element && fromStage(element);
				const overlay: Overlay = {
					key: ++lastKey,
					screen: to,
					at: action.at ?? "center",
					...(from ? { from } : {}),
					motion,
					ms: still() ? 0 : ms,
					light: passing,
				};
				setOverlays((overlays) => [...overlays, overlay]);
				if (passing && part) undo.current.set(part.path + when, () => closeOverlay(overlay.key));
				break;
			}
			case "change": {
				if (!part?.instance || !screenOf(to)?.component) break;
				const path = part.instance;
				const before = swaps.get(path);
				// First, as an element with something to undo keeps feeling the pointer.
				if (passing) undo.current.set(part.path + when, () => swap(path, before, motion, ms));
				else for (const passed of ["hover", "press"]) undo.current.delete(part.path + passed);
				swap(path, to, motion, ms);
				break;
			}
			case "back":
				goBack();
				break;
			case "close":
				closeOverlay();
				break;
			case "scroll": {
				const target = stage.current?.querySelector(
					`[data-visit="${now.key}"] [data-path="${CSS.escape(`${within}/${to}`)}"]`,
				);
				target?.scrollIntoView({ behavior: still() ? "auto" : "smooth", block: "start" });
				break;
			}
			case "url":
				if (/^https?:\/\//.test(to)) window.open(to, "_blank", "noopener,noreferrer");
		}
	};
	const zoomNow = useRef(1);
	/** Where an element is, in pixels of the mockup, from the corner of the stage. */
	const fromStage = (element: HTMLElement): Box => {
		const [box, all] = [element.getBoundingClientRect(), stage.current!.getBoundingClientRect()];
		const zoom = zoomNow.current;
		return {
			x: (box.left - all.left) / zoom,
			y: (box.top - all.top) / zoom,
			w: box.width / zoom,
			h: box.height / zoom,
		};
	};

	const latest = useRef(run);
	latest.current = run;
	const top = now.overlays.at(-1)?.screen ?? now.screen;
	const topParts = useMemo(() => {
		const on = screenOf(top);
		return on ? partsOf(design, on, swaps) : [];
	}, [design, top, swaps]);
	useEffect(() => {
		const keys = (event: KeyboardEvent) => {
			if ((event.target as HTMLElement).closest("input") || event.ctrlKey || event.metaKey) return;
			const wanted = (a: Action) => a.when === "key" && a.key?.toLowerCase() === event.key.toLowerCase();
			const part = topParts.find((p) => p.actions.some(wanted));
			const action = screenOf(top)?.actions?.find(wanted) ?? part?.actions.find(wanted);
			if (!action) return;
			event.preventDefault();
			latest.current(action, part, top);
		};
		addEventListener("keydown", keys);
		return () => removeEventListener("keydown", keys);
	}, [topParts, top]);

	// ---------- motion ----------

	useLayoutEffect(() => {
		if (!leaving) return;
		const find = (key: number) => stage.current!.querySelector<HTMLElement>(`[data-visit="${key}"]`);
		const [old, next] = [find(leaving.visit.key), find(now.key)];
		const timing = { duration: leaving.ms, easing: EASE, fill: "both" } as const;
		const playing =
			!old || !next
				? []
				: leaving.motion === "smart"
					? turnInto(old, next, timing)
					: [...enter(next, leaving.motion, timing), ...leave(old, leaving.motion, timing)];
		let current = true;
		void Promise.allSettled(playing.map((a) => a.finished)).then(() => {
			if (current) setLeaving(null);
		});
		return () => {
			current = false;
			for (const a of playing) a.cancel();
		};
	}, [leaving]);

	if (!screen) return null;
	const fitsWidth = space.width / screen.w;
	const zoomFor = Math.min(phone ? 1.25 : 1, fitsWidth);
	// On a phone it takes the whole width, and what does not fit scrolls, as it would for real.
	const view = Math.min(
		screen.h,
		screen.view || screen.h,
		phone ? Math.max(100, space.height / zoomFor) : Infinity,
	);
	const zoom = Math.max(0.05, Math.min(zoomFor, phone ? Infinity : space.height / view));
	zoomNow.current = zoom;
	const linked = topParts.some((p) => p.actions.length > 0);

	const typed = new Set([...values].flatMap(([path, value]) => (value ? [path] : [])));
	const layer = (
		id: string,
		of: { key: number; scroll?: number },
		height: number,
		scrolled?: (y: number) => void,
	) => {
		const on = screenOf(id);
		return (
			on && (
				<Layer
					design={design}
					screen={on}
					swaps={swaps}
					typed={typed}
					values={values}
					type={(path, value) => setValues((all) => new Map(all).set(path, value))}
					dark={dark}
					zoom={zoom}
					height={height}
					scroll={of.scroll ?? 0}
					onScroll={scrolled}
					run={(action, part) => run(action, part, id)}
					held={(path) => undo.current.has(path + "hover") || undo.current.has(path + "press")}
					end={(part, when) => {
						const key = part.path + when;
						undo.current.get(key)?.();
						undo.current.delete(key);
					}}
				/>
			)
		);
	};
	const shownVisits = leaving
		? leaving.motion === "smart"
			? [now, leaving.visit]
			: [leaving.visit, now]
		: [now];
	const share = async () => {
		const url = projectPath(location.pathname + `?id=${new URLSearchParams(location.search).get("id")}`);
		await navigator.clipboard.writeText(`${location.origin}${url}&play=${now.screen}`);
		showToast(t("copied"));
	};
	return (
		<dialog
			ref={dialog}
			className="preview"
			aria-label={t("preview")}
			onCancel={(event) => {
				event.preventDefault();
				if (now.overlays.length > 0) closeOverlay();
				else onClose();
			}}
		>
			<header className="row">
				<button
					type="button"
					className="quiet square"
					aria-label={t("previousScreen")}
					title={t("previousScreen")}
					disabled={trail.length < 2 && now.overlays.length === 0}
					onClick={goBack}
				>
					<Icon name="back" />
				</button>
				<p className="grow">
					<span className="strong">{screen.name}</span>{" "}
					{(!phone || linked) && <span className="muted">{t(phone ? "previewTouch" : "previewHint")}</span>}
				</p>
				<button
					type="button"
					className="quiet square"
					aria-label={t("startOver")}
					title={t("startOver")}
					onClick={() => {
						undo.current.clear();
						setLeaving(null);
						setSwaps(new Map());
						setValues(new Map());
						setTrail([visit(start)]);
					}}
				>
					<Icon name="undo" />
				</button>
				{design.colors?.some((c) => c.dark) && (
					<button
						type="button"
						className="quiet square"
						aria-pressed={dark}
						aria-label={t("darkColors")}
						title={t("darkColors")}
						onClick={() => setDark(!dark)}
					>
						<Icon name="moon" />
					</button>
				)}
				<button
					type="button"
					className="quiet square"
					aria-label={t("copyPreviewLink")}
					title={t("copyPreviewLink")}
					onClick={() => void share().catch(() => showToast(t("copyFailed")))}
				>
					<Icon name="link" />
				</button>
				<button type="button" className="quiet square" aria-label={t("close")} onClick={onClose}>
					<Icon name="close" />
				</button>
			</header>
			<div
				ref={stage}
				className={`stage play ${hint ? "hint" : ""}`}
				style={{ width: screen.w * zoom, height: view * zoom }}
				onClick={(event) => {
					// Shows where to click, after a click on nothing.
					if ((event.target as HTMLElement).closest("button, input")) return;
					setHint(true);
					setTimeout(() => setHint(false), 600);
				}}
			>
				{shownVisits.map((v) => {
					const on = screenOf(v.screen);
					const height = Math.min(on?.view || on?.h || 0, on?.h ?? 0, phone ? view : Infinity);
					return (
						<div
							key={v.key}
							className="visit"
							data-visit={v.key}
							inert={v.key !== now.key}
							aria-hidden={v.key !== now.key}
						>
							{layer(v.screen, v, v.key === now.key ? view : height, (y) => (v.scroll = y))}
						</div>
					);
				})}
				{now.overlays.map((overlay) => {
					const on = screenOf(overlay.screen);
					return (
						on && (
							<OverlayView
								key={overlay.key}
								overlay={overlay}
								screen={on}
								frame={{ w: screen.w, h: view }}
								zoom={zoom}
								close={() => closeOverlay(overlay.key)}
							>
								{(height) => layer(overlay.screen, overlay, height)}
							</OverlayView>
						)
					);
				})}
			</div>
		</dialog>
	);
}

function OverlayView(props: {
	overlay: Overlay;
	screen: MockupScreen;
	frame: { w: number; h: number };
	zoom: number;
	close: () => void;
	children: (height: number) => ReactNode;
}) {
	const { overlay, screen, frame, zoom } = props;
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (overlay.ms === 0) return;
		const timing = { duration: overlay.ms, easing: EASE };
		enter(ref.current!, overlay.motion === "smart" ? "fade" : overlay.motion, timing);
		ref.current!.previousElementSibling?.animate([{ opacity: 0 }, { opacity: 1 }], timing);
	}, []);
	const height = Math.min(screen.h, screen.view || screen.h, frame.h);
	const { at, from } = overlay;
	const middle = { x: (frame.w - screen.w) / 2, y: (frame.h - height) / 2 };
	let { x, y } = {
		center: middle,
		top: { ...middle, y: 0 },
		bottom: { ...middle, y: frame.h - height },
		left: { ...middle, x: 0 },
		right: { ...middle, x: frame.w - screen.w },
		under: from ? { x: from.x, y: from.y + from.h + 4 } : middle,
	}[at];
	if (at === "under" && from) {
		x = Math.max(0, Math.min(x, frame.w - screen.w));
		if (y + height > frame.h) y = Math.max(0, from.y - height - 4);
	}
	return (
		<div className={`overlay ${overlay.light ? "light" : ""}`}>
			{!overlay.light && (
				<button
					type="button"
					className={`backdrop ${at === "under" ? "clear" : ""}`}
					aria-label={t("close")}
					onClick={props.close}
				/>
			)}
			<div
				ref={ref}
				className="over"
				style={{ left: x * zoom, top: y * zoom, width: screen.w * zoom, height: height * zoom }}
			>
				{props.children(height)}
			</div>
		</div>
	);
}

function Layer(props: {
	design: Design;
	screen: MockupScreen;
	swaps: ReadonlyMap<string, string>;
	typed: ReadonlySet<string>;
	values: ReadonlyMap<string, string>;
	type: (path: string, value: string) => void;
	dark: boolean;
	zoom: number;
	height: number;
	scroll: number;
	onScroll?: (y: number) => void;
	run: (action: Action, part?: Part) => void;
	/** Whether something is undone when the pointer leaves it. */
	held: (path: string) => boolean;
	end: (part: Part, when: "hover" | "press") => void;
}) {
	const { design, screen, swaps, typed, zoom, height, run } = props;
	const scroller = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		scroller.current!.scrollTop = props.scroll;
	}, []);
	const parts = useMemo(() => partsOf(design, screen, swaps), [design, screen, swaps]);
	const around = useMemo(() => ({ design, swaps, typed }), [design, swaps, [...typed].join()]);
	const base = screenStyle(design, screen, props.dark);
	const scaled: CSSProperties = { ...base, scale: String(zoom) };
	const later = (key: string, action: Action, part?: Part) => (
		<Later key={key} ms={action.delay ?? 1000} act={() => run(action, part)} />
	);
	/** Those that stay in place while the screen scrolls are drawn apart. */
	const draw = (stays: Stays) => (
		<>
			{screen.elements.map(
				(shape) =>
					staysAt(shape, screen) === stays && (
						<ShapeView key={shape.id} shape={shape} path={`${screen.id}/${shape.id}`} />
					),
			)}
			{parts.map((part) => part.stays === stays && <Spot key={part.path} part={part} {...props} />)}
		</>
	);
	return (
		<Drawing value={around}>
			<div
				ref={scroller}
				className="scroller"
				style={{ height: height * zoom }}
				onScroll={(event) => props.onScroll?.(event.currentTarget.scrollTop)}
			>
				<div style={{ height: screen.h * zoom }}>
					<div className="screen" style={scaled}>
						{draw("")}
					</div>
				</div>
			</div>
			{(["top", "bottom"] as const).map(
				(side) =>
					parts.some((part) => part.stays === side) && (
						<div
							key={side}
							className="screen pinned"
							style={{ ...scaled, background: "none", top: side === "top" ? 0 : (height - screen.h) * zoom }}
						>
							{draw(side)}
						</div>
					),
			)}
			{screen.actions?.map((action, i) => action.when === "delay" && later(`${screen.id} ${i}`, action))}
			{parts.map((part) =>
				part.actions.map(
					(action, i) =>
						action.when === "delay" && later(`${part.path} ${swaps.get(part.path) ?? ""} ${i}`, action, part),
				),
			)}
		</Drawing>
	);
}

/** Waits from the moment it is there. */
function Later({ ms, act }: { ms: number; act: () => void }) {
	const latest = useRef(act);
	latest.current = act;
	useEffect(() => {
		const timer = setTimeout(() => latest.current(), Math.max(50, ms));
		return () => clearTimeout(timer);
	}, []);
	return null;
}

/** What can be clicked or typed in, on top of its element. */
function Spot(props: {
	part: Part;
	design: Design;
	values: ReadonlyMap<string, string>;
	type: (path: string, value: string) => void;
	run: (action: Action, part: Part) => void;
	/** Whether something is undone when the pointer leaves it. */
	held: (path: string) => boolean;
	end: (part: Part, when: "hover" | "press") => void;
}) {
	const { part, design, run, end } = props;
	const { shape, box, path } = part;
	const by = (when: NonNullable<Action["when"]>) => part.actions.filter((a) => (a.when ?? "click") === when);
	const [click, hover, press] = [by("click"), by("hover"), by("press")];
	const style = look(shape);
	const place = {
		left: box.x,
		top: box.y,
		width: box.w,
		height: box.h,
		...(shape.rotate ? { rotate: `${shape.rotate}deg` } : {}),
	};
	if (click.length + hover.length + press.length === 0 && !props.held(path)) {
		if (shape.type !== "input") return null;
		return (
			<input
				className="typed"
				value={props.values.get(path) ?? ""}
				aria-label={shape.text || t("toolInput")}
				style={{ ...place, fontSize: style.size, color: css(style.color) }}
				onChange={(event) => props.type(path, event.currentTarget.value)}
			/>
		);
	}
	const target = design.screens.find((s) => s.id === click[0]?.to)?.name;
	return (
		<button
			type="button"
			className="hotspot"
			data-spot={path}
			aria-label={shape.text || shape.name || target || t("toolButton")}
			style={place}
			onClick={() => click.forEach((action) => run(action, part))}
			onPointerEnter={(event) =>
				event.pointerType !== "touch" && hover.forEach((action) => run(action, part))
			}
			onPointerLeave={() => {
				end(part, "hover");
				end(part, "press");
			}}
			onPointerDown={() => press.forEach((action) => run(action, part))}
			onPointerUp={() => end(part, "press")}
		/>
	);
}
