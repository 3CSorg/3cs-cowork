// Writes out/_headers after `next build`. Next.js puts small scripts in each page, so the
// security policy lists their hashes. Any other script, such as one hidden in a message, is blocked.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// A checkout made before .gitattributes may still contain Windows line endings.
const hook = "out/push-hook.sh";
writeFileSync(hook, readFileSync(hook, "utf8").replaceAll("\r\n", "\n"));

const pages = readdirSync("out", { recursive: true }).filter((file) => file.endsWith(".html"));
const rules = ["/*", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: no-referrer"];
for (const page of pages) {
	const html = readFileSync(`out/${page}`, "utf8");
	const hashes = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
		([, script]) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`,
	);
	const policy = [
		"default-src 'self'",
		`script-src 'self' ${[...new Set(hashes)].join(" ")}`,
		"style-src 'self' 'unsafe-inline'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	].join("; ");
	const path = `/${page.replace(/(^|\/)index\.html$/, "").replace(/\.html$/, "")}`;
	const line = `  Content-Security-Policy: ${policy}`;
	if (line.length > 2000) throw new Error(`The policy for ${path} is too long for Cloudflare.`);
	rules.push(path, line);
}
writeFileSync("out/_headers", `${rules.join("\n")}\n`);
console.log(`Wrote security headers for ${pages.length} pages.`);
