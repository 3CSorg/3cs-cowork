"use client";

import type { KeyboardEvent, PointerEvent } from "react";
import { t } from "./i18n.ts";
import { Icon } from "./ui.tsx";
import { state, update, useStore } from "./store.ts";

/** The bars beside a page: which side they are on, and their usual, smallest and largest width in pixels. */
const BARS = {
	nav: { side: "left", usual: 236, min: 190, max: 420 },
	chats: { side: "left", usual: 304, min: 240, max: 460 },
	docs: { side: "left", usual: 320, min: 240, max: 560 },
	aside: { side: "right", usual: 292, min: 220, max: 520 },
	history: { side: "right", usual: 250, min: 200, max: 480 },
	panel: { side: "right", usual: 292, min: 230, max: 480 },
} as const;

export type BarName = keyof typeof BARS;

export interface Bar {
	width: number;
	folded: boolean;
}

const names = Object.keys(BARS) as BarName[];
const KEY = "cowork-bars";
const STEP = 16;
/** A folded navigation still shows its icons. The other bars leave the screen. */
const foldedWidth = (name: BarName) => (name === "nav" ? 56 : 0);

/** Between a phone and a wide screen, the navigation keeps to its icons: the pages need the room. */
const NARROW = "(max-width: 1000px)";
const narrow = () => typeof window !== "undefined" && matchMedia(NARROW).matches;

const barOf = (name: BarName): Bar => {
	const bar = state.bars[name] ?? { width: BARS[name].usual, folded: false };
	return name === "nav" && narrow() ? { ...bar, folded: true } : bar;
};

/** The style sheet does the rest, from these widths and names. */
function show(): void {
	const root = document.documentElement;
	for (const name of names) root.style.setProperty(`--bar-${name}`, `${barOf(name).width}px`);
	root.dataset.folded = names.filter((name) => barOf(name).folded).join(" ");
}

function setBar(name: BarName, change: Partial<Bar>): void {
	const { min, max } = BARS[name];
	const next = { ...(state.bars[name] ?? barOf(name)), ...change };
	next.width = Math.round(Math.min(max, Math.max(min, next.width)));
	update({ bars: { ...state.bars, [name]: next } });
	show();
}

function saveBars(): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(state.bars));
	} catch {
		// Storage can be full or blocked. The bars then go back to normal on the next visit.
	}
}

/** Brings back the widths chosen on this device. */
export function loadBars(): void {
	let saved: Partial<Record<BarName, Partial<Bar> | null>> = {};
	try {
		saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
	} catch {
		// Unreadable: use the normal widths.
	}
	for (const name of names) {
		const bar = saved[name];
		if (Number.isFinite(bar?.width)) setBar(name, { width: bar!.width!, folded: bar!.folded === true });
	}
	show();
	matchMedia(NARROW).onchange = () => {
		update();
		show();
	};
}

/** Folds the navigation. It sits at the bottom, away from the project menu. */
export function FoldNav() {
	useStore();
	const { folded } = barOf("nav");
	if (narrow()) return null;
	const label = t(folded ? "unfoldBar" : "foldBar");
	return (
		<button
			type="button"
			className="quiet square fold-nav"
			aria-label={label}
			aria-expanded={!folded}
			title={label}
			onClick={() => {
				setBar("nav", { folded: !folded });
				saveBars();
			}}
		>
			<Icon name="sidebar" />
		</button>
	);
}

/** The edge of a bar. Drag it to resize, double-click for the usual width, or use the button to fold the bar. */
export function BarEdge({ name, canFold = true }: { name: BarName; canFold?: boolean }) {
	useStore();
	const { side, usual, min, max } = BARS[name];
	const { width } = barOf(name);
	const folded = canFold && barOf(name).folded;
	const direction = side === "left" ? 1 : -1;

	const drag = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		const line = event.currentTarget;
		const from = event.clientX;
		// What is on screen, as a narrow window can hold the bar back.
		const edge = line.parentElement!;
		const bar =
			name === "nav"
				? edge.parentElement
				: side === "left"
					? edge.previousElementSibling
					: edge.nextElementSibling;
		const start = folded ? foldedWidth(name) : (bar?.getBoundingClientRect().width ?? width);
		event.preventDefault(); // No text selection.
		line.focus({ preventScroll: true });
		line.setPointerCapture(event.pointerId);
		line.onpointermove = (move) => {
			if (Math.abs(move.clientX - from) < 3 && !line.dataset.moved) return;
			line.dataset.moved = "yes";
			const wanted = start + (move.clientX - from) * direction;
			if (canFold && wanted < min * 0.6) setBar(name, { folded: true });
			else setBar(name, { width: wanted, ...(canFold ? { folded: false } : {}) });
		};
		line.onlostpointercapture = () => {
			line.onpointermove = line.onlostpointercapture = null;
			delete line.dataset.moved;
			saveBars();
		};
	};
	const change = (next: Partial<Bar>) => {
		setBar(name, next);
		saveBars();
	};
	const press = (event: KeyboardEvent) => {
		const move = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
		if (move === undefined || folded) return;
		event.preventDefault();
		change({ width: width + move * direction });
	};
	const label = t(folded ? "unfoldBar" : "foldBar");
	return (
		<div className={`bar-edge edge-${name} ${folded ? "folded" : ""}`}>
			<div
				className="bar-line"
				role="separator"
				tabIndex={0}
				aria-orientation="vertical"
				aria-label={t("resizeBar")}
				aria-valuemin={min}
				aria-valuemax={max}
				aria-valuenow={width}
				title={t("resizeBar")}
				onPointerDown={drag}
				onKeyDown={press}
				onDoubleClick={() => change({ width: usual, ...(canFold ? { folded: false } : {}) })}
			/>
			{canFold && name !== "nav" && (
				<button
					type="button"
					className={`bar-fold ${(side === "left") === folded ? "flip" : ""}`}
					aria-label={label}
					aria-expanded={!folded}
					title={label}
					onClick={() => change({ folded: !folded })}
				>
					<Icon name="back" />
				</button>
			)}
		</div>
	);
}
