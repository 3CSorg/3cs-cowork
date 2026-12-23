"use client";

import {
	type CSSProperties,
	createContext,
	memo,
	use,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import Link from "next/link";
import {
	MAX_DEPTH,
	carried,
	componentOf,
	SHADOWS,
	SIZES,
	css as cssColor,
	inside,
	look,
	newId,
	palette,
	writes,
} from "./design.ts";
import { PickAgent } from "./dialogs.tsx";
import { AddToTop, FirstTop } from "./first-top.tsx";
import { ago, t } from "./i18n.ts";
import { MOCKUP_ICONS } from "./icons.ts";
import { LIMITS } from "./shared.ts";
import type { Design, Mockup, MockupScreen, Shape } from "./shared.ts";
import { api, attempt, nameOf, projectPath, useStore } from "./store.ts";
import { Choices, Dialog, Empty, Field, Form, Icon, useGo, useKept, useKeptScroll, usePhone } from "./ui.tsx";

// ---------- drawing ----------

const PLACES = { left: "flex-start", center: "center", right: "flex-end" } as const;
const HEIGHTS = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

export const pictureUrl = (id: string) => projectPath(`/api/mockup-pictures/${id}`);

/** What elements need to know about the rest: components, and in the preview, what trying it has changed. */
interface Around {
	design: Design;
	/** Instances that show another component now, by path. */
	swaps?: ReadonlyMap<string, string>;
	/** Elements whose text is typed over, by path. */
	typed?: ReadonlySet<string>;
}
export const Drawing = createContext<Around>({ design: { screens: [] } });

const NOWHERE: readonly string[] = [];

/** Pairs elements of two screens when one turns into the other. */
const matchOf = (shape: Shape) =>
	shape.name || `${shape.type} ${shape.text || shape.icon || shape.picture || shape.of || ""}`;

/** `path` names an element among all those drawn, inside instances too. Only the preview needs it. */
export const ShapeView = memo(function ShapeView(props: {
	shape: Shape;
	hideText?: boolean;
	path?: string;
	/** The components it is in. */
	within?: readonly string[];
}) {
	const { shape, path, within = NOWHERE } = props;
	if (shape.hidden) return null;
	const { type } = shape;
	const style = look(shape);
	const shadows: string[] = [];
	const lines = type === "icon" || type === "path";
	if (!lines && type !== "instance")
		shadows.push(`inset 0 0 0 ${style.borderWidth}px ${cssColor(style.border)}`);
	if (shape.shadow) {
		const [down, blur, dark] = SHADOWS[shape.shadow];
		shadows.push(`0 ${down}px ${blur}px rgb(15 23 42 / ${dark})`);
	}
	const fill = cssColor(style.fill);
	const css: CSSProperties = {
		left: shape.x,
		top: shape.y,
		width: shape.w,
		height: shape.h,
		padding: `0 ${style.pad}px`,
		alignItems: HEIGHTS[style.valign],
		justifyContent: PLACES[style.align],
		borderRadius: type === "ellipse" ? "50%" : style.radius,
		// A path is filled inside its line, not in its box.
		...(type === "path"
			? {}
			: shape.fill2
				? { backgroundImage: `linear-gradient(${shape.angle ?? 180}deg, ${fill}, ${cssColor(shape.fill2)})` }
				: { backgroundColor: fill }),
		boxShadow: shadows.join(", "),
		color: cssColor(style.color),
		font: `${shape.italic ? "italic " : ""}${style.bold ? 650 : 400} ${style.size}px/${style.lineHeight} ${style.font}`,
		textAlign: style.align,
		...(shape.spacing ? { letterSpacing: shape.spacing } : {}),
		...(shape.underline ? { textDecoration: "underline" } : {}),
		...(shape.opacity === undefined ? {} : { opacity: shape.opacity }),
		...(shape.rotate ? { rotate: `${shape.rotate}deg` } : {}),
	};
	return (
		<div
			className={`shape ${type} ${shape.locked ? "locked" : ""}`}
			// Inside an instance, only the instance itself can be picked.
			data-id={within.length > 0 ? undefined : shape.id}
			data-path={path}
			data-match={path && matchOf(shape)}
			style={css}
		>
			{type === "image" &&
				(shape.picture ? (
					<img
						src={pictureUrl(shape.picture)}
						alt={shape.text ?? ""}
						draggable={false}
						style={{ objectFit: shape.fit ?? "cover" }}
					/>
				) : (
					<svg className="cross" preserveAspectRatio="none" viewBox="0 0 10 10" aria-hidden="true">
						<path d="M0 0 10 10M10 0 0 10" />
					</svg>
				))}
			{type === "icon" && (
				<svg viewBox="0 0 24 24" strokeWidth={style.borderWidth} aria-hidden="true">
					<path d={MOCKUP_ICONS[shape.icon ?? "star"]} />
				</svg>
			)}
			{type === "path" && (
				<svg viewBox={`0 0 ${shape.w} ${shape.h}`} strokeWidth={style.borderWidth} aria-hidden="true">
					<path d={stretched(shape)} fill={shape.fill ? fill : "none"} />
				</svg>
			)}
			{type === "instance" && <InstanceParts shape={shape} path={path} within={within} />}
			{writes(type) && !props.hideText && !shape.picture && shape.text && (
				<Words text={shape.text} path={path} />
			)}
		</div>
	);
});

function Words({ text, path }: { text: string; path?: string }) {
	const { typed } = use(Drawing);
	return path && typed?.has(path) ? null : <span>{text}</span>;
}

/** Only has pairs of numbers, x then y, so that its line keeps the same thickness everywhere. */
function stretched({ path = "", w, h }: Shape): string {
	let across = false;
	return path.replace(/-?[\d.]+/g, (n) => {
		across = !across;
		return String(+((+n * (across ? w : h)) / 100).toFixed(2));
	});
}

function InstanceParts({ shape, path, within }: { shape: Shape; path?: string; within: readonly string[] }) {
	const { design, swaps } = use(Drawing);
	const of = (path && swaps?.get(path)) || shape.of;
	const component = design.screens.find((s) => s.component && s.id === of);
	// Another state of it keeps the texts written on this one.
	const texts =
		component && of !== shape.of ? carried(shape.texts, componentOf(design, shape), component) : shape.texts;
	if (!component || within.includes(component.id) || within.length >= MAX_DEPTH)
		return <span className="lost">{t("lostComponent")}</span>;
	return (
		<div
			className="parts"
			style={{ background: component.fill && !shape.fill ? cssColor(component.fill) : undefined }}
		>
			{inside(texts === shape.texts ? shape : { ...shape, texts }, component).map((part) => (
				<ShapeView
					key={part.id}
					shape={part}
					within={[...within, component.id]}
					{...(path ? { path: `${path}/${part.id}` } : {})}
				/>
			))}
		</div>
	);
}

/** The colors a screen is drawn with, and its size. */
export const screenStyle = (design: Design, screen: MockupScreen, dark = false): CSSProperties => ({
	...palette(design.colors, dark),
	width: screen.w,
	height: screen.h,
	background: cssColor(screen.fill || "#ffffff"),
});

/** A screen drawn small, only to look at. */
export function Thumbnail(props: { design: Design; screen: MockupScreen; width: number; height: number }) {
	const { design, screen, width, height } = props;
	const scale = Math.min(width / screen.w, height / screen.h);
	return (
		<div
			className="thumbnail"
			style={{ width: screen.w * scale, height: screen.h * scale }}
			aria-hidden="true"
		>
			<Drawing value={{ design }}>
				<div className="screen" style={{ ...screenStyle(design, screen), scale: String(scale) }}>
					{screen.elements.map((shape) => (
						<ShapeView key={shape.id} shape={shape} />
					))}
				</div>
			</Drawing>
		</div>
	);
}

// ---------- the list ----------

export function MockupsView() {
	const { mockupsVersion } = useStore();
	const phone = usePhone();
	const [mockups, setMockups] = useKept<Mockup[] | null>("mockups", null);
	const [archived, setArchived] = useKept("mockups archived", false);
	const [dialog, setDialog] = useState<"add" | "new" | "ai" | null>(null);
	const list = useKeptScroll("mockups", mockups !== null);

	useEffect(() => {
		let current = true;
		// Someone drawing saves often, so wait for a pause.
		const timer = setTimeout(
			() =>
				void attempt(async () => {
					const found = await api<Mockup[]>("GET", `/mockups${archived ? "?archived=1" : ""}`);
					if (current) setMockups(found);
				}),
			mockups ? 300 : 0,
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [mockupsVersion, archived]);

	const add = (
		<>
			{dialog === "new" && <NewMockup onClose={() => setDialog(null)} />}
			{dialog === "ai" && (
				<DescribeToAI
					title={t("drawWithAI")}
					label={t("describeMockup")}
					example={t("describeExample")}
					draft={(what) => t("drawDraft", { what })}
					onClose={() => setDialog(null)}
				/>
			)}
		</>
	);
	const about = (mockup: Mockup) => (
		<>
			{mockup.screens === 1 ? t("oneScreen") : t("screenCount", { n: mockup.screens })}
			{" · "}
			{nameOf(mockup.updatedBy)}, {ago(mockup.updatedAt)}
		</>
	);
	const none =
		mockups?.length === 0 &&
		(archived ? (
			<Empty title={t("noResults")} />
		) : (
			<Empty icon="mockup" title={t("noMockups")} hint={t("noMockupsHint")}></Empty>
		));

	return (
		<div className="page">
			{phone ? (
				<FirstTop title={t("mockups")}>
					<AddToTop label={t("add")} onClick={() => setDialog("add")} />
				</FirstTop>
			) : (
				<header className="page-head row">
					<h1 className="grow">{t("mockups")}</h1>
					<button type="button" onClick={() => setDialog("ai")}>
						{t("askAgent")}
					</button>
					<button type="button" className="primary" onClick={() => setDialog("new")}>
						<Icon name="plus" />
						{t("newMockup")}
					</button>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className="gallery-page">
					{archived && <p className="muted shown-archived">{t("showArchived")}</p>}
					{none}
					<ul className={`gallery ${(mockups?.length ?? 0) > 2 ? "led" : ""}`}>
						{mockups?.map((mockup, index) => (
							<li key={mockup.id}>
								<Link href={projectPath(`/mockups?id=${mockup.id}`)}>
									<Cover mockup={mockup} large={index === 0} />
									<span className="cover-title">{mockup.title}</span>
									<span className="muted">{about(mockup)}</span>
								</Link>
							</li>
						))}
					</ul>
					{mockups && (
						<button type="button" className="link archives" onClick={() => setArchived(!archived)}>
							{t(archived ? "backToList" : "seeArchived")}
						</button>
					)}
				</div>
			</div>
			{dialog === "add" && (
				<Choices
					title={t("add")}
					onClose={() => setDialog(null)}
					items={[
						{ icon: "mockup", label: t("newMockup"), action: () => setDialog("new") },
						{ icon: "edit", label: t("askAgent"), action: () => setDialog("ai") },
					]}
				/>
			)}
			{add}
		</div>
	);
}

/** The first screens of a canvas, as large as its place in the list allows. */
function Cover({ mockup, large }: { mockup: Mockup; large: boolean }) {
	const place = useRef<HTMLSpanElement>(null);
	const [size, setSize] = useState<{ width: number; height: number } | null>(null);
	useLayoutEffect(() => {
		const box = place.current;
		if (!box) return;
		const observer = new ResizeObserver(([entry]) => {
			const { width, height } = entry!.contentRect;
			setSize({ width: Math.round(width), height: Math.round(height) });
		});
		observer.observe(box);
		return () => observer.disconnect();
	}, []);
	const screens = mockup.design.screens;
	// Tall screens go side by side, as one alone would leave the cover empty.
	const first = screens[0];
	const tall = first && first.h > first.w;
	const shown = tall ? screens.slice(0, size && size.width > 420 ? 3 : 2) : screens.slice(0, 1);
	return (
		<span className="cover" ref={place} data-large={large || undefined}>
			{size &&
				shown.map((screen) => (
					<Thumbnail
						key={screen.id}
						design={mockup.design}
						screen={screen}
						width={(size.width - 12 * (shown.length - 1)) / shown.length}
						height={size.height}
					/>
				))}
		</span>
	);
}

function NewMockup({ onClose }: { onClose: () => void }) {
	const go = useGo();
	const [title, setTitle] = useState("");
	const [size, setSize] = useState<keyof typeof SIZES>("phone");
	return (
		<Dialog title={t("newMockup")} onClose={onClose}>
			<Form
				submit="create"
				onCancel={onClose}
				action={async () => {
					const [w, h] = SIZES[size];
					const screen: MockupScreen = { id: newId(), name: t("screenN", { n: 1 }), w, h, elements: [] };
					const made = await api<Mockup>("POST", "/mockups", { title, design: { screens: [screen] } });
					await go(`/mockups?id=${made.id}`);
					onClose();
				}}
			>
				<Field
					name="title"
					label="mockupTitle"
					value={title}
					onInput={setTitle}
					maxLength={LIMITS.title}
					autoFocus
				/>
				<div className="field">
					<span className="label">{t("mockupSize")}</span>
					<div className="segmented">
						{(Object.keys(SIZES) as (keyof typeof SIZES)[]).map((name) => (
							<button key={name} type="button" aria-pressed={size === name} onClick={() => setSize(name)}>
								{t(name)}
							</button>
						))}
					</div>
				</div>
			</Form>
		</Dialog>
	);
}

/** Nothing draws by itself here: it prepares a message for an agent, whose owner decides when it runs. */
export function DescribeToAI(props: {
	title: string;
	label: string;
	example?: string;
	draft: (what: string) => string;
	onClose: () => void;
}) {
	const [what, setWhat] = useState("");
	return (
		<Dialog title={props.title} onClose={props.onClose}>
			<label className="field describe">
				<span className="label">{props.label}</span>
				<textarea
					rows={4}
					value={what}
					autoFocus
					maxLength={LIMITS.message - 500}
					placeholder={props.example}
					onChange={(event) => setWhat(event.currentTarget.value)}
				/>
			</label>
			<PickAgent hint="drawWithAIHint" draft={props.draft(what.trim())} onClose={props.onClose} />
		</Dialog>
	);
}
