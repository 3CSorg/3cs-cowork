"use client";

import type { MouseEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { autoColor } from "./shared.ts";
import type { Member, Room } from "./shared.ts";
import { ago, errorText, t } from "./i18n.ts";
import type { TextKey } from "./i18n.ts";
import { ApiError, attempt, memberById, nameOf, pictureUrl, projectPath, state } from "./store.ts";
import { cameBack, parentOf, trail } from "./trail.ts";

const ICONS = {
	chat: "M2 3h12v8H7l-4 3v-3H2z",
	chevron: "M3 6l5 5 5-5",
	plus: "M8 3v10M3 8h10",
	star: "m8 2.300 1.750 3.600 3.950.550-2.850 2.800.670 3.950L8 11.300 4.480 13.200l.670-3.950L2.300 6.450l3.950-.550z",
	smile:
		"M8 2.5a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM5.500 9.500c1.200 1.800 3.800 1.800 5 0M6 6.500v.01M10 6.500v.01",
	doc: "M4 2.5h5L12.5 6v7.5h-8.500zM9 2.500V6h3.500M6 9h4M6 11h4",
	status: "M1.500 8h3l2-4.500 3 9 2-4.500h3",
	push: "M8 13V4M4.500 7.500 8 4l3.500 3.500",
	gear: "M3 5h6M12 5h1M3 11h1M7 11h6M10.500 3.500v3M5.500 9.500v3",
	sidebar: "M2.500 3h11v10h-11zM6.500 3v10",
	menu: "M2.500 4.500h11M2.500 8h11M2.500 11.500h11",
	close: "m4 4 8 8M12 4l-8 8",
	back: "M9.500 3.500 5 8l4.500 4.500",
	next: "M6.500 3.500 11 8l-4.500 4.500",
	send: "M8 13V3.500M4 7.500l4-4 4 4",
	inbox: "M2.500 9.500 4.500 3h7l2 6.500V13h-11zM2.500 9.500H6l1 1.500h2l1-1.500h3.500",
	attach:
		"M12.500 7.500 7.700 12.300a2.900 2.900 0 0 1-4.100-4.100L9 2.800a1.950 1.950 0 0 1 2.750 2.750L6.500 10.800a1 1 0 0 1-1.400-1.400L9.700 4.800",
	reply: "M6.5 3.5 3 7l3.5 3.5M3 7h6a4 4 0 0 1 4 4v1.5",
	edit: "M3 13l.7-3L10.500 3.200l2.300 2.300L6 12.300z",
	trash: "M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.5 8.500h6l.5-8.500",
	mockup: "M2.500 3h11v10h-11zM2.500 6h11M6 6v7",
	pointer: "M3.500 2.500l9 4-4 1.500-1.500 4z",
	screen: "M4.500 2h7v12h-7zM7 12h2",
	box: "M3 3h10v10H3z",
	ellipse: "M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3",
	text: "M3.500 5V3.500h9V5M8 3.500v9M6.500 12.500h3",
	button: "M4.500 5h7a3 3 0 0 1 0 6h-7a3 3 0 0 1 0-6M6 8h4",
	input: "M2 5h12v6H2zM4.500 7v2",
	image: "M2.500 3.500h11v9h-11zM3 11.500l3.500-3.500 2.500 2.500 1.500-1.500 2.500 2.500M10.500 6h.01",
	undo: "M5.500 3 3 5.500 5.500 8M3 5.500h6a3.500 3.500 0 0 1 0 7H6",
	redo: "M10.500 3 13 5.500 10.500 8M13 5.500H7a3.500 3.500 0 0 0 0 7h3",
	minus: "M3 8h10",
	fit: "M2.500 6V2.500H6M10 2.500h3.500V6M13.500 10v3.500H10M6 13.500H2.500V10",
	play: "M5 3l8 5-8 5z",
	left: "M2.500 2.500v11M5 5h8v2H5zM5 9h5v2H5z",
	center: "M8 2.500V5M8 7v2M8 11v2.500M3.500 5h9v2h-9zM5.500 9h5v2h-5z",
	right: "M13.500 2.500v11M3 5h8v2H3zM6 9h5v2H6z",
	top: "M2.500 2.500h11M5 5h2v8H5zM9 5h2v5H9z",
	middle: "M2.500 8H5M7 8h2M11 8h2.500M5 3.500h2v9H5zM9 5.500h2v5H9z",
	bottom: "M2.500 13.500h11M5 3h2v8H5zM9 6h2v5H9z",
	blocked: "M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM4.200 4.200l7.600 7.600",
	flow: "M2.500 5h4v6h-4zM9.500 5h4v6h-4zM6.500 8h3",
	moon: "M13 9.500A5.500 5.500 0 1 1 6.500 3a4.500 4.500 0 0 0 6.500 6.500z",
	link: "M6.500 9.500l3-3M7.500 4.500 9 3a2.850 2.850 0 0 1 4 4l-1.500 1.500M8.500 11.500 7 13a2.850 2.850 0 0 1-4-4l1.500-1.500",
	lock: "M4 7.500h8v6H4zM5.500 7.500v-2a2.500 2.500 0 0 1 5 0v2",
	eye: "M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8zM8 6.200a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600",
	pencil: "M2.500 11c2-5 4-7 5.500-6s-3 6-1 6.500 3-3.500 4.500-3 0 3 2 3",
	component:
		"M8 2l2.500 2.500L8 7 5.500 4.500zM8 9l2.500 2.500L8 14l-2.500-2.500zM4.500 5.500 7 8l-2.500 2.500L2 8zM11.500 5.500 14 8l-2.500 2.500L9 8z",
	blocks:
		"M2.500 2.500h4.500v4.500h-4.500zM9 2.500h4.500v4.500H9zM2.500 9h4.500v4.500h-4.500zM11.250 9v4.500M9 11.250h4.500",
	columns: "M2.500 4h4v8h-4zM9.500 4h4v8h-4z",
	rows: "M4 2.500h8v4H4zM4 9.500h8v4H4z",
	spreadX: "M2.500 2.500v11M13.500 2.500v11M6 5h4v6H6z",
	spreadY: "M2.500 2.500h11M2.500 13.500h11M5 6h6v4H5z",
	dots: "M3 7.500a.5.500 0 1 0 0 1 .5.500 0 0 0 0-1M8 7.500a.5.500 0 1 0 0 1 .5.500 0 0 0 0-1M13 7.500a.5.500 0 1 0 0 1 .5.500 0 0 0 0-1",
	filter: "M2.500 4.500h11M4.500 8h7M6.500 11.500h3",
	bell: "M4 11V7a4 4 0 0 1 8 0v4l1 1.500H3zM6.800 14.200h2.400",
	person: "M8 8a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M3 13.500a5 5 0 0 1 10 0",
	folder: "M2.500 4h4L8 5.500h5.500V13h-11z",
	check: "M3.500 8.500l3 3 6-7",
	key: "M5.500 13a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M7.300 8.700 13 3M10.500 5.500l2 2",
	copy: "M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3",
	layers: "M8 2.500 13.500 5.500 8 8.500 2.500 5.500zM2.500 8.500 8 11.500l5.500-3M2.500 11 8 14l5.500-3",
	down: "M8 3v10M4 9l4 4 4-4",
	up: "M8 13V3M4 7l4-4 4 4",
	search: "M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9M10.500 10.500l3 3",
} as const;

export function Icon({ name }: { name: keyof typeof ICONS }) {
	return (
		<svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
			<path d={ICONS[name]} />
		</svg>
	);
}

/** Each agent has its own color. For people, mine is the accent color and the others keep one tone each. */
export function toneOf(member: Member | undefined): string {
	if (member?.kind === "agent") return `hue ${member.color || autoColor(member)}`;
	const person = member?.id ?? 0;
	return person === state.boot?.me.id ? "mine" : `tone-${person % 4}`;
}

/** Filled for people, outlined for agents. */
export function Avatar({ member, size = "" }: { member: Member | undefined; size?: "small" | "large" | "" }) {
	const initials = (member?.name ?? "?")
		.split(/[\s-]+/)
		.map((word) => Array.from(word)[0] ?? "")
		.slice(0, 2)
		.join("")
		.toUpperCase();
	const picture = pictureUrl(member);
	return (
		<span className={`avatar ${member?.kind ?? "human"} ${toneOf(member)} ${size}`} aria-hidden="true">
			{initials}
			{picture && <img key={picture} src={picture} alt="" />}
		</span>
	);
}

/** The two agents of a conversation, side by side. */
export function AgentPair({ room }: { room: Room }) {
	return (
		<span className="agent-pair" aria-hidden="true">
			{room.betweenIds.map((id) => (
				<Avatar key={id} member={memberById(id)} size="small" />
			))}
		</span>
	);
}

// ---------- phones ----------

/** The phone layout, also for a phone on its side. globals.css asks the same thing. */
const PHONE = "(max-width: 760px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)";

export const isPhone = () => typeof window !== "undefined" && matchMedia(PHONE).matches;

/** Whether this screen has a finger on it rather than a mouse. The Return key then starts a new line. */
export const isTouch = () => matchMedia("(pointer: coarse)").matches;

function watchPhone(changed: () => void): () => void {
	const query = matchMedia(PHONE);
	query.addEventListener("change", changed);
	return () => query.removeEventListener("change", changed);
}

export function usePhone(): boolean {
	return useSyncExternalStore(watchPhone, isPhone, () => false);
}

const kept = new Map<string, unknown>();

/** Like useState, but on a phone it comes back as it was after opening something from the screen. */
export function useKept<T>(name: string, initial: T) {
	const [value, setValue] = useState<T>(() =>
		isPhone() && kept.has(name) ? (kept.get(name) as T) : initial,
	);
	useEffect(() => void kept.set(name, value), [name, value]);
	return [value, setValue] as const;
}

/** Starts a screen afresh the next time it opens. */
export function forget(...names: string[]): void {
	for (const name of names) kept.delete(name);
}

/** Keeps a list where it was, for coming back to it on a phone. `ready` says that its lines are there. */
export function useKeptScroll(name: string, ready = true) {
	const list = useRef<HTMLDivElement>(null);
	const key = "scroll " + name;
	useLayoutEffect(() => {
		if (ready && list.current && isPhone()) list.current.scrollTop = (kept.get(key) as number) ?? 0;
	}, [key, ready]);
	return { ref: list, onScroll: () => void kept.set(key, list.current?.scrollTop ?? 0) };
}

/** Where a room was when it was left, if this is a return to it. */
export const keptSpot = (room: number) =>
	cameBack && isPhone() ? (kept.get("room " + room) as number | undefined) : undefined;
export const keepSpot = (room: number, top: number) => void kept.set("room " + room, top);

/** Returns to where the person came from, or to the list the page belongs to. */
export function useBack() {
	const router = useRouter();
	return () => {
		if (trail().depth > 0) history.back();
		else router.replace(projectPath(parentOf(location.href) ?? "/"));
	};
}

/** The bar at the top of a phone's screens. `back` is for those opened from another one. */
export function Top(props: {
	title?: ReactNode;
	sub?: ReactNode;
	/** Something to do instead closes what is open on the page itself. */
	back?: boolean | (() => void);
	/** Takes the place of the title. */
	field?: ReactNode;
	children?: ReactNode;
}) {
	const back = useBack();
	return (
		<header className={`top ${props.back ? "" : "first"}`}>
			{props.back && (
				<button
					type="button"
					className="quiet square"
					aria-label={t("back")}
					onClick={typeof props.back === "function" ? props.back : back}
				>
					<Icon name="back" />
				</button>
			)}
			<div className="grow">
				{props.field ?? <h1>{props.title}</h1>}
				{props.sub && <p>{props.sub}</p>}
			</div>
			{props.children}
		</header>
	);
}

/** How many messages someone missed, or a dot when none were meant for them. */
export function Missed({ count, unread }: { count: number; unread: boolean }) {
	if (count > 0) {
		const label = count === 1 ? t("oneMissed") : t("missedCount", { n: count });
		return (
			<span className="count" title={label}>
				<span aria-hidden="true">{count > 99 ? "99+" : count}</span>
				<span className="sr-only"> {label}</span>
			</span>
		);
	}
	return unread && <span className="dot" role="img" aria-label={t("newMessages")} />;
}

/** A phone's screen for something that no longer exists. */
export function Gone() {
	const router = useRouter();
	return (
		<div className="page">
			<Top back />
			<Empty title={t("gone")}>
				<button type="button" onClick={() => router.replace(projectPath(parentOf(location.href) ?? "/"))}>
					{t("backToList")}
				</button>
			</Empty>
		</div>
	);
}

// ---------- layers over a page ----------

function needsBackFallback() {
	return typeof CloseWatcher === "undefined" && isPhone();
}

interface Layer {
	/** Which one put this entry in the history, and how many there are up to it. */
	coworkOverlay?: string;
	coworkLayers?: number;
}
const layer = (): Layer => history.state ?? {};
let layerId = 0;
let topLayer: string | undefined;
/** A layer that just closed, whose entry is still there. One opened in its place takes it over. */
let closing: string | undefined;

// Browsers without native close requests navigate on a Back gesture.
export function useBackFallback(close: () => void) {
	const latest = useRef(close);
	latest.current = close;
	useLayoutEffect(() => {
		if (!needsBackFallback()) return;
		const key = String(++layerId);
		const url = location.href;
		const { coworkOverlay, coworkLayers = 0 } = layer();
		if (closing && coworkOverlay === closing) history.replaceState({ coworkOverlay: key, coworkLayers }, "");
		else history.pushState({ coworkOverlay: key, coworkLayers: coworkLayers + 1 }, "");
		closing = undefined;

		// Only the top layer handles Back.
		const previous = topLayer;
		topLayer = key;
		const pop = () => {
			if (topLayer === key && layer().coworkOverlay !== key) latest.current();
		};
		window.addEventListener("popstate", pop);
		return () => {
			window.removeEventListener("popstate", pop);
			if (topLayer === key) topLayer = previous;
			if (location.href !== url || layer().coworkOverlay !== key) return;
			closing = key;
			setTimeout(() => {
				if (closing !== key) return;
				closing = undefined;
				if (layer().coworkOverlay === key) history.back();
			});
		};
	}, []);
}

/** For something that opens on the page itself, on a phone: Back closes it first, as it does a dialog. */
export function CloseOnBack({ close }: { close: () => void }) {
	const latest = useRef(close);
	latest.current = close;
	useBackFallback(close);
	useEffect(() => {
		if (typeof CloseWatcher === "undefined") return;
		const watcher = new CloseWatcher();
		watcher.onclose = () => latest.current();
		return () => watcher.destroy();
	}, []);
	return null;
}

/** Opens a page of the project, from anywhere. Coming back then skips the dialog it was opened from. */
export function useGo() {
	const router = useRouter();
	return async (path: string) => {
		const { coworkLayers = 0 } = layer();
		if (coworkLayers > 1)
			await new Promise((resolve) => {
				addEventListener("popstate", resolve, { once: true });
				history.go(1 - coworkLayers);
			});
		if (coworkLayers > 0) {
			history.replaceState(null, "");
			router.replace(projectPath(path));
		} else router.push(projectPath(path));
	};
}

const WRITABLE = "textarea, input:is([type='text'], [type='password'], [type='search']):not([data-later])";

/** Clicking outside closes it, unless that would lose a long text or, with `keep`, a key shown only once. */
export function Dialog(props: {
	title: string;
	onClose: () => void;
	children: ReactNode;
	keep?: boolean;
	className?: string;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useBackFallback(props.onClose);
	const pressedOutside = useRef(false);
	const isOutside = (event: MouseEvent) => {
		const box = ref.current!.getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		return event.target === ref.current && (x < box.left || x > box.right || y < box.top || y > box.bottom);
	};
	useEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		// The browser would focus the close button first, and Return would then close the dialog.
		if (!isPhone()) dialog?.querySelector("input")?.focus();
		else (dialog?.querySelector<HTMLElement>(WRITABLE) ?? dialog)?.focus();
		return () => dialog?.close();
	}, []);
	return (
		<dialog
			ref={ref}
			className={props.className}
			tabIndex={-1}
			aria-label={props.title}
			// Both ends of the click count, so selecting text past the edge does not close it.
			onMouseDown={(event) => {
				pressedOutside.current = isOutside(event);
			}}
			onClick={(event) => {
				const writing = [...ref.current!.querySelectorAll("textarea")].some((area) => area.value.trim());
				if (pressedOutside.current && isOutside(event) && !props.keep && !writing) props.onClose();
			}}
			onCancel={(event) => {
				// Closing a file picker or a dialog inside this one also gets here.
				if (event.target !== ref.current) return;
				event.preventDefault();
				props.onClose();
			}}
		>
			<header className="dialog-head">
				<h2>{props.title}</h2>
				<button type="button" className="quiet square" aria-label={t("close")} onClick={props.onClose}>
					<Icon name="close" />
				</button>
			</header>
			{props.children}
		</dialog>
	);
}

