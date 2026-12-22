"use client";

import DOMPurify from "dompurify";
import { Marked } from "marked";
import { useMemo } from "react";

const marked = new Marked({
	gfm: true,
	breaks: true,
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
	const page = new DOMParser().parseFromString(toHtml(source).replaceAll("<br>", " "), "text/html");
	return (page.body.textContent ?? "").replaceAll(/\s+/g, " ").trim();
}

export function Markdown({ source }: { source: string }) {
	const html = useMemo(() => toHtml(source), [source]);
	// Safe: toHtml sanitizes it.
	return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
