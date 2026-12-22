export function markdownClasses(value: string) {
	return value
		.split(/\s+/)
		.filter((name) => name === "mention" || /^hljs-[a-zA-Z0-9_-]+$/.test(name))
		.join(" ");
}

export function renderMarkdown(source: string, render: (source: string) => string): string | null {
	// Avoid recursing through a long run of blockquotes even on a large stack.
	if (/^(?:[ \t]{0,4}>){128}/m.test(source)) return null;
	try {
		return render(source);
	} catch {
		// Other nested Markdown can also exhaust the parser's stack.
		return null;
	}
}
