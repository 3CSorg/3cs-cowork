/** Ready-made parts of an interface, made of plain elements that can be changed like any others. */

import { newId } from "./design.ts";
import { type TextKey, t } from "./i18n.ts";
import type { Shape } from "./shared.ts";

type Piece = Partial<Shape> & Pick<Shape, "type" | "x" | "y" | "w" | "h">;

export interface Block {
	name: TextKey;
	w: number;
	h: number;
	pieces: (accent: string) => Piece[];
}

const INK = "#1f2937";
const SOFT = "#6b7280";
const LINE = "#e5e7eb";
const PALE = "#f3f4f6";

const text = (x: number, y: number, w: number, words: string, more: Partial<Shape> = {}): Piece => {
	const size = more.size ?? 16;
	return { type: "text", x, y, w, h: Math.round(size * 1.35), text: words, color: INK, ...more };
};
const icon = (x: number, y: number, name: string, more: Partial<Shape> = {}): Piece => ({
	type: "icon",
	x,
	y,
	w: 24,
	h: 24,
	icon: name,
	color: INK,
	...more,
});
const box = (x: number, y: number, w: number, h: number, more: Partial<Shape> = {}): Piece => ({
	type: "box",
	x,
	y,
	w,
	h,
	fill: "#ffffff",
	...more,
});
const row = (y: number, name: string, accent: string): Piece[] => [
	{ type: "ellipse", x: 16, y: y + 12, w: 44, h: 44, fill: PALE },
	icon(28, y + 24, "user", { w: 20, h: 20, color: accent }),
	text(72, y + 13, 230, name, { bold: true }),
	text(72, y + 36, 230, t("sampleLine"), { size: 14, color: SOFT }),
	icon(334, y + 22, "chevron-right", { color: "#9ca3af" }),
	box(72, y + 67, 302, 1, { fill: LINE }),
];

