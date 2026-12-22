/**
 * What is under a page in the browser's history. The Back arrow, the system's Back gesture and the browser's
 * Back button then do the same thing: return to where the person came from.
 */

interface Trail {
	/** How many pages of the app are under this one. A direct link has none. */
	depth: number;
	/** The path of the one just under. */
	from: string | null;
}

type Entries = Pick<History, "state" | "pushState" | "replaceState">;

const START: Trail = { depth: 0, from: null };

export function trail(entries: Entries = history): Trail {
	return (entries.state as { cowork?: Trail } | null)?.cowork ?? START;
}

/** Notes the trail in every entry, whoever adds it. It stays there after a reload. `leave` gives the path left. */
export function follow(entries: Entries, leave: () => string): void {
	const { pushState, replaceState } = entries;
	entries.pushState = (data, unused, url) => {
		const cowork: Trail = { depth: trail(entries).depth + 1, from: leave() };
		pushState.call(entries, { ...data, cowork }, unused, url);
	};
	entries.replaceState = (data, unused, url) =>
		replaceState.call(entries, { ...data, cowork: trail(entries) }, unused, url);
}

/** The list a page belongs to, when nothing else is under it. The five tabs belong to none. */
export function parentOf(address: string): string | null {
	const { pathname, searchParams } = new URL(address, "http://app");
	switch (pathname) {
		case "/room":
		case "/search":
		case "/more":
			return "/";
		case "/mockups":
			return searchParams.has("id") ? "/mockups" : null;
		case "/docs":
			return searchParams.has("id") ? "/docs" : null;
		case "/pushes":
		case "/status":
		case "/people":
			return "/more";
		default:
			return null;
	}
}

/** Whether the page was reached by going back. It then shows what it showed before. */
export let cameBack = false;

if (typeof window !== "undefined") {
	follow(history, () => {
		cameBack = false;
		return location.pathname;
	});
	addEventListener("popstate", () => (cameBack = true));
}
