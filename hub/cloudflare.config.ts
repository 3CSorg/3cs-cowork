import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

declare const process: { env: Record<string, string | undefined> };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "3cs-cowork",
		compatibilityDate: "2026-12-16",
		entrypoint,
		// Set COWORK_DOMAIN in hub/.env.production, which git ignores. Online only: a domain here would
		// make the local app think it is not on localhost.
		domains: mode === "production" && process.env.COWORK_DOMAIN ? [process.env.COWORK_DOMAIN] : [],
		assets: {
			notFoundHandling: "404-page",
			runWorkerFirst: ["/api/*", "/mcp", "/hooks/*"],
		},
		exports: {
			Hub: exports.durableObject({ storage: "sqlite" }),
		},
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Needed to create a space once the app is online. Not needed on localhost.
			SETUP_CODE: bindings.secret(),
			// `npm run dev` serves the web app from another port. Empty everywhere else.
			DEV_WEB_ORIGIN: bindings.text<string>(mode === "development" ? "http://localhost:3000" : ""),
		},
	},
}));
