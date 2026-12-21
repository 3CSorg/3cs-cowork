// Runs the hub and `next dev` together. The web app reloads as you edit it, on http://localhost:3000.
import { startServer, stopServer } from "./process.mjs";

const children = [
	startServer("hub", "cf/bin/cf", ["dev", "--mode", "development", "--", "--port", "8787"]),
	startServer(".", "next/dist/bin/next", ["dev", "--port", "3000"]),
];
process.once("exit", () => children.forEach(stopServer));
for (const child of children) child.on("exit", (code) => process.exit(code ?? 1));
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));
