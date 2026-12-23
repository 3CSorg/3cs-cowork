"use client";

import { useEffect, useReducer, useState } from "react";
import { equal, merge } from "./design.ts";
import { settle } from "./stacks.ts";
import type { Design, Mockup } from "./shared.ts";
import { ApiError, api, showToast, useStore } from "./store.ts";
import { errorText } from "./i18n.ts";

interface Step {
	before: Design;
	after: Design;
}

/**
 * The mockup being edited. It saves by itself, and combines what I do with what others save meanwhile,
 * element by element.
 */
export class MockupDraft {
	/** What the server has, as far as we know. */
	server: Mockup | null = null;
	design: Design = { screens: [] };
	title = "";
	missing = false;
	status: "saved" | "saving" | "failed" = "saved";
	private readonly id: number;
	private readonly redraw: () => void;
	private latest = 0;
	private past: Step[] = [];
	private future: Step[] = [];
	/** Changes with the same label in a row, such as typing, are undone together. */
	private label = "";
	private labelAt = 0;
	private running = false;
	private timer = 0;

	constructor(id: number, redraw: () => void) {
		this.id = id;
		this.redraw = redraw;
	}

	get canUndo(): boolean {
		return this.past.length > 0;
	}
	get canRedo(): boolean {
		return this.future.length > 0;
	}
	/** The title to save. It cannot be empty. */
	private get newTitle(): string {
		return this.title.trim() || (this.server?.title ?? "");
	}
	get dirty(): boolean {
		return (
			this.server !== null && (this.newTitle !== this.server.title || !equal(this.design, this.server.design))
		);
	}

	/** Someone, maybe me, saved this version. */
	heard(rev: number): void {
		this.latest = Math.max(this.latest, rev);
		void this.sync();
	}

	change(next: Design, label = ""): void {
		if (next === this.design) return;
		next = settle(next, this.design);
		const now = Date.now();
		const last = this.past.at(-1);
		if (label && label === this.label && now - this.labelAt < 1500 && last) last.after = next;
		else this.past = [...this.past.slice(-99), { before: this.design, after: next }];
		this.label = label;
		this.labelAt = now;
		this.future = [];
		this.set(next);
	}

	rename(title: string): void {
		this.title = title;
		this.set(this.design);
	}

	undo(): void {
		const step = this.past.pop();
		if (!step) return;
		this.future.push(step);
		this.label = "";
		this.set(merge(step.after, step.before, this.design));
	}

	redo(): void {
		const step = this.future.pop();
		if (!step) return;
		this.past.push(step);
		this.label = "";
		this.set(merge(step.before, step.after, this.design));
	}

	/** A restored version gets a note, which also keeps the one before it in the history. */
	async restore(design: Design, title: string, note: string): Promise<void> {
		await this.sync();
		if (this.dirty || !this.server) throw new ApiError("server_error");
		const saved = await api<Mockup>("PUT", `/mockups/${this.id}`, {
			baseRev: this.server.rev,
			title,
			design,
			note,
		});
		this.past = [...this.past, { before: this.design, after: saved.design }];
		this.future = [];
		this.label = "";
		this.take(saved);
	}

	private set(design: Design): void {
		this.design = design;
		if (this.dirty) this.status = "saving";
		this.redraw();
		clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.sync(), 600);
	}

	private take(latest: Mockup): void {
		if (this.server) {
			const merged = merge(this.server.design, this.design, latest.design);
			if (merged !== this.design) this.label = "";
			// Both of us may have moved things in the same row.
			this.design = merged === latest.design ? merged : settle(merged, latest.design);
			if (this.newTitle === this.server.title) this.title = latest.title;
		} else {
			this.design = latest.design;
			this.title = latest.title;
		}
		this.server = latest;
		this.latest = latest.rev;
	}

	/** Reads and saves until both sides are the same. Only one runs at a time. */
	async sync(): Promise<void> {
		if (this.running || this.missing) return;
		this.running = true;
		clearTimeout(this.timer);
		try {
			while (!this.server || this.latest > this.server.rev || this.dirty) {
				if (!this.server || this.latest > this.server.rev) {
					this.take(await api<Mockup>("GET", `/mockups/${this.id}`));
				} else {
					await this.save(this.server);
					// Someone is typing: save now and then, not on every key.
					if (this.dirty) await new Promise((resolve) => setTimeout(resolve, 400));
				}
				this.redraw();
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
		this.running = false;
		this.redraw();
	}

	private async save(server: Mockup): Promise<void> {
		const { design, newTitle: title } = this;
		try {
			const saved = await api<Mockup>("PUT", `/mockups/${this.id}`, { baseRev: server.rev, title, design });
			this.server = { ...saved, title, design };
		} catch (error) {
			if (!(error instanceof ApiError && error.code === "doc_conflict")) throw error;
			this.latest = server.rev + 1; // Read theirs first.
		}
	}
}

export function useDraft(id: number): MockupDraft {
	const { mockupRevs, online } = useStore();
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	const [draft] = useState(() => new MockupDraft(id, redraw));
	const rev = mockupRevs.get(id) ?? 0;
	useEffect(() => draft.heard(rev), [draft, rev]);
	useEffect(() => {
		// Updates sent while we were offline are lost, so look again.
		if (online && draft.server) draft.heard(draft.server.rev + 1);
	}, [draft, online]);
	useEffect(() => {
		const leaving = (event: BeforeUnloadEvent) => {
			if (!draft.dirty) return;
			void draft.sync();
			event.preventDefault();
		};
		addEventListener("beforeunload", leaving);
		return () => {
			removeEventListener("beforeunload", leaving);
			void draft.sync();
		};
	}, [draft]);
	return draft;
}