/** The “+” of a phone's list, over its end. */
export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<button type="button" className="primary square add" aria-label={label} onClick={onClick}>
			<Icon name="plus" />
		</button>
	);
}

/** What a “+” or a “…” offers on a phone, each choice with its name. */
export function Choices(props: { title: string; items: MenuItem[]; onClose: () => void }) {
	return (
		<Dialog title={props.title} className="choices" onClose={props.onClose}>
			<Actions items={props.items} />
		</Dialog>
	);
}

export function Actions({ items }: { items: MenuItem[] }) {
	return (
		<ul className="action-lines">
			{items.map(({ icon, label, hint, action, danger }) => (
				<li key={label} className={danger ? "apart" : ""}>
					<button type="button" className={`line ${danger ? "danger" : ""}`} onClick={action}>
						<Icon name={icon} />
						<span className="grow">
							{label}
							{hint && <span className="line-text wrap">{hint}</span>}
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}

/** One choice out of a few, all of them in sight. */
export function Pick<T extends string>(props: {
	label: string;
	value: T;
	options: ReadonlyArray<readonly [T, string]>;
	onPick: (value: T) => void;
}) {
	return (
		<div role="radiogroup" aria-label={props.label} className="lines">
			{props.options.map(([value, text]) => (
				<button
					key={value}
					type="button"
					role="radio"
					className="line"
					aria-checked={value === props.value}
					onClick={() => props.onPick(value)}
				>
					<span className="grow">{text}</span>
					{value === props.value && <Icon name="check" />}
				</button>
			))}
		</div>
	);
}

/** Someone in a phone's list. */
export function MemberLine({ member, onPick }: { member: Member; onPick: () => void }) {
	const me = state.boot?.me.id;
	const seen = member.lastSeen ? t("lastSeen", { time: ago(member.lastSeen) }) : t("neverSeen");
	return (
		<button type="button" className="line tall" onClick={onPick}>
			<Avatar member={member} />
			<span className="grow">
				<span className="line-name wrap">
					{member.name}
					{member.id === me && <span className="muted"> {t("you")}</span>}
				</span>
				<span className="line-text">
					{member.kind === "human"
						? `@${member.handle}`
						: `${member.ownerId === me ? t("yourAgent") : t("agentOf", { owner: nameOf(member.ownerId) })} · ${seen}`}
				</span>
			</span>
		</button>
	);
}

export interface MenuItem {
	icon: keyof typeof ICONS;
	label: string;
	/** What it does, when its name does not say it all. */
	hint?: string;
	action: () => void;
	/** It cannot be undone, so it sits away from the others. */
	danger?: boolean;
}

/** A menu where the pointer is. Anything done elsewhere closes it. */
export function ContextMenu(props: {
	x: number;
	y: number;
	/** Goes above the choices. */
	children?: ReactNode;
	items: MenuItem[];
	onClose: () => void;
}) {
	const { x, y, items, onClose } = props;
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const menu = ref.current!;
		menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
		menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
		menu.querySelector("button")?.focus({ preventScroll: true });
	}, [x, y]);
	useEffect(() => {
		const before = (event: Event) => {
			if (!ref.current?.contains(event.target as Node)) onClose();
		};
		const listening = new AbortController();
		const { signal } = listening;
		addEventListener("pointerdown", before, { capture: true, signal });
		addEventListener("wheel", before, { passive: true, signal });
		addEventListener("resize", onClose, { signal });
		addEventListener("blur", onClose, { signal });
		return () => listening.abort();
	});
	return createPortal(
		<div
			ref={ref}
			className="context-menu"
			role="menu"
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={(event) => {
				const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
				if (move) {
					event.preventDefault();
					const buttons = [...ref.current!.querySelectorAll("button")];
					const at = buttons.indexOf(document.activeElement as HTMLButtonElement) + move;
					buttons.at(at % buttons.length)?.focus();
				}
				if (event.key === "Escape" || event.key === "Tab") {
					event.preventDefault();
					onClose();
				}
			}}
		>
			{props.children}
			{items.map(({ icon, label, action }) => (
				<button
					key={label}
					type="button"
					role="menuitem"
					className="quiet"
					onClick={() => {
						onClose();
						action();
					}}
				>
					<Icon name={icon} />
					{label}
				</button>
			))}
		</div>,
		document.body,
	);
}

export function CopyBlock(props: { value: string; label?: string; action?: TextKey }) {
	const { value, label, action = "copy" } = props;
	const [copied, setCopied] = useState(false);
	const copy = async () => {
		await navigator.clipboard.writeText(value);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};
	return (
		<div className="copy-block">
			{label && <span className="label">{label}</span>}
			<pre>
				<code>{value}</code>
			</pre>
			<button type="button" onClick={() => void attempt(copy)}>
				{t(copied ? "copied" : action)}
			</button>
		</div>
	);
}

export function Field(props: {
	label: TextKey;
	hint?: TextKey;
	value: string;
	onInput: (value: string) => void;
	maxLength?: number;
	optional?: boolean;
	autoFocus?: boolean;
	secret?: boolean;
	name: string;
}) {
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (props.autoFocus) {
			input.current?.focus();
		}
	}, []);
	return (
		<label className="field">
			<span className="label">{t(props.label)}</span>
			<input
				ref={input}
				name={props.name}
				value={props.value}
				{...(props.secret ? { type: "password" as const } : { type: "text" as const })}
				autoComplete={props.secret ? "current-password" : "off"}
				maxLength={props.maxLength}
				required={!props.optional}
				onChange={(event) => props.onInput(event.currentTarget.value)}
			/>
			{props.hint && <span className="hint">{t(props.hint)}</span>}
		</label>
	);
}

