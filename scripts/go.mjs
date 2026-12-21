// Runs Go, even from a terminal opened before it was installed.
import { spawnSync } from "node:child_process";
import { goProgram } from "./process.mjs";

process.exit(spawnSync(goProgram, process.argv.slice(2), { stdio: "inherit" }).status ?? 1);
