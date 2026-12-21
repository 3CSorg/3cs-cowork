// GitHub credentials stay inside gh. Only --sync sends the summary to a configured Cowork source.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { parseArgs } from "node:util";

const { values } = parseArgs({
	options: { sync: { type: "boolean" }, dir: { type: "string", default: "." } },
});
function run(command, ...args) {
	return execFileSync(command, args, {
		cwd: values.dir,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "inherit"],
		maxBuffer: 8 * 1024 * 1024,
	}).trim();
}
const gh = (...args) => JSON.parse(run("gh", ...args));
const line = (s) => (s ?? "").split(/[\r\n]/)[0].slice(0, 200);

async function main() {
	const {
		nameWithOwner: repo,
		visibility,
		defaultBranchRef,
		url,
	} = gh("repo", "view", "--json", "nameWithOwner,visibility,defaultBranchRef,url");
	if (url !== "https://github.com/" + repo) throw new Error("Expected a github.com repository.");
	if (values.sync && visibility !== "PUBLIC") throw new Error("Only public repositories can be synced.");
	const commits = defaultBranchRef?.name ? gh("api", `repos/${repo}/commits?per_page=10`) : [];
	// GitHub's issues endpoint returns both issues and pull requests.
	const threads = gh("api", `repos/${repo}/issues?state=open&sort=updated&per_page=10`);
	const summary = {
		repo,
		commits: commits.map(({ sha, commit }) => ({
			sha,
			author: line(commit.author?.name),
			message: line(commit.message),
		})),
		threads: threads.map((item) => ({
			number: item.number,
			title: line(item.title),
			kind: item.pull_request ? "pull" : "issues",
		})),
	};
	if (!values.sync) {
		console.log(JSON.stringify(summary, null, 2));
		return;
	}
	const config = (key) => run("git", "config", "--local", "--get", "cowork." + key);
	const endpoint = new URL(config("url"));
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
	if (
		!(endpoint.protocol === "https:" || (local && endpoint.protocol === "http:")) ||
		!/^\/hooks\/[a-z2-9]{12}\/\d+$/.test(endpoint.pathname) ||
		endpoint.username ||
		endpoint.password ||
		endpoint.search ||
		endpoint.hash
	) {
		throw new Error("Invalid Cowork hook URL.");
	}
	const body = JSON.stringify(summary);
	const signature = createHmac("sha256", config("secret")).update(body).digest("hex");
	const response = await fetch(endpoint, {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(10000),
		body,
		headers: {
			"content-type": "application/json",
			"x-cowork-github": "1",
			"x-hub-signature-256": "sha256=" + signature,
		},
	});
	if (!response.ok)
		throw new Error(`Cowork HTTP ${response.status}. Check the source name (${repo}), URL and secret.`);
	console.log(`Synced ${repo}: ${commits.length} commits, ${threads.length} open issues and pull requests.`);
}

main().catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
