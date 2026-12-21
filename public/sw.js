importScripts("/sw-push.js");

const prefix = "cowork-shell-";
const current = prefix + "BUILD_ID";
const assets = [/* ASSETS */];
const pages = new Set([/* PAGES */]);

self.addEventListener("install", (event) => {
	event.waitUntil(caches.open(current).then((cache) => cache.addAll(["/offline.html", ...assets])));
});

self.addEventListener("message", (event) => {
	if (event.data === "activate") event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			// Keep the previous build for tabs with unsent drafts.
			const old = (await caches.keys()).filter((key) => key.startsWith(prefix) && key !== current);
			await Promise.all(old.slice(0, -1).map((key) => caches.delete(key)));
			await self.clients.claim();
		})(),
	);
});

async function navigate(request, path) {
	const cache = await caches.open(current);
	try {
		const response = await fetch(request);
		if (response.ok && !response.redirected && response.status === 200)
			await cache.put(path, response.clone()).catch(() => {});
		return response;
	} catch {
		return (
			(await cache.match(path)) ||
			(request.mode === "navigate" ? await cache.match("/offline.html") : Response.error())
		);
	}
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	const { origin, pathname: path } = new URL(request.url);
	if (
		request.method !== "GET" ||
		origin !== self.location.origin ||
		/^\/(api|hooks|mcp|version\.txt)(\/|$)/.test(path)
	)
		return;
	if (path.startsWith("/_next/static/")) {
		event.respondWith(caches.match(path).then((hit) => hit || fetch(request)));
	} else if (pages.has(path) && (request.mode === "navigate" || path.endsWith(".txt"))) {
		event.respondWith(navigate(request, path));
	}
});
