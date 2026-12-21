// Runs the server and `next dev` together. The web app reloads as you edit it, on http://localhost:3000.
import { resolve } from "node:path";
import { buildServer, start, stop } from "./process.mjs";

const env = { ...process.env, COWORK_ADDR: "localhost:8787", DEV_WEB_ORIGIN: "http://localhost:3000" };
const children = [
	start(buildServer(), [], { env }),
	// Use the installed Node entry point. Windows cannot spawn npx.cmd directly.
	start(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--port", "3000"]),
];
process.once("exit", () => children.forEach(stop));
for (const child of children) child.on("exit", (code) => process.exit(code ?? 1));
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));
