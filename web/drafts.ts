import type { DocDraft } from "./store.ts";
import type { Message } from "./shared.ts";

/** What someone was writing in a project. */
export interface Drafts {
	drafts: Map<number, string>;
	replies: Map<number, Message>;
	docDrafts: Map<number, DocDraft>;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFIX = "cowork-drafts-";
const keyOf = (project: string) => PREFIX + project;

/** Another project opens on a fresh page. This tab keeps what was being written in the one it leaves. */
export function keepDrafts(store: Store, project: string, { drafts, replies, docDrafts }: Drafts): void {
	const written = [...drafts].filter(([, text]) => text.trim());
	if (written.length + replies.size + docDrafts.size === 0) return store.removeItem(keyOf(project));
	store.setItem(keyOf(project), JSON.stringify([written, [...replies], [...docDrafts]]));
}

/** Gives them back, once. */
export function takeDrafts(store: Store, project: string): Drafts | null {
	const kept = store.getItem(keyOf(project));
	if (!kept) return null;
	store.removeItem(keyOf(project));
	const [drafts, replies, docDrafts] = JSON.parse(kept);
	return { drafts: new Map(drafts), replies: new Map(replies), docDrafts: new Map(docDrafts) };
}

/** After signing out, nothing written stays on the device. */
export function forgetDrafts(store: Storage): void {
	for (const key of Object.keys(store)) if (key.startsWith(PREFIX)) store.removeItem(key);
}

/** Adds a prepared request after what is already written, without repeating it. */
export function addToDraft(written: string | undefined, request: string): string {
	if (!written?.trim()) return request;
	return written.includes(request) ? written : `${written.trimEnd()}\n\n${request}`;
}
