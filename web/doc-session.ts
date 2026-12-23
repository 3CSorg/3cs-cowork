"use client";

import { useEffect, useReducer, useState } from "react";
import { errorText } from "./i18n.ts";
import type { Doc, DocComment } from "./shared.ts";
import { ApiError, api, attempt, showToast, state, update, useStore } from "./store.ts";
import { mergeText } from "./text-merge.ts";

/** Where a comment is now. */
export interface Anchor {
	id: number;
	quote: string;
	before: string;
}

/** The open doc. It saves by itself, and combines what I write with what others save meanwhile. */
export class DocSession {
	/** What the server has, as far as we know. */
	server: Doc | null = null;
	body = "";
	missing = false;
	status: "saved" | "saving" | "failed" = "saved";
	/** The visual editor: it shows text that came from elsewhere, and knows where the comments went. */
	editor: { show: (body: string) => void; anchors: () => Anchor[] } | null = null;
	private readonly id: number;
	private readonly redraw: () => void;
	private latest = 0;
	private running: Promise<void> | null = null;
	private timer = 0;

	constructor(id: number, redraw: () => void) {
		this.id = id;
		this.redraw = redraw;
	}

	get dirty(): boolean {
		return this.server !== null && this.body !== this.server.body;
	}

	heard(rev: number): void {
		this.latest = Math.max(this.latest, rev);
		void this.sync();
	}

	write(body: string): void {
		if (body === this.body) return;
		this.body = body;
		this.keep();
		if (this.dirty) this.status = "saving";
		this.redraw();
		clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.sync(), 700);
	}

	/** Changes that are not about the text go straight to the server, after the text. */
	async put(change: { title?: string; folder?: string; covers?: string[]; body?: string; note?: string }) {
		for (let again = 2; ; again--) {
			await this.sync();
			if (this.dirty || !this.server) throw new ApiError("server_error");
			const { rev, title, folder, body } = this.server;
			try {
				const base = { baseRev: rev, title, folder, body };
				return this.take(await api<Doc>("PUT", `/docs/${this.id}`, { ...base, ...change }));
			} catch (error) {
				if (!(error instanceof ApiError && error.code === "doc_conflict") || again === 0) throw error;
				this.latest = Math.max(this.latest, rev + 1);
			}
		}
	}

	/** So that leaving the page, or a lost connection, loses nothing. */
	private keep(): void {
		const had = state.docDrafts.has(this.id);
		if (this.dirty) state.docDrafts.set(this.id, { was: this.server!.body, body: this.body });
		else state.docDrafts.delete(this.id);
		if (had !== this.dirty) update();
	}

	private take(latest: Doc): void {
		const kept = this.server ? { was: this.server.body, body: this.body } : state.docDrafts.get(this.id);
		const merged = kept ? mergeText(kept.was ?? latest.body, kept.body, latest.body) : latest.body;
		const changed = merged !== this.body;
		this.server = latest;
		this.latest = Math.max(this.latest, latest.rev);
		this.body = merged;
		this.keep();
		if (changed) this.editor?.show(merged);
		this.redraw();
	}

	/** Reads and saves until both sides are the same. Only one runs at a time. */
	sync(): Promise<void> {
		return (this.running ??= this.settle().finally(() => {
			this.running = null;
			this.redraw();
		}));
	}

	private async settle(): Promise<void> {
		if (this.missing) return;
		clearTimeout(this.timer);
		try {
			while (!this.server || this.latest > this.server.rev || this.dirty) {
				if (!this.server || this.latest > this.server.rev) {
					const found = await api<Doc>("GET", `/docs/${this.id}`);
					// Asking again for a version that does not exist would never end.
					this.latest = found.rev;
					this.take(found);
				} else {
					await this.save(this.server);
					if (this.dirty) await new Promise((resolve) => setTimeout(resolve, 500));
				}
			}
			this.status = "saved";
		} catch (error) {
			const code = error instanceof ApiError ? error.code : "server_error";
			if (!(error instanceof ApiError)) console.error(error);
			if (code === "not_found") this.missing = true;
			else if (this.status !== "failed") showToast(errorText(code));
			this.status = "failed";
			// Trying the same thing again only helps when the server was the problem.
			if (code === "server_error") this.timer = window.setTimeout(() => void this.sync(), 4000);
		}
	}

	private async save(server: Doc): Promise<void> {
		const { body } = this;
		const { rev, title, folder } = server;
		try {
			const saved = await api<Doc>("PUT", `/docs/${this.id}`, {
				baseRev: rev,
				title,
				folder,
				body,
				live: true,
				anchors: this.editor?.anchors() ?? [],
			});
			this.server = saved;
			this.latest = Math.max(this.latest, saved.rev);
			this.keep();
		} catch (error) {
			if (!(error instanceof ApiError && error.code === "doc_conflict")) throw error;
			this.latest = Math.max(this.latest, rev + 1); // Read theirs first.
		}
	}
}

