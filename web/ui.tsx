"use client";

import type { MouseEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { autoColor } from "./shared.ts";
import type { Member, Room } from "./shared.ts";
import { ago, errorText, t } from "./i18n.ts";
import type { TextKey } from "./i18n.ts";
import { ApiError, attempt, memberById, nameOf, pictureUrl, projectPath, state } from "./store.ts";
import { cameBack, parentOf, trail } from "./trail.ts";

/** On a grid of 24. */
const ICONS = {
	chat: "M12 3.6a8.4 8.4 0 1 0 0 16.8h7.2a1.2 1.2 0 0 0 1.2-1.2V12A8.4 8.4 0 0 0 12 3.6Z",
	mockup:
		"M6 3.6h6a2.4 2.4 0 0 1 2.4 2.4v6a2.4 2.4 0 0 1-2.4 2.4h-6a2.4 2.4 0 0 1-2.4-2.4v-6a2.4 2.4 0 0 1 2.4-2.4zM17.6 9.4a5.6 5.6 0 1 1-8.2 8.2",
	doc: "M6.8 3.6h6.7l4.9 4.9v10.1a1.8 1.8 0 0 1-1.8 1.8H6.8A1.8 1.8 0 0 1 5 18.6V5.4A1.8 1.8 0 0 1 6.8 3.6ZM8.6 12.5h6.2M8.6 16h4",
	task: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM8.4 12.3l2.5 2.5 4.8-5.3",
	search: "M11 4.4a6.6 6.6 0 1 0 0 13.2 6.6 6.6 0 0 0 0-13.2zM16 16l4.2 4.2",
	plus: "M12 5v14M5 12h14",
	next: "M9.5 5.5l6.5 6.5-6.5 6.5",
	back: "M14.5 5.5 8 12l6.5 6.5",
	chevron: "M6 9.5l6 6 6-6",
	send: "M12 19V5.5M6 11l6-6 6 6",
	dots: "M5.5 12h.01M12 12h.01M18.5 12h.01",
	bell: "M6.5 10a5.5 5.5 0 0 1 11 0c0 5 2 6 2 6h-15s2-1 2-6M10 19.5a2.2 2.2 0 0 0 4 0",
	gear: "M4 8h9M17 8h3M4 16h3M11 16h9M15 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM9 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
	people:
		"M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM3 19.5c.4-3.3 2.7-5 6-5s5.6 1.7 6 5M15.5 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14.9c2 .7 3.2 2.2 3.5 4.6",
	push: "M7 3.6a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM7 16a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM17 6.3a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM7 8v8M17 10.7c0 3.8-6 2.5-9 5.5",
	status: "M3 12h4l2.5-6.5 5 13L17 12h4",
	check: "M5 12.5l4.5 4.5L19 7",
	close: "M6 6l12 12M18 6 6 18",
	attach:
		"M19 11.5l-7.3 7.3a4.5 4.5 0 0 1-6.4-6.4l7.7-7.6a3 3 0 0 1 4.2 4.2l-7.5 7.5a1.5 1.5 0 0 1-2.1-2.1l6.7-6.7",
	image:
		"M6.1 4.6h11.8a2.5 2.5 0 0 1 2.5 2.5v9.8a2.5 2.5 0 0 1-2.5 2.5h-11.8a2.5 2.5 0 0 1-2.5-2.5v-9.8a2.5 2.5 0 0 1 2.5-2.5zM9 8.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM4 17l4.8-4.3 3.2 2.8 3.7-3.7 4.5 4.2",
	smile:
		"M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM8.5 14c.8 1.3 2 2 3.5 2s2.7-.7 3.5-2M9.2 9.7h.01M14.8 9.7h.01",
	reply: "M9.5 6 4 11.5 9.5 17M4.5 11.5H14a6 6 0 0 1 6 6V19",
	copy: "M11 8.5h6.5a2.5 2.5 0 0 1 2.5 2.5v6.5a2.5 2.5 0 0 1-2.5 2.5h-6.5a2.5 2.5 0 0 1-2.5-2.5v-6.5a2.5 2.5 0 0 1 2.5-2.5zM5.5 15.5A1.5 1.5 0 0 1 4 14V6a2 2 0 0 1 2-2h8a1.5 1.5 0 0 1 1.5 1.5",
	trash: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 11.3A1.8 1.8 0 0 0 9.1 20h5.8a1.8 1.8 0 0 0 1.8-1.7L17.5 7",
	edit: "M4.5 19.5l.9-4L16 4.9a2.1 2.1 0 0 1 3 3L8.5 18.6l-4 .9Z",
	eye: "M2.8 12S6 6 12 6s9.2 6 9.2 6S18 18 12 18s-9.2-6-9.2-6ZM12 9.3a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4z",
	play: "M8 5.5v13l10.5-6.5L8 5.5Z",
	lock: "M7.5 10.5h9a2.5 2.5 0 0 1 2.5 2.5v4.5a2.5 2.5 0 0 1-2.5 2.5h-9a2.5 2.5 0 0 1-2.5-2.5v-4.5a2.5 2.5 0 0 1 2.5-2.5zM8 10.5V8a4 4 0 0 1 8 0v2.5",
	moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z",
	clock: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM12 7.5V12l3 2",
	calendar:
		"M6.5 5.5h11a2.5 2.5 0 0 1 2.5 2.5v9.5a2.5 2.5 0 0 1-2.5 2.5h-11a2.5 2.5 0 0 1-2.5-2.5v-9.5a2.5 2.5 0 0 1 2.5-2.5zM4 10h16M8.5 3.5v4M15.5 3.5v4",
	link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
	key: "M8 11.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 12.5l8-8M16 7.5l2.5 2.5",
	folder:
		"M3.6 7a1.8 1.8 0 0 1 1.8-1.8h4l2.2 2.3h7a1.8 1.8 0 0 1 1.8 1.8v7.9a1.8 1.8 0 0 1-1.8 1.8H5.4a1.8 1.8 0 0 1-1.8-1.8V7Z",
	hash: "M5 9h15M4 15h15M10 4 8 20M16 4l-2 16",
	undo: "M8 5 4 9l4 4M4.5 9H14a5.5 5.5 0 0 1 0 11h-3",
	redo: "M16 5l4 4-4 4M19.5 9H10a5.5 5.5 0 0 0 0 11h3",
	history: "M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4.2l2.8 1.8",
	layers: "M12 4l8.5 4.5L12 13 3.5 8.5 12 4ZM4 12.5l8 4.3 8-4.3M4 16.3l8 4.3 8-4.3",
	download: "M12 4v11M7 11l5 5 5-5M5 20h14",
	list: "M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01",
	board:
		"M5.5 5h1.5a1.5 1.5 0 0 1 1.5 1.5v11a1.5 1.5 0 0 1-1.5 1.5h-1.5a1.5 1.5 0 0 1-1.5-1.5v-11a1.5 1.5 0 0 1 1.5-1.5zM11.5 5h1.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-1.5a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5zM17.5 5h1a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5v-9a1.5 1.5 0 0 1 1.5-1.5z",
	table: "M4 5.5h16v13H4zM4 10h16M4 14.2h16M10 5.5v13",
	quote: "M4.5 12.5h5v5h-5v-5c0-3.500 1.500-5.500 4-6.200M14 12.5h5v5h-5v-5c0-3.500 1.500-5.500 4-6.200",
	timeline: "M4 7h8M8 12h9M13 17h7",
	alert: "M12 4.5 3.5 19h17L12 4.5ZM12 10v4M12 16.7h.01",
	flag: "M6 20.5V4M6 5h11l-2 4 2 4H6",
	swap: "M4 8.5h14M14.5 5 18 8.5 14.5 12M20 15.5H6M9.5 12 6 15.5 9.5 19",
	pencil: "M4 19c3-1 3-6 6-6s1 5 4 5 3-9 6-12",
	pen: "M5 19l1.2-6.800L14.500 4l5.500 5.500-8.200 8.300zM5 19l6-6M12.800 11.200h.01",
	pointer: "M5.5 4l13.5 6-6 2-2.2 6.2L5.5 4Z",
	screen:
		"M9.5 3.5h5a2.5 2.5 0 0 1 2.5 2.5v12a2.5 2.5 0 0 1-2.5 2.5h-5a2.5 2.5 0 0 1-2.5-2.5v-12a2.5 2.5 0 0 1 2.5-2.5zM11 17.5h2",
	text: "M5 7V5h14v2M12 5v14M9.5 19h5",
	filter: "M4 7h16M7 12h10M10 17h4",
	out: "M14 4.5H6.5A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5H14M10 12h10M16.5 8.5 20 12l-3.5 3.5",
	code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
	person: "M12 11.6a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6zM4.8 20c.5-3.6 3.2-5.6 7.2-5.6s6.7 2 7.2 5.6",
	inbox:
		"M4 13.5 6.4 6a2 2 0 0 1 1.9-1.4h7.4A2 2 0 0 1 17.6 6L20 13.5V17.6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 13.5h4.6l1.4 2.3h4l1.4-2.3H20",
} as const;

/** On a grid of 16: shapes, and what the canvas editor needs. */
const SMALL_ICONS = {
	star: "m8 2.300 1.750 3.600 3.950.550-2.850 2.800.670 3.950L8 11.300 4.480 13.200l.670-3.950L2.300 6.450l3.950-.550z",
	sidebar: "M2.500 3h11v10h-11zM6.500 3v10",
	menu: "M2.500 4.500h11M2.500 8h11M2.500 11.500h11",
	box: "M3 3h10v10H3z",
	ellipse: "M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3",
	button: "M4.500 5h7a3 3 0 0 1 0 6h-7a3 3 0 0 1 0-6M6 8h4",
	input: "M2 5h12v6H2zM4.500 7v2",
	minus: "M3 8h10",
	fit: "M2.500 6V2.500H6M10 2.500h3.500V6M13.500 10v3.500H10M6 13.500H2.500V10",
	left: "M2.500 2.500v11M5 5h8v2H5zM5 9h5v2H5z",
	center: "M8 2.500V5M8 7v2M8 11v2.500M3.500 5h9v2h-9zM5.500 9h5v2h-5z",
	right: "M13.500 2.500v11M3 5h8v2H3zM6 9h5v2H6z",
	top: "M2.500 2.500h11M5 5h2v8H5zM9 5h2v5H9z",
	middle: "M2.500 8H5M7 8h2M11 8h2.500M5 3.500h2v9H5zM9 5.500h2v5H9z",
	bottom: "M2.500 13.500h11M5 3h2v8H5zM9 6h2v5H9z",
	blocked: "M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM4.200 4.200l7.600 7.600",
	flow: "M2.500 5h4v6h-4zM9.500 5h4v6h-4zM6.500 8h3",
	component:
		"M8 2l2.500 2.500L8 7 5.500 4.500zM8 9l2.500 2.500L8 14l-2.500-2.500zM4.500 5.500 7 8l-2.500 2.500L2 8zM11.500 5.500 14 8l-2.500 2.500L9 8z",
	blocks:
		"M2.500 2.500h4.500v4.500h-4.500zM9 2.500h4.500v4.500H9zM2.500 9h4.500v4.500h-4.500zM11.250 9v4.500M9 11.250h4.500",
	columns: "M2.500 4h4v8h-4zM9.500 4h4v8h-4z",
	rows: "M4 2.500h8v4H4zM4 9.500h8v4H4z",
	spreadX: "M2.500 2.500v11M13.500 2.500v11M6 5h4v6H6z",
	spreadY: "M2.500 2.500h11M2.500 13.500h11M5 6h6v4H5z",
	down: "M8 3v10M4 9l4 4 4-4",
	up: "M8 13V3M4 7l4-4 4 4",
} as const;

export type IconName = keyof typeof ICONS | keyof typeof SMALL_ICONS;

export function Icon({ name }: { name: IconName }) {
	const large = name in ICONS;
	return (
		<svg className="icon" viewBox={large ? "0 0 24 24" : "0 0 16 16"} aria-hidden="true">
			<path d={large ? ICONS[name as keyof typeof ICONS] : SMALL_ICONS[name as keyof typeof SMALL_ICONS]} />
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
export function useKeptScroll(name: string, ready = true, always = false) {
	const list = useRef<HTMLDivElement>(null);
	const key = "scroll " + name;
	useLayoutEffect(() => {
		if (ready && list.current && (always || isPhone()))
			list.current.scrollTop = (kept.get(key) as number) ?? 0;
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

/** On a wide screen, the arrow to the page this one belongs to. */
export function BackTo({ to, title }: { to: string; title: string }) {
	return (
		<Link className="quiet square button" href={projectPath(to)} aria-label={title} title={title}>
			<Icon name="back" />
		</Link>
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

interface Doubt {
	question: string;
	/** What the button that goes on says. */
	yes: string;
	/** It cannot be undone. */
	danger: boolean;
	settle: (yes: boolean) => void;
}
let doubt: Doubt | null = null;
const doubtWatchers = new Set<() => void>();
function setDoubt(next: Doubt | null): void {
	doubt = next;
	for (const changed of doubtWatchers) changed();
}

/** Asks before something that would be lost. `question` starts with a sentence that ends with a question mark. */
export function sure(question: string, yes: string, danger = true): Promise<boolean> {
	doubt?.settle(false);
	return new Promise((settle) => setDoubt({ question, yes, danger, settle }));
}

/** Where `sure` shows its question. It is in the page once. */
export function Doubts() {
	const asked = useSyncExternalStore(
		(changed) => {
			doubtWatchers.add(changed);
			return () => doubtWatchers.delete(changed);
		},
		() => doubt,
		() => null,
	);
	if (!asked) return null;
	const end = asked.question.indexOf("?") + 1;
	const settle = (yes: boolean) => {
		setDoubt(null);
		asked.settle(yes);
	};
	return (
		<Dialog
			key={asked.question}
			title={asked.question.slice(0, end)}
			className="doubt"
			onClose={() => settle(false)}
		>
			<p className="muted">{asked.question.slice(end).trim()}</p>
			<div className="actions">
				<button type="button" className="quiet" onClick={() => settle(false)}>
					{t("cancel")}
				</button>
				<button
					type="button"
					className={asked.danger ? "destroy" : "primary"}
					autoFocus
					onClick={() => settle(true)}
				>
					{asked.yes}
				</button>
			</div>
		</Dialog>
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
	icon: IconName;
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

export function Empty(props: { title: string; hint?: string; icon?: IconName; children?: ReactNode }) {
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
