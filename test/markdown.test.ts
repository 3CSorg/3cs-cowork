import { it } from "node:test";
import assert from "node:assert/strict";
import { Marked } from "marked";
import { markdownClasses, renderMarkdown } from "../web/markdown-safety.ts";

it("keeps only mention and syntax highlighting classes", () => {
	assert.equal(markdownClasses("scrim toast context-menu"), "");
	assert.equal(
		markdownClasses("mention\ttoast hljs-keyword hljs-title\nmenu"),
		"mention hljs-keyword hljs-title",
	);
	assert.equal(markdownClasses("mention-x hljs- hljs-x!"), "");
});

it("falls back to plain text when Markdown nesting exceeds the parser stack", () => {
	const parser = new Marked();
	const render = (source: string) => parser.parse(source, { async: false });
	assert.equal(renderMarkdown(">".repeat(8000) + "<b>hello</b>", render), null);
	assert.equal(
		renderMarkdown("hello", () => {
			throw new RangeError();
		}),
		null,
	);
	assert.equal(renderMarkdown("**hello**", render), "<p><strong>hello</strong></p>\n");
});

it("keeps oversized paragraphs out of the synchronous Markdown parser", () => {
	const parse = () => "parsed";
	assert.equal(renderMarkdown("a!".repeat(100_000), parse), null);
	assert.equal(renderMarkdown("a!\n".repeat(60_000), parse), null);
	assert.equal(renderMarkdown("A normal paragraph.\n\n".repeat(4000), parse), "parsed");
});
