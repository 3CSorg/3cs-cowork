"use client";

import { type CSSProperties, memo, useEffect, useState } from "react";
import Link from "next/link";
import { FONT, LINE_HEIGHT, SIZES, look, newId } from "./design.ts";
import { PickAgent } from "./dialogs.tsx";
import { ago, t } from "./i18n.ts";
import { LIMITS } from "./shared.ts";
import type { Mockup, MockupScreen, Shape } from "./shared.ts";
import { api, attempt, nameOf, projectPath, useStore } from "./store.ts";
import {
	AddButton,
	Choices,
	Dialog,
	Empty,
	Field,
	Form,
	Top,
	useGo,
	useKept,
	useKeptScroll,
	usePhone,
} from "./ui.tsx";

// ---------- drawing ----------

const PLACES = { left: "flex-start", center: "center", right: "flex-end" } as const;

export const ShapeView = memo(function ShapeView({ shape, hideText }: { shape: Shape; hideText?: boolean }) {
	const style = look(shape);
	const css: CSSProperties = {
		left: shape.x,
		top: shape.y,
		width: shape.w,
		height: shape.h,
		padding: `0 ${style.pad}px`,
		alignItems: shape.type === "text" ? "flex-start" : "center",
		justifyContent: PLACES[style.align],
		borderRadius: shape.type === "ellipse" ? "50%" : style.radius,
		background: style.fill,
		boxShadow: `inset 0 0 0 1px ${style.border}`,
		color: style.color,
		font: `${style.bold ? 650 : 400} ${style.size}px/${LINE_HEIGHT} ${FONT}`,
		textAlign: style.align,
	};
	return (
		<div className={`shape ${shape.type}`} data-id={shape.id} style={css}>
			{shape.type === "image" && (
				<svg preserveAspectRatio="none" viewBox="0 0 10 10" aria-hidden="true">
					<path d="M0 0 10 10M10 0 0 10" />
				</svg>
			)}
			{!hideText && shape.text && <span>{shape.text}</span>}
		</div>
	);
});

/** A screen drawn small, only to look at. */
export function Thumbnail({
	screen,
	width,
	height,
}: {
	screen: MockupScreen;
	width: number;
	height: number;
}) {
	const scale = Math.min(width / screen.w, height / screen.h);
	return (
		<div
			className="thumbnail"
			style={{ width: screen.w * scale, height: screen.h * scale }}
			aria-hidden="true"
		>
			<div
				className="screen"
				style={{
					width: screen.w,
					height: screen.h,
					background: screen.fill || "#ffffff",
					scale: String(scale),
				}}
			>
				{screen.elements.map((shape) => (
					<ShapeView key={shape.id} shape={shape} />
				))}
			</div>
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
			{t("editedBy", { name: nameOf(mockup.updatedBy), time: ago(mockup.updatedAt) })}
		</>
	);
	const none =
		mockups?.length === 0 &&
		(archived ? (
			<Empty title={t("noResults")} />
		) : (
			<Empty icon="mockup" title={t("noMockups")} hint={t("noMockupsHint")}>
				{phone && (
					<button type="button" onClick={() => setArchived(true)}>
						{t("seeArchived")}
					</button>
				)}
			</Empty>
		));

	if (phone)
		return (
			<div className="page">
				<Top back title={t("mockups")} />
				<div className="scroll with-add" {...list}>
					{archived && (
						<p className="filtered">
							<span className="grow">{t("showArchived")}</span>
							<button type="button" className="link" onClick={() => setArchived(false)}>
								{t("showAll")}
							</button>
						</p>
					)}
					{none}
					<ul className="lines ruled">
						{mockups?.map((mockup) => (
							<li key={mockup.id}>
								<Link className="line" href={projectPath(`/mockups?id=${mockup.id}`)}>
									<span className="mini">
										{mockup.design.screens[0] && (
											<Thumbnail screen={mockup.design.screens[0]} width={64} height={64} />
										)}
									</span>
									<span className="grow">
										<span className="line-name wrap">{mockup.title}</span>
										<span className="line-text wrap">{about(mockup)}</span>
									</span>
								</Link>
							</li>
						))}
					</ul>
					{!archived && !none && (
						<button type="button" className="line muted" onClick={() => setArchived(true)}>
							{t("seeArchived")}
						</button>
					)}
				</div>
				<AddButton label={t("add")} onClick={() => setDialog("add")} />
				{dialog === "add" && (
					<Choices
						title={t("add")}
						onClose={() => setDialog(null)}
						items={[
							{ icon: "mockup", label: t("newMockup"), action: () => setDialog("new") },
							{ icon: "edit", label: t("drawWithAI"), action: () => setDialog("ai") },
						]}
					/>
				)}
				{add}
			</div>
		);
	return (
		<div className="page">
			<header className="page-head row">
				<h1 className="grow">{t("mockups")}</h1>
				<button type="button" onClick={() => setDialog("ai")}>
					{t("drawWithAI")}
				</button>
				<button type="button" className="primary" onClick={() => setDialog("new")}>
					{t("newMockup")}
				</button>
			</header>
			<div className="scroll">
				<div className="column wide">
					<div className="doc-tools">
						<label className="check">
							<input
								type="checkbox"
								checked={archived}
								onChange={(event) => setArchived(event.currentTarget.checked)}
							/>
							{t("showArchived")}
						</label>
					</div>
					{none}
					<ul className="mockup-list">
						{mockups?.map((mockup) => (
							<li key={mockup.id}>
								<Link href={projectPath(`/mockups?id=${mockup.id}`)}>
									<span className="cover">
										{mockup.design.screens.map((screen) => (
											<Thumbnail key={screen.id} screen={screen} width={196} height={150} />
										))}
									</span>
									<span className="strong">{mockup.title}</span>
									<span className="muted">{about(mockup)}</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
			</div>
			{add}
		</div>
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
