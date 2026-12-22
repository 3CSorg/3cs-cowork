import type { Pull } from "./shared.ts";

// Pull requests linked from a message. The box shows a short name. The link itself is added on sending.

const SHORT = 40;

/** What stands for it in the box. Without the characters that Markdown or a mention would use. */
export function pullLabel({ number, title }: Pull): string {
	const clean = title
		.replace(/[[\]()*_`~<>@\\|#]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const letters = Array.from(clean);
	if (letters.length <= SHORT) return `#${number} ${clean}`.trim();
	const cut = letters.slice(0, SHORT).join("");
	return `#${number} ${cut.slice(0, cut.lastIndexOf(" ") > 15 ? cut.lastIndexOf(" ") : undefined)}…`;
}

const simple = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** The ones whose number starts like this, or with a word of the title that does. Open ones come first. */
export function findPulls(pulls: Pull[], typed: string, count = 6): Pull[] {
	const query = simple(typed);
	const matches = (pull: Pull) =>
		String(pull.number).startsWith(query) ||
		simple(pull.title)
			.split(/[^\p{L}\p{N}]+/u)
			.some((word) => word.startsWith(query));
	const rank = (pull: Pull) =>
		(String(pull.number) === query ? 0 : 2) + Number(pull.state === "merged" || pull.state === "closed");
	return pulls
		.filter(matches)
		.sort((a, b) => rank(a) - rank(b))
		.slice(0, count);
}

/** Turns the names back into links, so agents get the address too. */
export function linkPulls(body: string, pulls: Pull[]): string {
	const links = new Map(pulls.map((pull) => [pullLabel(pull), pull.url]));
	// The longest first, as one name can start like another.
	const labels = [...links.keys()].sort((a, b) => b.length - a.length);
	if (labels.length === 0) return body;
	const any = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
	return body.replace(
		new RegExp(`(?<![\\w[/#&])(?:${any})(?![\\p{L}\\p{N}])`, "gu"),
		(label) => `[${label}](${links.get(label)})`,
	);
}
