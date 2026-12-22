import assert from "node:assert/strict";
import test, { after } from "node:test";
import { request as fetchHub } from "./helpers.ts";

// On Windows, Node crashes when --test-force-exit ends it right after a request.
after(() => new Promise((resolve) => setTimeout(resolve, 200)));

function request(path: string) {
	return fetchHub(path, { headers: { Connection: "close" } });
}

test("the hub serves the installable export", async (t) => {
	const built = await request("/sw.js");
	const script = await built.text();
	if (!built.ok || script.includes('"BUILD_ID"'))
		return t.skip("The web app was not built before the server started.");
	const response = await request("/manifest.webmanifest");
	assert.equal(response.headers.get("content-type"), "application/manifest+json");
	const manifest = await response.json();
	assert.deepEqual(
		[manifest.id, manifest.start_url, manifest.scope, manifest.display],
		["/", "/", "/", "standalone"],
	);
	assert.deepEqual(
		manifest.shortcuts.map((s: { url: string }) => s.url),
		["/waiting", "/search", "/docs", "/tasks"],
	);
	for (const [path, size] of [
		["/icon-192.png", 192],
		["/icon-512.png", 512],
		["/maskable.png", 512],
		["/badge.png", 96],
		["/apple-touch-icon.png", 180],
	] as const) {
		const icon = await request(path);
		assert.equal(icon.headers.get("content-type"), "image/png");
		const png = Buffer.from(await icon.arrayBuffer());
		assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size]);
	}
	assert.ok(script.startsWith('importScripts("/sw-push.js");'));
	assert.ok(script.includes('"/room.txt"'));
	assert.ok(script.includes('"/_next/static/'));
	const push = await request("/sw-push.js");
	assert.equal(push.status, 200);
	await push.text();
	const offline = await request("/offline.html");
	assert.ok(offline.headers.has("content-security-policy"));
	const html = await offline.text();
	assert.match(html, /lang="fr"/);
	assert.doesNotMatch(html, /<script/i);
});
