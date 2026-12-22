"use client";

import { useEffect, useMemo, useState } from "react";
import { type TextKey, currentLang, t } from "./i18n.ts";
import type { Message } from "./shared.ts";
import { addMessages, api, attempt, nameOf, state } from "./store.ts";
import { Dialog, Icon } from "./ui.tsx";

/** An emoji, then its name and other words for it, in English and in French. */
type Entry = [emoji: string, en: string, fr: string];

const GROUPS: [icon: string, name: TextKey][] = [
	["😀", "emojiSmileys"],
	["👋", "emojiPeople"],
	["🐵", "emojiNature"],
	["🍇", "emojiFood"],
	["🚗", "emojiTravel"],
	["🎉", "emojiActivities"],
	["💡", "emojiObjects"],
	["💯", "emojiSymbols"],
	["🇫🇷", "emojiFlags"],
];

const USUAL = ["👍", "❤️", "😂", "🎉", "👀", "✅"];
const KEY = "cowork.emoji";

/** The last ones used on this device, filled up with the usual ones. */
export function quickEmoji(count = 6): string[] {
	let recent: unknown = [];
	try {
		recent = JSON.parse(localStorage.getItem(KEY) ?? "[]");
	} catch {
		// Storage can be blocked, or hold something else.
	}
	const known = Array.isArray(recent) ? recent.filter((e): e is string => typeof e === "string") : [];
	return [...new Set([...known, ...USUAL])].slice(0, count);
}

function remember(emoji: string): void {
	try {
		localStorage.setItem(KEY, JSON.stringify([...new Set([emoji, ...quickEmoji(18)])].slice(0, 18)));
	} catch {
		// Without storage, the usual ones stay.
	}
}

export const reacted = (message: Message, emoji: string): boolean =>
	message.reactions.some((r) => r.emoji === emoji && r.memberIds.includes(state.boot?.me.id ?? 0));

export function react(message: Message, emoji: string, on = !reacted(message, emoji)): void {
	if (on) remember(emoji);
	void attempt(async () => {
		addMessages(message.roomId, [
			await api<Message>("PUT", `/messages/${message.id}/reactions`, { emoji, on }),
		]);
	});
}

export function Reactions({ message, onAdd }: { message: Message; onAdd: () => void }) {
	if (message.reactions.length === 0) return null;
	return (
		<div className="reactions">
			{message.reactions.map(({ emoji, memberIds }) => {
				const names = memberIds.map(nameOf).join(", ");
				return (
					<button
						key={emoji}
						type="button"
						className="reaction"
						aria-pressed={reacted(message, emoji)}
						aria-label={`${emoji} ${names}`}
						title={names}
						onClick={() => react(message, emoji)}
					>
						<span className="emoji">{emoji}</span>
						{memberIds.length}
					</button>
				);
			})}
			<button type="button" className="reaction" aria-label={t("react")} title={t("react")} onClick={onAdd}>
				<Icon name="smile" />
			</button>
		</div>
	);
}

/** The first row of a message's menu. */
export function QuickReactions({ message, onDone }: { message: Message; onDone: () => void }) {
	return (
		<div className="quick-reactions">
			{quickEmoji().map((emoji) => (
				<button
					key={emoji}
					type="button"
					role="menuitemcheckbox"
					aria-checked={reacted(message, emoji)}
					className="quiet emoji"
					onClick={() => {
						onDone();
						react(message, emoji);
					}}
				>
					{emoji}
				</button>
			))}
		</div>
	);
}

/** Without accents, so "etoile" finds "étoile". */
const simple = (text: string) =>
	text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("œ", "oe").replaceAll("’", "'");

export function EmojiPicker({ message, onClose }: { message: Message; onClose: () => void }) {
	const [groups, setGroups] = useState<Entry[][] | null>(null);
	const [search, setSearch] = useState("");
	const [recent] = useState(() => quickEmoji(18));
	useEffect(() => {
		// Close to 2000 emoji, so they only load when needed.
		void attempt(async () => {
			setGroups((await import("./emoji.json")).default as Entry[][]);
		});
	}, []);
	const column = currentLang() === "fr" ? 2 : 1;
	const words = useMemo(
		() => groups?.flat().map((entry) => ({ entry, text: ` ${simple(entry[column]).replaceAll("|", " ")}` })),
		[groups, column],
	);
	const asked = simple(search).split(/\s+/).filter(Boolean);
	const found = asked.length > 0 && words?.filter(({ text }) => asked.every((w) => text.includes(` ${w}`)));

	const cells = (entries: Entry[]) => (
		<div className="emoji-grid">
			{entries.map((entry) => {
				const [emoji] = entry;
				const name = entry[column].split("|")[0];
				return (
					<button
						key={emoji}
						type="button"
						className="quiet emoji"
						title={name}
						aria-label={name}
						onClick={() => {
							onClose();
							react(message, emoji, true);
						}}
					>
						{emoji}
					</button>
				);
			})}
		</div>
	);

	return (
		<Dialog title={t("react")} className="emoji-picker" onClose={onClose}>
			<div className="emoji-head">
				<input
					type="search"
					data-later
					placeholder={t("findEmoji")}
					aria-label={t("findEmoji")}
					value={search}
					onChange={(event) => setSearch(event.currentTarget.value)}
				/>
				<nav aria-label={t("emojiKinds")}>
					{GROUPS.map(([icon, name]) => (
						<button
							key={name}
							type="button"
							className="quiet emoji"
							title={t(name)}
							aria-label={t(name)}
							onClick={() => {
								setSearch("");
								requestAnimationFrame(() => document.getElementById(name)?.scrollIntoView());
							}}
						>
							{icon}
						</button>
					))}
				</nav>
			</div>
			<div className="emoji-list">
				{found ? (
					found.length > 0 ? (
						cells(found.map(({ entry }) => entry))
					) : (
						<p className="muted">{t("noEmoji")}</p>
					)
				) : (
					<>
						<h3>{t("emojiRecent")}</h3>
						{cells(recent.map((e) => groups?.flat().find(([emoji]) => emoji === e) ?? [e, e, e]))}
						{groups?.map((entries, i) => (
							<section key={GROUPS[i][1]} id={GROUPS[i][1]}>
								<h3>{t(GROUPS[i][1])}</h3>
								{cells(entries)}
							</section>
						))}
					</>
				)}
			</div>
		</Dialog>
	);
}
