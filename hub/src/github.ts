import { z } from "zod/v4";
import type { GitHubActivity } from "./shared.ts";
import { HubError } from "./util.ts";

const line = z
	.string()
	.max(200)
	.regex(/^[^\r\n]*$/);
const activity = z.object({
	repo: z.string().regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i),
	commits: z
		.array(z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/), author: line, message: line }))
		.max(10),
	threads: z
		.array(z.object({ number: z.number().int().positive(), title: line, kind: z.enum(["issues", "pull"]) }))
		.max(10),
});

export function parseActivity(body: string, repo: string): GitHubActivity {
	if (body.length > 32000) throw new HubError("too_long", 413);
	let input: unknown;
	try {
		input = JSON.parse(body);
	} catch {
		throw new HubError("bad_request");
	}
	const result = activity.safeParse(input);
	if (!result.success || result.data.repo.toLowerCase() !== repo.toLowerCase() || /\/\.+$/.test(repo)) {
		throw new HubError("bad_request", 400, "Expected GitHub activity for this exact owner/repository.");
	}
	return { syncedAt: Date.now(), commits: result.data.commits, threads: result.data.threads };
}
