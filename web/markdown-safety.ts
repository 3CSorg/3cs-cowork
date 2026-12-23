export function markdownClasses(value: string) {
	return value
		.split(/\s+/)
		.filter((name) => name === "mention" || /^hljs-[a-zA-Z0-9_-]+$/.test(name))
		.join(" ");
}

/** Code blocks, list items and table rows are parsed on their own, so they do not add up. */
function longestParagraph(source: string): number {
	let longest = 0;
	let length = 0;
	let fence = "";
	let table = false;
	for (const line of source.split("\n")) {
		const mark = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1] ?? "";
		if (fence) {
			if (mark.startsWith(fence) && line.trim() === mark) fence = "";
			continue;
		}
		if (mark) {
			fence = mark;
			length = 0;
			table = false;
			continue;
		}
		if (!line.trim()) {
			length = 0;
			table = false;
			continue;
		}
		if (/^ {0,3}\|[ \t]*:?-+:?[ \t]*\|[ \t:|-]*$/.test(line)) table = true;
		if (/^[ \t]*[-*+][ \t]/.test(line) || (table && /^ {0,3}\|/.test(line))) length = 0;
		length += line.length + 1;
		longest = Math.max(longest, length);
	}
	return longest;
}

/** Parsing this could freeze the page. */
export function tooHeavy(source: string): boolean {
	// Inline tokenizers repeatedly scan the rest of a paragraph. Keep the
	// full text visible without parsing unusually long runs synchronously.
	if (longestParagraph(source) > 16_384) return true;
	// Avoid recursing through a long run of blockquotes even on a large stack.
	return /^(?:[ \t]{0,4}>){128}/m.test(source);
}

export function renderMarkdown(source: string, render: (source: string) => string): string | null {
	if (tooHeavy(source)) return null;
	try {
		return render(source);
	} catch {
		// Other nested Markdown can also exhaust the parser's stack.
		return null;
	}
}
