import assert from "node:assert/strict";
import { it } from "node:test";
import { codeOf } from "../web/mockup-code.ts";
import type { Design } from "../web/shared.ts";

const design: Design = {
	colors: [{ id: "brand", value: "#1a45f0", dark: "#a3b7ff" }],
	screens: [
		{
			id: "home",
			name: "Accueil été",
			w: 390,
			h: 844,
			stacks: [{ id: "g", down: true, gap: 12, align: "stretch", frame: "card", pad: 16 }],
			elements: [
				{ id: "card", type: "box", x: 20, y: 100, w: 350, h: 124, group: "g", radius: 12 },
				{
					id: "t",
					type: "text",
					x: 36,
					y: 116,
					w: 318,
					h: 32,
					group: "g",
					text: 'Pain <b> & "sel" {x}',
					size: 24,
					bold: true,
				},
				{
					id: "b",
					type: "button",
					x: 36,
					y: 160,
					w: 318,
					h: 48,
					group: "g",
					text: "Go",
					fill: "$brand",
					link: "cart",
				},
				{ id: "n", type: "instance", of: "nav", x: 0, y: 780, w: 390, h: 64, fixed: true },
				{ id: "off", type: "text", x: 0, y: 0, w: 10, h: 10, text: "secret", hidden: true },
			],
		},
		{ id: "cart", name: "Panier", w: 390, h: 844, elements: [] },
		{
			id: "nav",
			name: "Nav",
			component: true,
			w: 390,
			h: 64,
			elements: [{ id: "i", type: "icon", x: 20, y: 20, w: 24, h: 24, icon: "house" }],
		},
	],
};

it("writes a screen as HTML, React and CSS", () => {
	const { html, react, css } = codeOf(design, design.screens[0]!, {
		icons: { house: "M1 1L2 2" },
		picture: (id) => `/${id}.webp`,
	});
	assert.match(html, /<h1 class="pain-b-sel-x">Pain &lt;b&gt; &amp; &quot;sel&quot; \{x\}<\/h1>/);
	assert.match(html, /<a class="go" href="panier.html">Go<\/a>/);
	assert.match(html, /<path d="M1 1L2 2"><\/path>/);
	assert.match(react, /export function AccueilEte\(\) \{/);
	assert.match(react, /<h1 className="pain-b-sel-x">\{"Pain <b> & \\"sel\\" \{x\}"\}<\/h1>/);
	assert.match(react, /strokeWidth="2"[^>]*aria-hidden="true"/);
	assert.match(css, /--brand-brand: #1a45f0;[^]*prefers-color-scheme: dark[^]*--brand-brand: #a3b7ff;/);
	assert.match(css, /\.box \{[^}]*display: flex;[^}]*gap: 12px;[^}]*padding: 16px;/);
	assert.match(css, /\.go \{[^}]*background: var\(--brand-brand\)/);
	assert.match(css, /\.instance \{[^}]*position: fixed;[^}]*bottom: 0;/);
	assert.doesNotMatch(html + css, /secret/);
});
