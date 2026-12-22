export function markdownClasses(value: string) {
	return value
		.split(/\s+/)
		.filter((name) => name === "mention" || /^hljs-[a-zA-Z0-9_-]+$/.test(name))
		.join(" ");
}

export function renderMarkdown(source: string, render: (source: string) => string): string | null {
	// Inline tokenizers repeatedly scan the rest of a paragraph. Keep the
	// full text visible without parsing unusually long runs synchronously.
	if (source.length > 16_384 && source.split(/\r?\n[ \t]*\r?\n/).some((part) => part.length > 16_384))
		return null;
	// Avoid recursing through a long run of blockquotes even on a large stack.
	if (/^(?:[ \t]{0,4}>){128}/m.test(source)) return null;
	try {
		return render(source);
	} catch {
		// Other nested Markdown can also exhaust the parser's stack.
		return null;
	}
}
