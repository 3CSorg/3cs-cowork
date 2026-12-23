import assert from "node:assert/strict";
import { it } from "node:test";
import { EditorState, TextSelection } from "prosemirror-state";
import { read, toMarkdown } from "../web/doc-format.ts";
import { locate, quoteOf, showText } from "../web/doc-text.ts";

const change = (from: string, to: string, cursorAfter = "") => {
	const { doc, origin } = read(from);
	const state = EditorState.create({ doc });
	const tr = state.tr;
	if (cursorAfter) tr.setSelection(TextSelection.create(doc, locate(doc, cursorAfter, "")!.to));
	const next = showText(tr, origin, to);
	tr.doc.check();
	const at = tr.selection.head;
	return { text: toMarkdown(tr.doc, next).text, before: tr.doc.textBetween(0, at, "\n") };
};

it("shows what others wrote without moving the cursor", () => {
	const doc = "# One\n\nHello *big* world\n\n- a\n- b\n\n| x | y |\n| - | - |\n| 1 | 2 |\n";
	const texts = [
		doc,
		"",
		"New\n",
		"Start\n\n" + doc,
		doc + "\nEnd\n",
		doc.replace("big", "very big"),
		doc.replace("# One", "## One"),
		doc.replace("- a\n- b", "1. a\n2. b"),
		doc.replace("| 1 | 2 |", "| 1 | 2 |\n| 3 | 4 |"),
		doc.replace("Hello *big* world\n\n", ""),
		"aab\n\n" + doc.replace("world", "wworld"),
		"> quote\n\n```js\nlet a\n```\n\n---\n\n<div>raw</div>\n",
	];
	for (const a of texts) for (const b of texts) assert.equal(change(a, b).text, b);
	assert.equal(
		change(doc, "Start\n\n" + doc.replace("One", "Two"), "Hello big").before,
		"Start\nTwo\nHello big",
	);
});

it("finds a passage again, even among the same words", () => {
	const { doc } = read("The door.\n\nA door, **the door** and a door.");
	const range = locate(doc, "door", "and a ")!;
	assert.deepEqual(quoteOf(doc, range), { quote: "door", before: "The door.\nA door, the door and a " });
	assert.equal(doc.textBetween(range.from, range.to), "door");
	const across = locate(doc, "door.\nA door", "")!;
	assert.equal(doc.textBetween(across.from, across.to, "\n"), "door.\nA door");
	// Agents quote the Markdown.
	assert.ok(locate(doc, "**the door** and", ""));
	assert.equal(locate(doc, "window", ""), null);
});
