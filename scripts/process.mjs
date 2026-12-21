import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

// Use the installed Node entry points. Windows cannot spawn npx.cmd directly.
export function startServer(cwd, entry, args, stdio = "inherit") {
	mkdirSync("out", { recursive: true });
	return spawn(process.execPath, [resolve("node_modules", entry), ...args], {
		cwd,
		stdio,
		detached: true,
		windowsHide: true,
	});
}

export function stopServer(child) {
	if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
	if (process.platform === "win32") {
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