export function useDocSession(id: number): DocSession {
	const { docRevs, docsVersion, online } = useStore();
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	const [session] = useState(() => new DocSession(id, redraw));
	const rev = docRevs.get(id) ?? 0;
	useEffect(() => session.heard(rev), [session, rev]);
	useEffect(() => {
		// Updates sent while we were offline are lost, so look again.
		if (online && session.server) session.heard(session.server.rev + 1);
	}, [session, online]);
	useEffect(() => {
		// A push can put this doc in doubt without changing it. Several often come together.
		const timer = setTimeout(() => session.server && session.heard(session.server.rev + 1), 1500);
		return () => clearTimeout(timer);
	}, [session, docsVersion]);
	useEffect(() => () => void session.sync(), [session]);
	return session;
}

/** A conversation about a passage. */
export interface DocTalk {
	first: DocComment;
	answers: DocComment[];
}

export function useDocTalks(id: number): DocTalk[] {
	const { docComments, online } = useStore();
	const [all, setAll] = useState<DocComment[]>([]);
	const version = docComments.get(id) ?? 0;
	useEffect(() => {
		if (!online) return;
		let current = true;
		void attempt(async () => {
			const found = await api<DocComment[]>("GET", `/docs/${id}/comments`);
			if (current) setAll(found);
		});
		return () => {
			current = false;
		};
	}, [id, version, online]);
	const [talks, setTalks] = useState<DocTalk[]>([]);
	useEffect(
		() =>
			setTalks(
				all
					.filter((c) => c.parentId === null)
					.map((first) => ({ first, answers: all.filter((c) => c.parentId === first.id) })),
			),
		[all],
	);
	return talks;
}

// ---------- who else is here ----------

const STAYS = 25_000;
const BEAT = 10_000;

/** The others who have this doc open, and where their cursor is. */
export function useOthers(id: number): { memberId: number; at: number | null }[] {
	const { docHere } = useStore();
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	useEffect(() => {
		const timer = setInterval(redraw, 5000);
		return () => clearInterval(timer);
	}, []);
	const now = Date.now();
	return [...(docHere.get(id) ?? [])]
		.filter(([memberId, { seen }]) => memberId !== state.boot?.me.id && now - seen < STAYS)
		.map(([memberId, { at }]) => ({ memberId, at }));
}

/** Tells the others where I am. Returns what to call when the cursor moves. */
export function useHere(id: number): (at: number | null) => void {
	const [here] = useState(() => {
		let at: number | null = null;
		let sent = 0;
		let timer = 0;
		const send = (left = false) => {
			sent = Date.now();
			// Nobody needs to know when this fails.
			void api("POST", `/docs/${id}/here`, { at, left }).catch(() => {});
		};
		return {
			send,
			move: (next: number | null) => {
				if (next === at) return;
				at = next;
				clearTimeout(timer);
				timer = window.setTimeout(() => send(), Math.max(0, sent + 800 - Date.now()));
			},
			stop: () => clearTimeout(timer),
		};
	});
	useEffect(() => {
		const visible = () => document.visibilityState === "visible";
		if (visible()) here.send();
		const timer = setInterval(() => visible() && here.send(), BEAT);
		return () => {
			clearInterval(timer);
			here.stop();
			here.send(true);
		};
	}, [here]);
	return here.move;
}
