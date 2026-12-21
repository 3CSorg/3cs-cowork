// Runs the hub and `next dev` together. The web app reloads as you edit it, on http://localhost:3000.
import { spawn } from "node:child_process";

const run = (cwd, ...args) => spawn("npx", args, { cwd, stdio: "inherit" });
const children = [
	run("hub", "cf", "dev", "--mode", "development", "--", "--port", "8787"),
	run(".", "next", "dev", "--port", "3000"),
];
const stop = () => children.forEach((child) => child.kill());
for (const child of children) child.on("exit", stop);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
