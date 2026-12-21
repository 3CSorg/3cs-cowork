// Starts a server with its own empty storage, runs the tests against it, then cleans up.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { buildServer, goProgram, start, stop } from "./process.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const probe = createServer().listen(0, "localhost");
await once(probe, "listening");
const PORT = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const HUB = `http://localhost:${PORT}`;
const storage = mkdtempSync(join(tmpdir(), "cowork-test-"));

let log = "";
const env = {
	...process.env,
	COWORK_ADDR: `localhost:${PORT}`,
	COWORK_DATA: join(storage, "data"),
	COWORK_IMPORT: join(storage, "nothing"),
	COWORK_URL: "",
	SETUP_CODE: "",
};
const hub = start(buildServer(storage), [], { env, stdio: "pipe" });
for (const stream of [hub.stdout, hub.stderr]) stream.on("data", (data) => (log += data));

async function ready() {
	for (let i = 0; i < 120; i++) {
		const response = await fetch(`${HUB}/api/me`).catch(() => null);
		if (response?.status === 401) return;
		if (hub.exitCode !== null) break;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`The server did not start.\n${log}`);
}

let code = 1;
const cleanup = () => {
	stop(hub);
	rmSync(storage, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
};
process.once("exit", cleanup);
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));
try {
	await ready();
	const files = process.argv.slice(2);
	const args = [
		"--test",
		"--test-timeout=30000",
		"--test-force-exit",
		...(files.length > 0 ? files : ["test/*.test.ts"]),
	];
	if (files.length === 0 && spawnSync(goProgram, ["test", "./server"], { stdio: "inherit" }).status !== 0) {
		throw new Error("The Go tests failed.");
	}
	const tests = spawn(process.execPath, args, { stdio: "inherit", env: { ...process.env, HUB } });
	code = await new Promise((resolve) => tests.on("exit", resolve));
	if (log.includes("level=ERROR") || log.includes("panic") || / ERROR /.test(log)) {
		console.error(`The server logged errors.\n${log}`);
		code ||= 1;
	}
} catch (error) {
	console.error(error.message);
}
// Windows only lets go of a program's file once the program has ended.
const ended = hub.exitCode === null ? once(hub, "exit") : null;
stop(hub);
await ended;
process.exit(code ?? 1);
