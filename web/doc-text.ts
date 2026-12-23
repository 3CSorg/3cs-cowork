/** Where things are in an open doc, and how text from elsewhere gets in it. No page here, so tests can use it. */

import { Fragment, type Node, Slice } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import { type Origin, read, toMarkdown } from "./doc-format.ts";
import { diff } from "./text-merge.ts";

export const QUOTE = 1000;
export const BEFORE = 40;

/** Changes the open doc into another text, touching only what is different: the cursor stays where it was. */
export function showText(tr: Transaction, origin: Origin, source: string): Origin {
	const next = read(source);
	const old = toMarkdown(tr.doc, origin).blocks;
	const places: { from: number; to: number; node: Node; raw: string }[] = [];
	tr.doc.forEach((node, from, i) => {
		// Empty lines are not in the text, so nobody else can have changed them.
		if (old[i]) places.push({ from, to: from + node.nodeSize, node, raw: old[i]! });
	});
	const fresh = next.origin.blocks;
	const hunks = diff(
		places.map((place) => place.raw),
		fresh.map((block) => block.raw),
	);
	for (const { from, length, at, added } of hunks.reverse()) {
		if (length === added) {
			for (let i = length - 1; i >= 0; i--) {
				const place = places[from + i]!;
				within(tr, place.node, place.from, fresh[at + i]!.node);
			}
			continue;
		}
		const nodes = fresh.slice(at, at + added).map((block) => block.node);
		const start = places[from]?.from ?? places[from - 1]?.to ?? 0;
		const end = length > 0 ? places[from + length - 1]!.to : start;
		if (nodes.length === 0 && start === 0 && end === tr.doc.content.size) nodes.push(next.doc.firstChild!);
		tr.replace(start, end, new Slice(Fragment.from(nodes), 0, 0));
	}
	// A new doc is one empty line. It goes once there is text.
	if (places.length === 0 && fresh.length > 0) {
		const last = tr.doc.lastChild!;
		if (last.childCount === 0 && last.isTextblock && tr.doc.childCount > fresh.length)
			tr.delete(tr.doc.content.size - last.nodeSize, tr.doc.content.size);
	}
	return next.origin;
}

function within(tr: Transaction, old: Node, from: number, next: Node): void {
	if (old.eq(next)) return;
	if (!old.isLeaf && old.sameMarkup(next)) {
		const start = old.content.findDiffStart(next.content);
		const end = old.content.findDiffEnd(next.content);
		if (start !== null && end) {
			// The two ends can overlap, as when a letter is doubled.
			const over = Math.max(0, start - Math.min(end.a, end.b));
			try {
				tr.replace(from + 1 + start, from + 1 + end.a + over, next.slice(start, end.b + over));
				return;
			} catch {
				// Too different: the whole block then.
			}
		}
	}
	tr.replaceWith(from, from + old.nodeSize, next);
}

/** The text of a doc with, for each character, where it is. Blocks are on their own lines. */
function flat(doc: Node): { text: string; at: number[] } {
	let text = "";
	const at: number[] = [];
	const add = (words: string, from: number, step: number) => {
		for (let i = 0; i < words.length; i++) at.push(from + i * step);
		text += words;
	};
	doc.descendants((node, pos) => {
		if (node.isTextblock && text) add("\n", pos, 0);
		if (node.isText) add(node.text!, pos, 1);
		else if (node.type.name === "hard_break") add("\n", pos, 1);
	});
	return { text, at };
}

export interface Range {
	from: number;
	to: number;
}

/** What a comment keeps of the passage it is on. */
export function quoteOf(doc: Node, { from, to }: Range): { quote: string; before: string } {
	const { text, at } = flat(doc);
	let start = at.findIndex((pos) => pos >= from);
	if (start < 0) start = text.length;
	let end = at.findIndex((pos) => pos >= to);
	if (end < 0) end = text.length;
	const quote = text.slice(start, Math.min(end, start + QUOTE)).replace(/^\s+|\s+$/g, "");
	start = text.indexOf(quote, start);
	return { quote, before: text.slice(Math.max(0, start - BEFORE), start) };
}

/** Finds a passage again: of all the places with these words, the one where the text before is most alike. */
export function locate(doc: Node, quote: string, before: string): Range | null {
	const { text, at } = flat(doc);
	const find = (words: string): Range | null => {
		if (!words.trim()) return null;
		let best: { start: number; alike: number } | null = null;
		for (let start = text.indexOf(words); start >= 0; start = text.indexOf(words, start + 1)) {
			let alike = 0;
			while (alike < before.length && text[start - 1 - alike] === before.at(-1 - alike)) alike++;
			if (!best || alike > best.alike) best = { start, alike };
		}
		return best && { from: at[best.start]!, to: at[best.start + words.length - 1]! + 1 };
	};
	const found = find(quote);
	if (found) return found;
	// An agent quotes the Markdown.
	const plain = flat(read(quote).doc).text;
	return plain === quote ? null : find(plain);
}
