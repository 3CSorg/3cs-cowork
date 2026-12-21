import type { Commit } from "./shared.ts";
import { HubError } from "./util.ts";

export interface ParsedPush {
	branch: string;
	head: string;
	pusher: string;
	commits: Array<Commit>;
	total: number;
	url: string | null;
}

const KEPT_COMMITS = 20;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

function firstLine(value: unknown): string {
	return (typeof value === "string" ? value : "").split("\n")[0]?.slice(0, 200) ?? "";
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Reads a GitHub `push` webhook. Returns null for tags, deletions and pushes without commits. */
export function parseGitHub(body: string): ParsedPush | null {
	let json: Record<string, unknown>;
	try {
		json = record(JSON.parse(body));
	} catch {
		throw new HubError("bad_request", 400, "The body is not JSON.");
	}
	const ref = typeof json.ref === "string" ? json.ref : "";
	const head = typeof json.after === "string" ? json.after : "";
	if (!ref.startsWith("refs/heads/") || json.deleted === true || !SHA.test(head)) {
		return null;
	}
	const all = Array.isArray(json.commits) ? json.commits.map(record) : [];
	const commits = all
		.filter((c) => typeof c.id === "string" && SHA.test(c.id))
		.map((c) => ({
			sha: c.id as string,
			author: firstLine(record(c.author).name),
			message: firstLine(c.message),
		}));
	if (commits.length === 0) {
		return null;
	}
	const url = typeof json.compare === "string" ? json.compare : "";
	return {
		branch: ref.slice("refs/heads/".length).slice(0, 200),
		head,
		pusher: firstLine(record(json.pusher).name),
		commits: commits.slice(-KEPT_COMMITS).reverse(),
		total: commits.length,
		url: url.startsWith("https://") ? url : null,
	};
}

/**
 * Reads what `public/push-hook.sh` sends: branch, head commit, pusher and total on
 * the first four lines, then one commit per line, newest first, with fields split by \x1f.
 */
export function parseHook(body: string): ParsedPush | null {
	const [branch = "", head = "", pusher = "", total = "", ...lines] = body.split("\n");
	if (!branch || !SHA.test(head)) {
		throw new HubError("bad_request", 400, "The push hook sent something unreadable.");
	}
	const commits = lines
		.map((line) => line.split("\u001F"))
		.filter(([sha]) => SHA.test(sha ?? ""))
		.map(([sha = "", author, message]) => ({
			sha,
			author: firstLine(author),
			message: firstLine(message),
		}));
	if (commits.length === 0) {
		return null;
	}
	return {
		branch: branch.slice(0, 200),
		head,
		pusher: firstLine(pusher),
		commits: commits.slice(0, KEPT_COMMITS),
		total: Math.max(commits.length, Number.parseInt(total, 10) || 0),
		url: null,
	};
}
