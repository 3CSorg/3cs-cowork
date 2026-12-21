import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const windows = process.platform === "win32";

// A terminal opened before Go was installed does not have it in its path yet.
const usual = windows ? "C:\\Program Files\\Go\\bin\\go.exe" : "/usr/local/go/bin/go";
const found = spawnSync("go", ["version"], { stdio: "ignore" }).status === 0;
export const goProgram = found || !existsSync(usual) ? "go" : usual;

/** Compiles the server and returns the program's path. Go keeps a cache, so this is quick after the first time. */
export function buildServer(output = "dist") {
	mkdirSync(output, { recursive: true });
	const program = resolve(output, windows ? "cowork.exe" : "cowork");
	const built = spawnSync(goProgram, ["build", "-o", program, "./server"], { stdio: "inherit" });
	if (built.error?.code === "ENOENT") {
		console.error("Go is missing. Install it from https://go.dev/dl/ and open a new terminal.");
	}
	if (built.status !== 0) process.exit(1);
	return program;
}

export function start(program, args, options = {}) {
	return spawn(program, args, { stdio: "inherit", detached: true, windowsHide: true, ...options });
}

export function stop(child) {
	if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
	if (windows) {
		spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
			stdio: "ignore",
			windowsHide: true,
		});
	} else {
		try {
			process.kill(-child.pid);
		} catch (error) {
			if (error.code !== "ESRCH") throw error;
		}
	}
}
