// Starts a hub with its own empty storage, runs the tests against it, then cleans up.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 8799;
const HUB = `http://localhost:${PORT}`;
const storage = mkdtempSync(join(tmpdir(), "cowork-test-"));
mkdirSync("out", { recursive: true });

let log = "";
const hub = spawn("npx", ["cf", "dev", "--", "--port", String(PORT), "--persist-to", storage], {
	cwd: "hub",
	detached: true, // so that everything it starts can be stopped together
});
for (const stream of [hub.stdout, hub.stderr]) stream.on("data", (data) => (log += data));

async function ready() {
	for (let i = 0; i < 120; i++) {
		const response = await fetch(`${HUB}/api/me`).catch(() => null);
		if (response?.status === 401) return;
		if (hub.exitCode !== null) break;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`The hub did not start.\n${log}`);
}

let code = 1;
try {
	await ready();
	const files = process.argv.slice(2);
	const args = ["--test", ...(files.length > 0 ? files : ["test/*.test.ts"])];
	const tests = spawn("node", args, { stdio: "inherit", env: { ...process.env, HUB } });
	code = await new Promise((resolve) => tests.on("exit", resolve));
} catch (error) {
	console.error(error.message);
} finally {
	try {
		process.kill(-hub.pid);
	} catch {
		// It already stopped.
	}
	rmSync(storage, { recursive: true, force: true });
}
process.exit(code ?? 1);
