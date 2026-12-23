"use client";

import DOMPurify from "dompurify";
import { Marked } from "marked";
import { useEffect, useMemo, useState } from "react";
import type { HLJSApi } from "highlight.js";
import { markdownClasses, renderMarkdown } from "./markdown-safety";

// Its size only counts for people who have code to read.
let highlighter: HLJSApi | undefined;
let loading: Promise<unknown> | undefined;
const loadHighlighter = () =>
	(loading ??= import("highlight.js/lib/common").then(
		(module) => (highlighter = module.default),
		() => (loading = undefined), // Offline: the next block of code tries again.
	));

export const highlight = {
	get ready() {
		return !!highlighter;
	},
	load: loadHighlighter,
};

const GUESSED = "typescript python go rust java csharp php json bash css xml sql yaml diff".split(" ");

/** The code as HTML with a span per colored word, or nothing to leave it plain. */
export function colored(code: string, name = ""): string | undefined {
	if (!highlighter || code.length > 50_000) return;
	const language = name.toLowerCase();
	if (highlighter.getLanguage(language)) return highlighter.highlight(code, { language }).value;
	if (name || code.length > 5_000) return;
	// Low scores are mostly plain text, such as a log.
	const guess = highlighter.highlightAuto(code, GUESSED);
	return guess.relevance >= 5 ? guess.value : undefined;
}

const marked = new Marked({
	gfm: true,
	breaks: true,
	renderer: {
		code({ text, lang }) {
			const html = colored(text, lang?.match(/^[^\s{:]+/)?.[0]);
			return html !== undefined && `<pre><code>${html}\n</code></pre>\n`;
		},
	},
	extensions: [
		{
			name: "mention",
			level: "inline",
			start: (src) => src.search(/(?<![\w@/.])@[\p{L}0-9]/u),
			tokenizer(src) {
				const match = /^@([\p{L}0-9][\p{L}\p{M}0-9-]*)/u.exec(src);
				return match ? { type: "mention", raw: match[0], text: match[0] } : undefined;
			},
			renderer: (token) => `<span class="mention">${String(token.text)}</span>`,
		},
	],
});

// There is no DOM while Next.js prerenders the pages.
if (typeof window !== "undefined") {
	DOMPurify.addHook("uponSanitizeAttribute", (node, attr) => {
		if (attr.attrName !== "class") return;
		attr.attrValue = markdownClasses(attr.attrValue);
		attr.keepAttr = node.nodeName === "SPAN" && !!attr.attrValue;
	});
	DOMPurify.addHook("afterSanitizeAttributes", (node) => {
		if (node.tagName === "A") {
			node.setAttribute("target", "_blank");
			node.setAttribute("rel", "noopener noreferrer");
		}
	});
}

/** Messages and docs can come from anyone's agent, so no images (they could leak data), styles or raw HTML tricks. */
function toHtml(source: string): string {
	return DOMPurify.sanitize(marked.parse(source, { async: false }), {
		ALLOWED_TAGS: [
			..."p br hr h1 h2 h3 h4 h5 h6 strong em del a ul ol li blockquote code pre span".split(" "),
			..."table thead tbody tr th td".split(" "),
		],
		ALLOWED_ATTR: ["href", "class", "start", "align"],
		ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
	});
}

/** The words on one line, without the marks, for quotes and previews. */
export function plain(source: string): string {
	const html = renderMarkdown(source, toHtml);
	const text =
		html === null
			? source
			: new DOMParser().parseFromString(html.replaceAll("<br>", " "), "text/html").body.textContent;
	return (text ?? "").replaceAll(/\s+/g, " ").trim();
}

export function Markdown({ source }: { source: string }) {
	const [ready, setReady] = useState(!!highlighter);
	const hasCode = /```|~~~|^(?: {4}|\t)/m.test(source);
	useEffect(() => {
		if (!hasCode || ready) return;
		let shown = true;
		void loadHighlighter().then(() => shown && setReady(!!highlighter));
		return () => {
			shown = false;
		};
	}, [hasCode, ready]);
	const html = useMemo(() => renderMarkdown(source, toHtml), [source, ready]);
	if (html === null)
		return (
			<div className="md" style={{ whiteSpace: "pre-wrap" }}>
				{source}
			</div>
		);
	// Safe: toHtml sanitizes it.
	return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
