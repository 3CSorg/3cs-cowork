import { defineWranglerConfig } from "wrangler/experimental-config";

/** Build settings for the hub. `next build` writes the web app to ../out. The rest is in cloudflare.config.ts. */
export default defineWranglerConfig({
	assetsDirectory: "../out",
	tsconfig: "./tsconfig.json",
	dev: { ip: "localhost", port: 3000 },
});
