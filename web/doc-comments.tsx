"use client";

import { useMemo, useState } from "react";
import { AskCheck } from "./dialogs.tsx";
import type { DocTalk } from "./doc-session.ts";
import { ago, t } from "./i18n.ts";
import { One, Write } from "./mockup-comments.tsx";
import { api, attempt } from "./store.ts";
import { type Hunk, diff } from "./text-merge.ts";

/** A passage that was just chosen, to comment on. */
export interface Passage {
	quote: string;
	before: string;
}

export function DocComments(props: {
	id: number;
	talks: DocTalk[];
	open: number | null;
	onOpen: (id: number | null) => void;
	fresh: Passage | null;
	onDone: (made: number | null) => void;
	/** The ones whose passage is gone. */
	lost: number[];
	/** What I just wrote must be there before a suggestion goes in. */
	settle: () => Promise<void>;
}) {
	const { id, talks, open, fresh, lost } = props;
	const [closed, setClosed] = useState(false);
	const [asking, setAsking] = useState<number | null>(null);
	const shown = talks.filter(({ first }) => (first.state !== "open") === closed || first.id === open);
	const send = (body: string, more: object, then?: (made: number) => void) =>
		attempt(async () => {
			const { id: made } = await api<{ id: number }>("POST", `/docs/${id}/comments`, { body, ...more });
			then?.(made);
		});
	const check = (comment: number, again: boolean) =>
		void attempt(() => api("POST", `/doc-comments/${comment}/check`, { open: again }));
	return (
		<section className="comments">
			{fresh ? (
				<article className="open">
					<p className="passage">{fresh.quote}</p>
					<Write label={t("writeComment")} send={(body) => send(body, fresh, props.onDone)} />
					<button type="button" className="quiet small" onClick={() => props.onDone(null)}>
						{t("cancel")}
					</button>
				</article>
			) : (
				<p className="muted">{t("docCommentHint")}</p>
			)}
			{talks.some(({ first }) => first.state !== "open") && (
				<label className="check">
					<input
						type="checkbox"
						checked={closed}
						onChange={(event) => setClosed(event.currentTarget.checked)}
					/>
					{t("showResolved")}
				</label>
			)}
			{shown.map(({ first, answers }) => (
				<article key={first.id} className={open === first.id ? "open" : ""}>
					<button type="button" className="quiet comment-top" onClick={() => props.onOpen(first.id)}>
						<span className={first.replacement === null ? "passage" : "strong"}>
							{first.replacement === null
								? first.quote
								: t(
										first.state === "accepted"
											? "suggestionAccepted"
											: first.state === "refused"
												? "suggestionRefused"
												: "suggestion",
									)}
						</span>
						<span className="muted">{ago(first.createdAt)}</span>
					</button>
					{first.state === "open" && lost.includes(first.id) && (
						<p className="muted">{t("docCommentGone")}</p>
					)}
					{first.replacement !== null && <Difference was={first.quote} next={first.replacement} />}
					{[first, ...answers].map((c) => (
						// Resolving keeps the answers of others. Deleting would not.
						<One key={c.id} comment={c} fixed={c === first && answers.length > 0} path="doc-comments" />
					))}
					{first.replacement !== null && first.state === "open" && (
						<div className="row">
							<button
								type="button"
								className="primary small"
								onClick={() =>
									void attempt(async () => {
										await props.settle();
										await api("POST", `/doc-comments/${first.id}/accept`);
									})
								}
							>
								{t("acceptSuggestion")}
							</button>
							<button type="button" className="small" onClick={() => check(first.id, false)}>
								{t("refuseSuggestion")}
							</button>
						</div>
					)}
					{open === first.id && (
						<>
							<Write label={t("reply")} send={(body) => send(body, { parentId: first.id })} />
							<div className="row">
								<button type="button" className="quiet small" onClick={() => setAsking(first.id)}>
									{t("askAgent")}
								</button>
								{first.state !== "accepted" && (first.replacement === null || first.state !== "open") && (
									<button
										type="button"
										className="small"
										onClick={() => check(first.id, first.state !== "open")}
									>
										{t(first.state === "open" ? "resolveComment" : "reopenComment")}
									</button>
								)}
							</div>
						</>
					)}
				</article>
			))}
			{asking !== null && (
				<AskCheck draft={t("askComment", { id, comment: asking })} onClose={() => setAsking(null)} />
			)}
		</section>
	);
}

/** What a suggestion takes out and puts in, word by word. */
function Difference({ was, next }: { was: string; next: string }) {
	const parts = useMemo(() => {
		const words = (text: string): string[] => text.match(/\s+|\S+/g) ?? [];
		const [a, b] = [words(was), words(next)];
		const list: { kind: "same" | "del" | "ins"; text: string }[] = [];
		let at = 0;
		// Changes with only a space between them read better as one.
		const hunks: Hunk[] = [];
		for (const hunk of diff(a, b)) {
			const last = hunks.at(-1);
			if (
				last &&
				!a
					.slice(last.from + last.length, hunk.from)
					.join("")
					.trim()
			) {
				last.length = hunk.from + hunk.length - last.from;
				last.added = hunk.at + hunk.added - last.at;
			} else hunks.push({ ...hunk });
		}
		for (const hunk of hunks) {
			list.push({ kind: "same", text: a.slice(at, hunk.from).join("") });
			list.push({ kind: "del", text: a.slice(hunk.from, hunk.from + hunk.length).join("") });
			list.push({ kind: "ins", text: b.slice(hunk.at, hunk.at + hunk.added).join("") });
			at = hunk.from + hunk.length;
		}
		list.push({ kind: "same", text: a.slice(at).join("") });
		return list.filter((part) => part.text);
	}, [was, next]);
	return (
		<p className="difference">
			{parts.map(({ kind, text }, i) =>
				kind === "del" ? <del key={i}>{text}</del> : kind === "ins" ? <ins key={i}>{text}</ins> : text,
			)}
		</p>
	);
}
