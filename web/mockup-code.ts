/** A screen as the code of a page, for whoever builds it. No page here, so tests can use it. */

import {
	type Box,
	FONTS,
	MAX_DEPTH,
	SHADOWS,
	TRANSPARENT,
	actionsOf,
	around,
	componentOf,
	inside,
	leadsTo,
	look,
	touches,
	writes,
} from "./design.ts";
import type { Design, MockupScreen, Shape, Stack } from "./shared.ts";

interface Tag {
	tag: string;
	name: string;
	rules: string[];
	attrs: Record<string, string>;
	children: (Tag | string)[];
}

export interface Code {
	/** The name of its files, without what comes after the dot. */
	file: string;
	html: string;
	react: string;
	css: string;
}

const slug = (text: string) =>
	text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^(\d)/, "n$1")
		.slice(0, 32)
		.replace(/^-+|-+$/g, "");
const PLACES = { left: "flex-start", center: "center", right: "flex-end" } as const;
const HEIGHTS = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;
const ACROSS = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const;
const px = (n: number) => (n === 0 ? "0" : `${+n.toFixed(2)}px`);

export function codeOf(
	design: Design,
	screen: MockupScreen,
	{ icons, picture }: { icons: Readonly<Record<string, string>>; picture: (id: string) => string },
): Code {
	const used = new Map<string, number>();
	const named = (text: string) => {
		const base = slug(text) || "part";
		const n = (used.get(base) ?? 0) + 1;
		used.set(base, n);
		return n === 1 ? base : `${base}-${n}`;
	};
	const fileOf = (id: string) => slug(design.screens.find((s) => s.id === id)?.name ?? "") || "page";
	const shared = new Set(design.colors?.map((c) => c.id));
	const color = (value: string) => {
		if (value === TRANSPARENT) return "transparent";
		if (!value.startsWith("$")) return value;
		return shared.has(value.slice(1)) ? `var(--${slug(value) || "color"}-${value.slice(1)})` : "#9ca3af";
	};
	const variables = (design.colors ?? []).map((c) => ({ ...c, name: color("$" + c.id).slice(4, -1) }));

	const drawn = (shape: Shape, depth: number): Tag => {
		const { type, w, h, text = "" } = shape;
		const style = look(shape);
		const rules: string[] = [];
		const attrs: Record<string, string> = {};
		let children: Tag["children"] = [];
		let tag = "div";
		if (writes(type)) {
			if (type !== "text" || shape.fill || shape.fill2) {
				const fill = color(style.fill);
				if (shape.fill2)
					rules.push(`background: linear-gradient(${shape.angle ?? 180}deg, ${fill}, ${color(shape.fill2)})`);
				else rules.push(`background: ${fill}`);
			}
			const border =
				style.border === TRANSPARENT ? "" : `${style.borderWidth}px solid ${color(style.border)}`;
			if (border || type === "button" || type === "input") rules.push(`border: ${border || "0"}`);
			if (type === "text") {
				tag = style.bold && style.size >= 24 ? "h1" : style.bold && style.size >= 18 ? "h2" : "p";
				rules.push("margin: 0");
			}
			if (type === "button") tag = "button";
			if (type === "input") {
				tag = "input";
				Object.assign(attrs, { type: "text", placeholder: text });
			} else if (type === "image" && shape.picture) {
				tag = "img";
				Object.assign(attrs, { src: picture(shape.picture), alt: text });
				rules.push(`object-fit: ${shape.fit ?? "cover"}`);
			} else if (text) {
				children = [text];
				if (type !== "text" || style.valign !== "top")
					rules.push(
						"display: flex",
						`align-items: ${HEIGHTS[style.valign]}`,
						`justify-content: ${PLACES[style.align]}`,
					);
			}
			if (text && tag !== "img") {
				if (style.pad) rules.push(`padding: 0 ${px(style.pad)}`);
				rules.push(
					`color: ${color(style.color)}`,
					`font: ${shape.italic ? "italic " : ""}${style.bold ? 650 : 400} ${style.size}px/${style.lineHeight} ${style.font === FONTS.sans ? "var(--font)" : style.font}`,
					`text-align: ${style.align}`,
				);
				if (type !== "input") rules.push("white-space: pre-wrap");
				if (shape.spacing) rules.push(`letter-spacing: ${px(shape.spacing)}`);
				if (shape.underline) rules.push("text-decoration: underline");
			}
		} else if (type === "instance") {
			const component = componentOf(design, shape);
			rules.push("overflow: hidden");
			const fill = shape.fill || component?.fill;
			if (fill && fill !== TRANSPARENT) rules.push(`background: ${color(fill)}`);
			if (component && depth < MAX_DEPTH) {
				const sameSize = component.w === w && component.h === h;
				children = laid(inside(shape, component), sameSize ? component.stacks : undefined, depth + 1);
			}
		} else {
			tag = "svg";
			const icon = type === "icon";
			Object.assign(attrs, {
				viewBox: icon ? "0 0 24 24" : "0 0 100 100",
				...(icon ? {} : { preserveAspectRatio: "none" }),
				fill: "none",
				stroke: "currentColor",
				"stroke-width": String(style.borderWidth),
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
				"aria-hidden": "true",
			});
			rules.push(`color: ${color(style.color)}`);
			const line: Tag = { tag: "path", name: "", rules: [], attrs: { d: "" }, children: [] };
			line.attrs.d = icon ? (icons[shape.icon ?? "star"] ?? "") : (shape.path ?? "");
			if (!icon) line.attrs["vector-effect"] = "non-scaling-stroke";
			if (!icon && shape.fill) line.attrs.style = `fill: ${color(style.fill)}`;
			if (!icon) rules.push("overflow: visible");
			children = [line];
		}
		if (type === "ellipse") rules.push("border-radius: 50%");
		else if (style.radius > 0) rules.push(`border-radius: ${px(style.radius)}`);
		if (shape.shadow) {
			const [down, blur, dark] = SHADOWS[shape.shadow];
			rules.push(`box-shadow: 0 ${down}px ${blur}px rgb(15 23 42 / ${dark * 100}%)`);
		}
		if (shape.opacity !== undefined && shape.opacity < 1) rules.push(`opacity: ${shape.opacity}`);
		if (shape.rotate) rules.push(`rotate: ${shape.rotate}deg`);

		// What opens a page is a link, unless a form needs it.
		const action = [...actionsOf(shape), ...(componentOf(design, shape)?.actions ?? [])].find(
			(a) =>
				(a.when ?? "click") === "click" && (a.do === "url" || ((a.do ?? "open") === "open" && leadsTo(a))),
		);
		if (action && ["div", "button", "p"].includes(tag)) {
			tag = "a";
			attrs.href = action.do === "url" ? action.to! : `${fileOf(action.to!)}.html`;
			if (!shape.underline) rules.push("text-decoration: none");
		} else if (tag === "button") attrs.type = "button";
		return { tag, name: named(shape.name || text || shape.icon || type), rules, attrs, children };
	};

	const placed = (shape: Shape): string[] => {
		const { x, y, w, h } = shape;
		const seen = screen.view || screen.h;
		// A bar at the bottom of a page that scrolls stays there.
		const place = !shape.fixed
			? ["position: absolute", `left: ${px(x)}`, `top: ${px(y)}`]
			: y + h / 2 > seen / 2
				? ["position: fixed", `left: ${px(x)}`, `bottom: ${px(Math.max(0, seen - y - h))}`]
				: ["position: fixed", `left: ${px(x)}`, `top: ${px(y)}`];
		return [...place, `width: ${px(w)}`, `height: ${px(h)}`];
	};

	/** Rows and columns become flex, unless something else is drawn between their elements. */
	function laid(elements: Shape[], stacks: Stack[] = [], depth = 0): Tag[] {
		const shown = elements.filter((e) => !e.hidden);
		const groups = new Map<string, { stack: Stack; all: Shape[] }>();
		for (const stack of stacks) {
			const all = shown.filter((e) => e.group === stack.id);
			const box: Box | null = around(all);
			const [first, last] = [shown.indexOf(all[0]!), shown.indexOf(all.at(-1)!)];
			const between = shown.slice(first, last).some((e) => e.group !== stack.id && touches(e, box!));
			const under = !stack.frame || all[0]?.id === stack.frame;
			if (all.length > 1 && !between && under && all.every((e) => !e.rotate && !e.fixed))
				groups.set(stack.id, { stack, all });
		}
		return shown.flatMap((shape): Tag[] => {
			const group = shape.group ? groups.get(shape.group) : undefined;
			if (!group) {
				const tag = drawn(shape, depth);
				return [{ ...tag, rules: [...placed(shape), ...tag.rules] }];
			}
			const { stack, all } = group;
			if (shape !== all[0]) return [];
			const { down = false, gap = 0, align = "start", pad = 0 } = stack;
			const frame = shape.id === stack.frame ? shape : undefined;
			const parts = all.filter((e) => e !== frame).sort((a, b) => (down ? a.y - b.y : a.x - b.x));
			const box = around(all)!;
			const outer: Tag = frame
				? drawn(frame, depth)
				: { tag: "div", name: named(down ? "column" : "row"), rules: [], attrs: {}, children: [] };
			const flex = [
				"display: flex",
				`flex-direction: ${down ? "column" : "row"}`,
				`align-items: ${ACROSS[align]}`,
				...(gap ? [`gap: ${px(gap)}`] : []),
				...(pad ? [`padding: ${px(pad)}`] : []),
			];
			const own = outer.rules.filter((rule) => !/^(display|align-items|justify-content|padding)/.test(rule));
			const children = parts.map((part) => {
				const tag = drawn(part, depth);
				const size = [`width: ${px(part.w)}`, `height: ${px(part.h)}`, "flex: none"];
				// Its own elements are placed inside it.
				const base = part.type === "instance" ? ["position: relative"] : [];
				if (align === "stretch") size.splice(down ? 0 : 1, 1);
				return { ...tag, rules: [...base, ...size, ...tag.rules] };
			});
			const at = placed({ ...shape, ...box }).filter((rule) => !rule.startsWith("height") || !down);
			return [{ ...outer, rules: [...at, ...flex, ...own], children }];
		});
	}

	const root: Tag = {
		tag: "main",
		name: named(screen.name || "page"),
		rules: [
			"position: relative",
			`width: ${px(screen.w)}`,
			"max-width: 100%",
			`min-height: ${px(screen.h)}`,
			"margin: 0 auto",
			"overflow: hidden",
			`background: ${color(screen.fill || "#ffffff")}`,
		],
		attrs: {},
		children: laid(screen.elements, screen.stacks),
	};

	const css = [
		[
			":root {",
			...(variables.some((c) => c.dark) ? ["\tcolor-scheme: light dark;"] : []),
			`\t--font: ${FONTS.sans};`,
			...variables.map((c) => `\t${c.name}: ${c.value};`),
			"}",
		],
		variables.some((c) => c.dark) && [
			"@media (prefers-color-scheme: dark) {",
			"\t:root {",
			...variables.flatMap((c) => (c.dark ? [`\t\t${c.name}: ${c.dark};`] : [])),
			"\t}",
			"}",
		],
		["* {", "\tbox-sizing: border-box;", "}"],
		["body {", "\tmargin: 0;", "}"],
	].flatMap((lines) => (lines ? [lines.join("\n")] : []));
	const collect = ({ name, rules, children }: Tag) => {
		if (name) css.push(`.${name} {\n${rules.map((rule) => `\t${rule};`).join("\n")}\n}`);
		for (const child of children) if (typeof child !== "string") collect(child);
	};
	collect(root);

	const file = root.name;
	const title = escaped(screen.name || "Page");
	const html = [
		"<!doctype html>",
		'<html lang="en">',
		"<head>",
		'\t<meta charset="utf-8">',
		'\t<meta name="viewport" content="width=device-width">',
		`\t<title>${title}</title>`,
		`\t<link rel="stylesheet" href="${file}.css">`,
		"</head>",
		"<body>",
		written(root, 1, false),
		"</body>",
		"</html>",
	].join("\n");
	const component = file.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase());
	const react = [
		`import "./${file}.css";`,
		"",
		`export function ${component}() {`,
		"\treturn (",
		written(root, 2, true),
		"\t);",
		"}",
	].join("\n");
	return { file, html: html + "\n", react: react + "\n", css: css.join("\n\n") + "\n" };
}