export const BLOCKS: Block[] = [
	{
		name: "blockTopBar",
		w: 390,
		h: 56,
		pieces: () => [
			box(0, 0, 390, 56),
			icon(16, 16, "chevron-left"),
			text(60, 17, 270, t("sampleTitle"), { bold: true, align: "center" }),
			icon(350, 16, "ellipsis"),
			box(0, 55, 390, 1, { fill: LINE }),
		],
	},
	{
		name: "blockTabBar",
		w: 390,
		h: 72,
		pieces: (accent) => [
			box(0, 0, 390, 72, { fixed: true }),
			box(0, 0, 390, 1, { fill: LINE, fixed: true }),
			...["house", "search", "heart", "user"].flatMap((name, i) => {
				const more = { fixed: true, color: i === 0 ? accent : SOFT };
				const label = t((["sampleHome", "search", "sampleLiked", "sampleMe"] as const)[i]);
				return [
					icon(37 + i * 97, 12, name, more),
					text(i * 97 + 1, 40, 96, label, { size: 12, align: "center", ...more }),
				];
			}),
		],
	},
	{
		name: "blockCard",
		w: 350,
		h: 270,
		pieces: (accent) => [
			box(0, 0, 350, 270, { radius: 18, shadow: "medium" }),
			{ type: "image", x: 0, y: 0, w: 350, h: 160, radius: 18 },
			text(18, 176, 310, t("sampleTitle"), { size: 20, bold: true }),
			text(18, 206, 310, t("sampleLine"), { size: 15, color: SOFT }),
			icon(18, 234, "star", { w: 18, h: 18, color: accent }),
			text(42, 234, 200, "4.8", { size: 14, color: SOFT }),
		],
	},
	{
		name: "blockList",
		w: 374,
		h: 204,
		pieces: (accent) => ["Camille", "Noah", "Inès"].flatMap((name, i) => row(i * 68, name, accent)),
	},
	{
		name: "blockSearch",
		w: 350,
		h: 48,
		pieces: () => [
			box(0, 0, 350, 48, { fill: PALE, radius: 24 }),
			icon(16, 13, "search", { w: 22, h: 22, color: SOFT }),
			text(48, 13, 280, t("search"), { color: SOFT }),
		],
	},
	{
		name: "blockForm",
		w: 350,
		h: 236,
		pieces: (accent) => [
			text(0, 0, 350, t("sampleEmail"), { size: 14, bold: true }),
			{ type: "input", x: 0, y: 24, w: 350, h: 50, text: "camille@example.com" },
			text(0, 90, 350, t("samplePassword"), { size: 14, bold: true }),
			{ type: "input", x: 0, y: 114, w: 350, h: 50, text: "••••••••" },
			{ type: "button", x: 0, y: 184, w: 350, h: 52, text: t("login"), fill: accent },
		],
	},
	{
		name: "blockDialog",
		w: 320,
		h: 190,
		pieces: (accent) => [
			box(0, 0, 320, 190, { radius: 20, shadow: "large" }),
			text(24, 26, 272, t("sampleTitle"), { size: 19, bold: true }),
			text(24, 58, 272, t("sampleText"), { size: 15, color: SOFT, h: 44 }),
			{ type: "button", x: 24, y: 122, w: 130, h: 46, text: t("cancel"), fill: PALE, color: INK },
			{ type: "button", x: 166, y: 122, w: 130, h: 46, text: "OK", fill: accent },
		],
	},
	{
		name: "blockToggle",
		w: 350,
		h: 52,
		pieces: (accent) => [
			text(0, 15, 270, t("sampleToggle")),
			box(298, 10, 52, 32, { fill: accent, radius: 16 }),
			{ type: "ellipse", x: 321, y: 13, w: 26, h: 26, fill: "#ffffff", shadow: "small" },
		],
	},
	{
		name: "blockCheck",
		w: 350,
		h: 32,
		pieces: (accent) => [
			box(0, 4, 24, 24, { fill: accent, radius: 7 }),
			icon(3, 7, "check", { w: 18, h: 18, color: "#ffffff", borderWidth: 3 }),
			text(36, 5, 310, t("sampleTitle")),
		],
	},
	{
		name: "blockSegments",
		w: 350,
		h: 44,
		pieces: () => [
			box(0, 0, 350, 44, { fill: PALE, radius: 12 }),
			box(4, 4, 114, 36, { radius: 9, shadow: "small" }),
			...[t("sampleDay"), t("sampleWeek"), t("sampleMonth")].map((words, i) =>
				text(4 + i * 114, 12, 114, words, { size: 14, align: "center", bold: i === 0, h: 20 }),
			),
		],
	},
	{
		name: "blockChat",
		w: 350,
		h: 132,
		pieces: (accent) => [
			box(0, 0, 230, 56, { fill: PALE, radius: 18, text: t("sampleHello"), align: "left", color: INK }),
			box(110, 70, 240, 56, {
				fill: accent,
				radius: 18,
				text: t("sampleReply"),
				align: "left",
				color: "#ffffff",
			}),
		],
	},
	{
		name: "blockStats",
		w: 350,
		h: 200,
		pieces: (accent) => [
			box(0, 0, 350, 200, { radius: 18, border: LINE }),
			text(20, 18, 200, t("sampleWeek"), { size: 14, color: SOFT }),
			text(20, 38, 200, "1,284", { size: 28, bold: true }),
			...[44, 62, 38, 80, 56, 92, 70].map((high, i) =>
				box(20 + i * 45, 180 - high, 34, high, { radius: 8, fill: accent, opacity: i === 5 ? 1 : 0.35 }),
			),
		],
	},
	{
		name: "blockMenuBar",
		w: 1440,
		h: 72,
		pieces: (accent) => [
			box(0, 0, 1440, 72),
			icon(48, 22, "sparkles", { w: 28, h: 28, color: accent }),
			text(88, 24, 160, t("sampleTitle"), { size: 18, bold: true }),
			...[t("sampleHome"), t("sampleLiked"), t("sampleMe")].map((words, i) =>
				text(560 + i * 120, 26, 110, words, { size: 15, align: "center", color: SOFT }),
			),
			{ type: "button", x: 1260, y: 14, w: 132, h: 44, text: t("login"), size: 15, fill: accent },
			box(0, 71, 1440, 1, { fill: LINE }),
		],
	},
	{
		name: "blockHero",
		w: 1200,
		h: 420,
		pieces: (accent) => [
			text(0, 60, 560, t("sampleHero"), { size: 56, bold: true, h: 156, lineHeight: 1.15 }),
			text(0, 232, 520, t("sampleText"), { size: 20, color: SOFT, h: 58 }),
			{ type: "button", x: 0, y: 316, w: 180, h: 56, text: t("sampleStart"), size: 18, fill: accent },
			{ type: "image", x: 640, y: 0, w: 560, h: 420, radius: 28 },
		],
	},
];

/** Its elements at a place on a screen, as one group. */
export function placed(block: Block, x: number, y: number, accent: string): Shape[] {
	const group = newId();
	return block
		.pieces(accent)
		.map((piece) => ({ ...piece, id: newId(), group, x: piece.x + x, y: piece.y + y }));
}
