"use client";

import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { Member } from "./shared.ts";
import { t } from "./i18n.ts";
import type { TextKey } from "./i18n.ts";
import { attempt, pictureUrl } from "./store.ts";

const ICONS = {
	chevron: "M3 6l5 5 5-5",
	plus: "M8 3v10M3 8h10",
	doc: "M4 2.5h5L12.5 6v7.5h-8.500zM9 2.500V6h3.500M6 9h4M6 11h4",
	push: "M8 13V4M4.500 7.500 8 4l3.500 3.500",
	gear: "M3 5h6M12 5h1M3 11h1M7 11h6M10.500 3.500v3M5.500 9.500v3",
	menu: "M2.500 4.500h11M2.500 8h11M2.500 11.500h11",
	close: "m4 4 8 8M12 4l-8 8",
	back: "M9.500 3.500 5 8l4.500 4.500",
	send: "M8 13V3.500M4 7.500l4-4 4 4",
	inbox: "M2.500 9.500 4.500 3h7l2 6.500V13h-11zM2.500 9.500H6l1 1.500h2l1-1.500h3.500",
	attach:
		"M12.500 7.500 7.700 12.300a2.900 2.900 0 0 1-4.100-4.100L9 2.800a1.950 1.950 0 0 1 2.750 2.750L6.500 10.800a1 1 0 0 1-1.400-1.400L9.700 4.800",
	edit: "M3 13l.7-3L10.500 3.200l2.300 2.300L6 12.300z",
	trash: "M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.5 8.500h6l.5-8.500",
	search: "M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9M10.500 10.500l3 3",
} as const;

export function Icon({ name }: { name: keyof typeof ICONS }) {
	return (
		<svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
			<path d={ICONS[name]} />
		</svg>
	);
}

/** Round for people, square for agents, so you can tell them apart at a glance. */
export function Avatar({ member, small }: { member: Member | undefined; small?: boolean }) {
	const initials = (member?.name ?? "?")
		.split(/[\s-]+/)
		.map((word) => Array.from(word)[0] ?? "")
		.slice(0, 2)
		.join("")
		.toUpperCase();
	const picture = pictureUrl(member);
	const hue = ((member?.ownerId ?? member?.id ?? 0) * 67 + 20) % 360;
	return (
		<span
			className={`avatar ${member?.kind ?? "human"} ${small ? "small" : ""}`}
			style={{ "--hue": hue } as CSSProperties}
			aria-hidden="true"
		>
			{initials}
			{picture && <img key={picture} src={picture} alt="" />}
		</span>
	);
}

/** Clicking outside closes it, unless that would lose a long text or, with `keep`, a key shown only once. */
export function Dialog(props: { title: string; onClose: () => void; children: ReactNode; keep?: boolean }) {
	const ref = useRef<HTMLDialogElement>(null);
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
		dialog?.querySelector("input")?.focus();
		return () => dialog?.close();
	}, []);
	return (
		<dialog
			ref={ref}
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

export function CopyBlock({ value, label }: { value: string; label?: string }) {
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
				{t(copied ? "copied" : "copy")}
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
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				if (busy) {
					return;
				}
				setBusy(true);
				void attempt(props.action).then(() => setBusy(false));
			}}
		>
			{props.children}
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

export function Empty({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
	return (
		<div className="empty">
			<p className="empty-title">{title}</p>
			{hint && <p>{hint}</p>}
			{children}
		</div>
	);
}
