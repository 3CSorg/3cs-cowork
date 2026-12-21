// Runs the server with the web app that `next build` wrote. Ctrl+C lets it finish what it is doing.
import { spawn } from "node:child_process";
import { buildServer } from "./process.mjs";

const server = spawn(buildServer(), { stdio: "inherit" });
process.on("SIGINT", () => {}); // The server gets it too, and stops by itself.
process.on("SIGTERM", () => server.kill());
server.on("exit", (code) => process.exit(code ?? 1));
