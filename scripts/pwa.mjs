import { readFileSync, readdirSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { en, fr } from "../web/i18n.ts";

writeFileSync(
	"out/manifest.webmanifest",
	JSON.stringify({
		id: "/",
		name: "3CS Cowork",
		short_name: "Cowork",
		start_url: "/",
		scope: "/",
		display: "standalone",
		theme_color: "#eef1f7",
		background_color: "#eef1f7",
		icons: [
			{ src: "/icon-192.png", sizes: "192x192", type: "image/png" },
			{ src: "/icon-512.png", sizes: "512x512", type: "image/png" },
			{ src: "/maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
		],
		shortcuts: [
			{ name: en.forYou, url: "/waiting" },
			{ name: en.search, url: "/search" },
			{ name: en.docs, url: "/docs" },
			{ name: en.tasks, url: "/tasks" },
		],
	}),
);
writeFileSync(
	"out/offline.html",
	`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>3CS Cowork</title>
<style>body{color-scheme:light dark;background:light-dark(#eef1f7,#0a0e18);color:light-dark(#10172a,#e6eaf5);font:1rem/1.5 system-ui;margin:15vh auto;padding:1rem;max-width:32rem}</style>
<h1>3CS Cowork</h1><p>${en.offlinePage}</p><p lang="fr">${fr.offlinePage}</p></html>`,
);

const list = () =>
	readdirSync("out", { recursive: true, withFileTypes: true })
		.filter((f) => f.isFile())
		.map((f) => (f.parentPath + "/" + f.name).replaceAll("\\", "/").slice(3));

// On Windows, Next.js writes "__next.docs/__PAGE__.txt" but asks for "__next.docs.__PAGE__.txt". Without it, a
// page opened after half a minute on another one stays blank.
for (const file of list()) {
	const [, folder, name] = /^(.*\/__next\.[^/]+)\/([^/]+)$/.exec(file) ?? [];
	if (!folder) continue;
	renameSync("out" + file, `out${folder}.${name}`);
	rmdirSync("out" + folder);
}

// Pin every chunk, including lazy imports, to this build.
const files = list();
const assets = files.filter((p) => p.startsWith("/_next/static/"));
const pages = files
	.filter((p) => p.endsWith(".html") || p.endsWith(".txt"))
	.flatMap((p) => (p.endsWith(".html") ? [p, p.slice(0, -5), p.replace(/\/index\.html$/, "/")] : [p]));
const worker = readFileSync("public/sw.js", "utf8");
writeFileSync(
	"out/sw.js",
	worker
		.replace('"BUILD_ID"', JSON.stringify(readFileSync(".next/BUILD_ID", "utf8").trim()))
		.replace("/* ASSETS */", JSON.stringify(assets).slice(1, -1))
		.replace("/* PAGES */", JSON.stringify([...new Set(pages)]).slice(1, -1)),
);
