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
const RECENT = "cowork.emoji";
const FAVORITES = "cowork.emoji.favorites";
const MAX_FAVORITES = 30;

function stored(key: string): string[] {
	try {
		const list: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
		return Array.isArray(list) ? list.filter((e): e is string => typeof e === "string") : [];
	} catch {
		return []; // Storage can be blocked, or hold something else.
	}
}

function store(key: string, list: string[]): void {
	try {
		localStorage.setItem(key, JSON.stringify(list));
	} catch {
		// Without storage, the usual ones stay.
	}
}

/** The last ones used on this device, filled up with the usual ones. */
const recentEmoji = () => [...new Set([...stored(RECENT), ...USUAL])].slice(0, 16);

const remember = (emoji: string) => store(RECENT, [...new Set([emoji, ...recentEmoji()])].slice(0, 16));

/** Favorites first. This device keeps a copy of them, so a menu does not wait for the server. */
const quickEmoji = () => [...new Set([...stored(FAVORITES), ...recentEmoji()])].slice(0, 6);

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

export function EmojiPicker(props: { title: string; onPick: (emoji: string) => void; onClose: () => void }) {
	const { title, onPick, onClose } = props;
	const [groups, setGroups] = useState<Entry[][] | null>(null);
	const [search, setSearch] = useState("");
	const [recent] = useState(recentEmoji);
	const [favorites, setFavorites] = useState(() => stored(FAVORITES));
	/** Picking an emoji then adds it to the favorites, or removes it. */
	const [choosing, setChoosing] = useState(false);
	const keep = (list: string[]) => {
		store(FAVORITES, list);
		setFavorites(list);
	};
	useEffect(() => {
		// Close to 2000 emoji, so they only load when needed.
		void attempt(async () => {
			setGroups((await import("./emoji.json")).default as Entry[][]);
		});
		// They may have changed on another device. Without the server, the copy will do.
		api<{ emoji: string[] }>("GET", "/favorites").then(
			({ emoji }) => keep(emoji),
			() => {},
		);
	}, []);
	const pick = (emoji: string) => {
		if (!choosing) {
			onClose();
			remember(emoji);
			return onPick(emoji);
		}
		const next = favorites.includes(emoji)
			? favorites.filter((e) => e !== emoji)
			: [...favorites, emoji].slice(-MAX_FAVORITES);
		keep(next);
		void attempt(() => api("PUT", "/favorites", { emoji: next }));
	};
	const column = currentLang() === "fr" ? 2 : 1;
	const words = useMemo(
		() => groups?.flat().map((entry) => ({ entry, text: ` ${simple(entry[column]).replaceAll("|", " ")}` })),
		[groups, column],
	);
	const asked = simple(search).split(/\s+/).filter(Boolean);
	const found =
		asked.length > 0 &&
		words
			?.filter(({ text }) => asked.every((w) => text.includes(` ${w}`)))
			// Its own name first, before those it only relates to.
			.sort((a, b) => Number(b.text.startsWith(` ${asked[0]}`)) - Number(a.text.startsWith(` ${asked[0]}`)));

	const named = (list: string[]) =>
		list.map((e) => groups?.flat().find(([emoji]) => emoji === e) ?? ([e, e, e] satisfies Entry));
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
						aria-pressed={choosing ? favorites.includes(emoji) : undefined}
						onClick={() => pick(emoji)}
					>
						{emoji}
					</button>
				);
			})}
		</div>
	);

	return (
		<Dialog title={title} className="emoji-picker" onClose={onClose}>
			<div className="emoji-head">
				<div className="emoji-search">
					<input
						type="search"
						data-later
						placeholder={t("findEmoji")}
						aria-label={t("findEmoji")}
						value={search}
						onChange={(event) => setSearch(event.currentTarget.value)}
					/>
					<button
						type="button"
						className="quiet square"
						aria-pressed={choosing}
						aria-label={t("editFavorites")}
						title={t("editFavorites")}
						onClick={() => setChoosing(!choosing)}
					>
						<Icon name="star" />
					</button>
				</div>
				{choosing && <p className="hint">{t("favoritesHint")}</p>}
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
						{favorites.length > 0 && (
							<>
								<h3>{t("emojiFavorites")}</h3>
								{cells(named(favorites))}
							</>
						)}
						<h3>{t("emojiRecent")}</h3>
						{cells(named(recent))}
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
