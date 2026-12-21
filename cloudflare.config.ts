import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "3cs-cowork",
		compatibilityDate: "2026-12-16",
		entrypoint,
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*", "/mcp", "/hooks/*"],
		},
		exports: {
			Hub: exports.durableObject({ storage: "sqlite" }),
		},
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Needed to create a space once the app is online. Not needed on localhost.
			SETUP_CODE: bindings.secret(),
		},
	},
});
