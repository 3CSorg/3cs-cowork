import { it } from "node:test";
import assert from "node:assert/strict";
import { Fragment, type Node } from "prosemirror-model";
import { read, schema, toMarkdown } from "../web/doc-format.ts";

const N = schema.nodes;
/** Replaces one block, as typing in it would. */
const edit = (doc: Node, at: number, ...next: Node[]) => {
	const nodes: Node[] = [];
	doc.forEach((node, _, i) => (i === at ? nodes.push(...next) : nodes.push(node)));
	return doc.copy(Fragment.from(nodes));
};
const paragraph = (...content: Node[]) => N.paragraph.create(null, content);
const text = (words: string, ...marks: string[]) =>
	schema.text(
		words,
		marks.map((name) => schema.mark(name)),
	);
/** The Markdown of a doc that was typed in the editor, block by block. */
const written = (...blocks: Node[]) =>
	toMarkdown(N.doc.create(null, blocks), { lead: "", blocks: [], crlf: false }).text.trimEnd();

const ODD = `

Title
=====
Right *under* __it__,  with   spaces  \nand a break \\* &hellip; &amp;

* star
* list
    1) deep
    2) list

      with a paragraph

+ [ ] to do
+ [x] done

| a|b |
|:-:|---|
|1<br>2 | \`x\\|y\` |
<div align="center">

**html**
</div>

[ref]: https://example.com "Title"
See [this][ref] and ![out](https://example.com/a.png) <https://a.example>

~~~js title="x"
code
~~~
> quote
continued

***
![Home](mockup:3#home)


`;

it("gives back a doc exactly as it was written", () => {
	const more = [
		"",
		"\n",
		"a",
		"# a\nb",
		"a\n\n\n\nb\n",
		"\ta\n\tb\n\nc",
		"1. a\n\n2. b\n",
		"a  \nb",
		"- a\n- b\n\n\n- c\n",
	];
	for (const source of [ODD, ODD.replaceAll("\n", "\r\n"), ...more]) {
		const { doc, origin } = read(source);
		doc.check();
		assert.equal(toMarkdown(doc, origin).text, source);
	}
});

it("only rewrites the block that changed", () => {
	const { doc, origin } = read(ODD);
	for (let i = 0; i < doc.childCount; i++) {
		const next = toMarkdown(edit(doc, i, paragraph(text("New words"))), origin).text;
		const raw = origin.blocks[i]!.raw;
		const at = ODD.indexOf(raw);
		assert.ok(next.startsWith(ODD.slice(0, at).trimEnd()), `${i} before`);
		assert.ok(next.endsWith(ODD.slice(at + raw.length).trimStart()), `${i} after`);
		assert.ok(next.includes("New words"));
	}
	const heading = N.heading.create({ level: 1 }, text("Other"));
	assert.ok(toMarkdown(edit(doc, 0, heading), origin).text.startsWith("\n\n# Other\nRight"));
	// Typed again as it was: the source comes back too.
	const same = edit(doc, 0, N.heading.create({ level: 1 }, text("Title")));
	assert.equal(toMarkdown(same, origin).text, ODD);
});

it("writes text that means the same once read", () => {
	const hard = [
		"# not a title",
		"- not a list",
		"1. nor this",
		"12) nor this",
		"> no quote",
		"---",
		"===",
		"2 * 3 * 4",
		"*stars* and **more**",
		"snake_case and _this_",
		"a [link](x) or [ ] box",
		"[ ] box",
		"<b>no html</b>",
		"&amp; &lt;",
		"`tick` \\ slash",
		"~~no~~",
		"| a | b |",
		"a < b > c",
		"https://example.com/a_b_c",
		"+",
		"1.",
		"\\",
	];
	for (const words of hard) {
		const back = read(written(paragraph(text(words)))).doc;
		assert.equal(back.childCount, 1, words);
		assert.equal(back.firstChild!.type.name, "paragraph", words);
		assert.equal(back.textContent, words);
	}
});

it("writes marks, lists and tables the usual way", () => {
	assert.equal(
		written(paragraph(text("a "), text("bold ", "strong"), text("both", "strong", "em"), text(" end"))),
		"a **bold *both*** end",
	);
	assert.equal(written(paragraph(text("trailing ", "strong"), text("x"))), "**trailing** x");
	assert.equal(written(paragraph(text("a`b", "code"))), "``a`b``");
	const link = schema.mark("link", { href: "https://a.example/x" });
	assert.equal(written(paragraph(schema.text("https://a.example/x", [link]))), "https://a.example/x");
	assert.equal(written(paragraph(schema.text("here", [link]))), "[here](https://a.example/x)");
	const item = (words: string, checked: boolean | null = null, ...more: Node[]) =>
		N.list_item.create({ checked }, [paragraph(text(words)), ...more]);
	const inner = N.ordered_list.create(null, [item("x"), item("y")]);
	assert.equal(
		written(
			N.bullet_list.create(null, [item("a", true), item("b", null, inner)]),
			N.bullet_list.create(null, [item("c")]),
		),
		"- [x] a\n- b\n  1. x\n  2. y\n\n* c",
	);
	const cell = (words: string, align = null as string | null) =>
		N.table_header!.create({ align }, paragraph(text(words)));
	const row = (...cells: Node[]) => N.table_row!.create(null, cells);
	assert.equal(
		written(N.table!.create(null, [row(cell("a|b", "right"), cell("c")), row(cell("1"), cell("2"))])),
		"| a\\|b | c |\n| --: | --- |\n| 1 | 2 |",
	);
	assert.equal(written(paragraph(), paragraph(text("a")), paragraph(), paragraph(text("b"))), "a\n\nb");
	assert.equal(
		written(N.code_block.create({ lang: "md" }, text("```\nx\n```"))),
		"````md\n```\nx\n```\n````",
	);
});
