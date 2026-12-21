import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const HUB = "http://localhost:8787";

/** The web app is a static site that the hub serves. In `next dev`, requests for the hub are passed on to it. */
export default function config(phase: string): NextConfig {
	const shared: NextConfig = { turbopack: { root: process.cwd() }, poweredByHeader: false };
	if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...shared, output: "export" };
	return {
		...shared,
		env: { NEXT_PUBLIC_HUB_ORIGIN: HUB },
		rewrites: async () =>
			["/api/:path*", "/hooks/:path*", "/mcp"].map((source) => ({ source, destination: HUB + source })),
	};
}