const escaped = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const camel = (name: string) =>
	name.startsWith("aria-") ? name : name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

function written({ tag, name, attrs, children }: Tag, depth: number, react: boolean): string {
	const pad = "\t".repeat(depth);
	const given = [...(name ? [[react ? "className" : "class", name]] : []), ...Object.entries(attrs)];
	const all = given.map(([key, value]) => {
		if (!react) return ` ${key}="${escaped(value!)}"`;
		if (key === "style")
			return ` style={{ ${value!.replace(/: (.*)$/, (_, v: string) => `: ${JSON.stringify(v)}`)} }}`;
		// JSON leaves nothing that could end the attribute.
		return /["\\\n{}]/.test(value!)
			? ` ${camel(key!)}={${JSON.stringify(value)}}`
			: ` ${camel(key!)}="${value}"`;
	});
	const open = `${pad}<${tag}${all.join("")}`;
	if (tag === "img" || tag === "input") return open + (react ? " />" : ">");
	if (children.length === 0) return react ? `${open} />` : `${open}></${tag}>`;
	const [only] = children;
	if (children.length === 1 && typeof only === "string") {
		const text = !react ? escaped(only) : /[{}<>&\n]|^\s|\s$/.test(only) ? `{${JSON.stringify(only)}}` : only;
		return `${open}>${text}</${tag}>`;
	}
	const lines = children.map((child) => (typeof child === "string" ? "" : written(child, depth + 1, react)));
	return `${open}>\n${lines.join("\n")}\n${pad}</${tag}>`;
}
