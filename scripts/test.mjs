// Starts a hub with its own empty storage, runs the tests against it, then cleans up.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { startServer, stopServer } from "./process.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const probe = createServer().listen(0, "localhost");
await once(probe, "listening");
const PORT = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const HUB = `http://localhost:${PORT}`;
const storage = mkdtempSync(join(tmpdir(), "cowork-test-"));

let log = "";
const hub = startServer(
	"hub",
	"cf/bin/cf",
	["dev", "--", "--port", String(PORT), "--persist-to", storage],
	"pipe",
);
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
const cleanup = () => {
	stopServer(hub);
	rmSync(storage, { recursive: true, force: true, maxRetries: 5 });
};
process.once("exit", cleanup);
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));
try {
	await ready();
	const files = process.argv.slice(2);
	const args = ["--test", ...(files.length > 0 ? files : ["test/*.test.ts"])];
	const tests = spawn(process.execPath, args, { stdio: "inherit", env: { ...process.env, HUB } });
	code = await new Promise((resolve) => tests.on("exit", resolve));
} catch (error) {
	console.error(error.message);
}
process.exit(code ?? 1);