/** A form that can't be sent twice while it is working. */
export function Form(props: {
	submit: TextKey;
	action: () => Promise<unknown>;
	children: ReactNode;
	onCancel?: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	/** On a phone the notice at the edge of the screen would be behind the dialog. */
	const act = async () => {
		if (!isPhone()) return void (await attempt(props.action));
		setError("");
		try {
			await props.action();
		} catch (failure) {
			if (!(failure instanceof ApiError)) console.error(failure);
			setError(errorText(failure instanceof ApiError ? failure.code : "server_error"));
		}
	};
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				if (busy) {
					return;
				}
				setBusy(true);
				void act().then(() => setBusy(false));
			}}
		>
			{props.children}
			{error && (
				<p role="alert" className="danger form-error">
					{error}
				</p>
			)}
			<div className="actions">
				{props.onCancel && (
					<button type="button" className="quiet" onClick={props.onCancel}>
						{t("cancel")}
					</button>
				)}
				<button type="submit" className="primary" disabled={busy}>
					{t(props.submit)}
				</button>
			</div>
		</form>
	);
}

export function Empty(props: {
	title: string;
	hint?: string;
	icon?: keyof typeof ICONS;
	children?: ReactNode;
}) {
	const { title, hint, icon, children } = props;
	return (
		<div className="empty">
			{icon && (
				<span className="empty-icon">
					<Icon name={icon} />
				</span>
			)}
			<p className="empty-title">{title}</p>
			{hint && <p>{hint}</p>}
			{children}
		</div>
	);
}
