"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Box, boxOf, find } from "./design.ts";
import { ago, t } from "./i18n.ts";
import type { Design, MockupComment } from "./shared.ts";
import { api, attempt, memberById, nameOf, state, useStore } from "./store.ts";
import { Avatar, Icon } from "./ui.tsx";

/** Where a comment that is not written yet will go. */
export interface Pinned {
	target: string;
	x: number;
	y: number;
}

/** A conversation: what was pinned, then the answers. */
export interface Talk {
	first: MockupComment;
	answers: MockupComment[];
}

export function useComments(id: number): Talk[] {
	const { mockupComments, online } = useStore();
	const [all, setAll] = useState<MockupComment[]>([]);
	const version = mockupComments.get(id) ?? 0;
	useEffect(() => {
		if (!online) return;
		let current = true;
		void attempt(async () => {
			const found = await api<MockupComment[]>("GET", `/mockups/${id}/comments`);
			if (current) setAll(found);
		});
		return () => {
			current = false;
		};
	}, [id, version, online]);
	return all
		.filter((c) => c.parentId === null)
		.map((first) => ({ first, answers: all.filter((c) => c.parentId === first.id) }));
}

/** Where a pin is on the canvas. It follows what it is on, and is nowhere once that is gone. */
export function pinAt(design: Design, { target, x, y }: Pinned): Box | null {
	const found = find(design, target);
	if (!found) return null;
	const box = boxOf(found);
	return { x: box.x + Math.min(x, box.w), y: box.y + Math.min(y, box.h), w: 0, h: 0 };
}

export function Comments(props: {
	id: number;
	design: Design;
	talks: Talk[];
	/** The conversation that is open. */
	open: number | null;
	onOpen: (id: number | null) => void;
	/** Where a new one goes. */
	fresh: Pinned | null;
	onDone: () => void;
}) {
	const { id, design, talks, open, fresh } = props;
	const [resolved, setResolved] = useState(false);
	const shown = talks.filter(({ first }) => first.resolved === resolved || first.id === open);
	const send = (body: string, more: object) =>
		attempt(() => api("POST", `/mockups/${id}/comments`, { body, ...more }));
	return (
		<section className="comments">
			{fresh ? (
				<Write
					label={t("writeComment")}
					send={async (body) => {
						const sent = await send(body, fresh);
						if (sent) props.onDone();
						return sent;
					}}
				/>
			) : (
				<p className="muted">{t("commentHint")}</p>
			)}
			{talks.some(({ first }) => first.resolved) && (
				<label className="check">
					<input
						type="checkbox"
						checked={resolved}
						onChange={(event) => setResolved(event.currentTarget.checked)}
					/>
					{t("showResolved")}
				</label>
			)}
			{shown.map(({ first, answers }) => (
				<article key={first.id} className={open === first.id ? "open" : ""}>
					<button type="button" className="quiet comment-top" onClick={() => props.onOpen(first.id)}>
						<span className="strong">{find(design, first.target)?.screen.name ?? t("commentGone")}</span>
						<span className="muted">{ago(first.createdAt)}</span>
					</button>
					{[first, ...answers].map((c) => (
						// Resolving keeps the answers of others. Deleting would not.
						<One key={c.id} comment={c} fixed={c === first && answers.length > 0} />
					))}
					{open === first.id && (
						<>
							<Write label={t("reply")} send={(body) => send(body, { parentId: first.id })} />
							<button
								type="button"
								onClick={() =>
									void attempt(() =>
										api("POST", `/mockup-comments/${first.id}/check`, { resolved: !first.resolved }),
									)
								}
							>
								{t(first.resolved ? "reopenComment" : "resolveComment")}
							</button>
						</>
					)}
				</article>
			))}
		</section>
	);
}

/** One message, on a canvas or a doc. `path` is where it can be deleted. */
export function One(props: {
	comment: Pick<MockupComment, "id" | "authorId" | "body">;
	fixed: boolean;
	path?: string;
}) {
	const { comment, fixed, path = "mockup-comments" } = props;
	const author = memberById(comment.authorId);
	const me = state.boot?.me.id;
	const mine = comment.authorId === me || (author?.ownerId != null && author.ownerId === me);
	return (
		<div className="comment">
			<Avatar member={author} size="small" />
			<div className="grow">
				<span className="strong">{nameOf(comment.authorId)}</span>
				<p>{comment.body}</p>
			</div>
			{mine && !fixed && (
				<button
					type="button"
					className="quiet square"
					aria-label={t("deleteComment")}
					title={t("deleteComment")}
					onClick={() => void attempt(() => api("DELETE", `/${path}/${comment.id}`))}
				>
					<Icon name="trash" />
				</button>
			)}
		</div>
	);
}

export function Write(props: { label: string; send: (body: string) => Promise<boolean> }) {
	const [body, setBody] = useState("");
	const sending = useRef(false);
	const submit = async (event?: FormEvent) => {
		event?.preventDefault();
		if (!body.trim() || sending.current) return;
		sending.current = true;
		if (await props.send(body.trim())) setBody("");
		sending.current = false;
	};
	return (
		<form className="write" onSubmit={(event) => void submit(event)}>
			<textarea
				rows={2}
				autoFocus
				value={body}
				maxLength={2000}
				placeholder={props.label}
				aria-label={props.label}
				onChange={(event) => setBody(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void submit();
				}}
			/>
			<button type="submit" className="primary small" disabled={!body.trim()}>
				{t("send")}
			</button>
		</form>
	);
}
