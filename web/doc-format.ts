/**
 * Docs are Markdown. The visual editor shows them as a tree, and this turns one into the other. A block that
 * nobody touched keeps its exact source, so editing one paragraph never rewrites the rest of a doc.
 */
import { type Token, type Tokens, Marked } from "marked";
import { type Mark, type Node, Fragment, Schema } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";

export type Align = "left" | "center" | "right" | null;

const tables = tableNodes({
	tableGroup: "block",
	cellContent: "paragraph",
	cellAttributes: {
		align: {
			default: null,
			getFromDOM: (dom) => dom.getAttribute("align") || dom.style.textAlign || null,
			setDOMAttr: (value, attrs) => {
				if (value) attrs.align = value;
			},
		},
	},
});

export const schema = new Schema({
	nodes: {
		doc: { content: "block+" },
		paragraph: {
			content: "inline*",
			group: "block",
			parseDOM: [{ tag: "p" }],
			toDOM: () => ["p", 0],
		},
		heading: {
			attrs: { level: { default: 1 } },
			content: "inline*",
			group: "block",
			defining: true,
			parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
			toDOM: (node) => [`h${node.attrs.level}`, 0],
		},
		blockquote: {
			content: "block+",
			group: "block",
			defining: true,
			parseDOM: [{ tag: "blockquote" }],
			toDOM: () => ["blockquote", 0],
		},
		code_block: {
			attrs: { lang: { default: "" } },
			content: "text*",
			marks: "",
			group: "block",
			code: true,
			defining: true,
			parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
			toDOM: () => ["pre", ["code", 0]],
		},
		bullet_list: {
			attrs: { mark: { default: "-" }, loose: { default: false } },
			content: "list_item+",
			group: "block",
			parseDOM: [{ tag: "ul" }],
			toDOM: () => ["ul", 0],
		},
		ordered_list: {
			attrs: { start: { default: 1 }, mark: { default: "." }, loose: { default: false } },
			content: "list_item+",
			group: "block",
			parseDOM: [{ tag: "ol", getAttrs: (dom) => ({ start: Number(dom.getAttribute("start")) || 1 }) }],
			toDOM: (node) => (node.attrs.start === 1 ? ["ol", 0] : ["ol", { start: node.attrs.start }, 0]),
		},
		list_item: {
			/** Null when it is not something to tick. */
			attrs: { checked: { default: null } },
			content: "paragraph block*",
			defining: true,
			parseDOM: [{ tag: "li" }],
			toDOM: () => ["li", 0],
		},
		rule: { group: "block", parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] },
		/** A picture people added, or a canvas. Nothing from elsewhere is ever loaded. */
		embed: {
			attrs: { kind: {}, ref: {}, title: { default: "" } },
			group: "block",
			atom: true,
			draggable: true,
			toDOM: (node) => ["p", `${node.attrs.title}`],
		},
		/** What the editor does not know, such as HTML, shown as it is written. */
		raw_block: {
			attrs: { source: {} },
			group: "block",
			atom: true,
			toDOM: (node) => ["pre", { class: "raw" }, `${node.attrs.source}`],
		},
		...tables,
		text: { group: "inline" },
		hard_break: {
			inline: true,
			group: "inline",
			selectable: false,
			parseDOM: [{ tag: "br" }],
			toDOM: () => ["br"],
		},
		raw_inline: {
			attrs: { source: {} },
			inline: true,
			group: "inline",
			atom: true,
			toDOM: (node) => ["span", { class: "raw" }, `${node.attrs.source}`],
		},
	},
	marks: {
		link: {
			attrs: { href: {}, title: { default: null } },
			inclusive: false,
			parseDOM: [
				{
					tag: "a[href]",
					getAttrs: (dom) => {
						const href = dom.getAttribute("href") ?? "";
						return safeLink(href) ? { href, title: dom.getAttribute("title") } : false;
					},
				},
			],
			toDOM: (mark) => [
				"a",
				safeLink(mark.attrs.href)
					? { href: mark.attrs.href, target: "_blank", rel: "noopener noreferrer" }
					: {},
				0,
			],
		},
		strong: {
			parseDOM: [
				{ tag: "strong" },
				{ tag: "b", getAttrs: (dom) => dom.style.fontWeight !== "normal" && null },
				{ style: "font-weight=bold" },
				{ style: "font-weight", getAttrs: (value) => /^[6-9]00$/.test(value) && null },
			],
			toDOM: () => ["strong", 0],
		},
		em: {
			parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
			toDOM: () => ["em", 0],
		},
		strike: { parseDOM: [{ tag: "del" }, { tag: "s" }], toDOM: () => ["del", 0] },
		code: { code: true, excludes: "strong em strike", parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
	},
});

export const safeLink = (href: string) => /^(?:https?:|mailto:)/i.test(href);
export const EMBED = /^(mockup|picture):([A-Za-z0-9_-]+(?:#[A-Za-z0-9_-]+)?)$/;

// ---------- reading ----------

const marked = new Marked({ gfm: true, breaks: true });
const { nodes: N, marks: M } = schema;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const ENTITY = /&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g;
const decoded = (text: string) =>
	text.replace(ENTITY, (whole, name?: string, tens?: string, hex?: string) => {
		if (name) return ENTITIES[name]!;
		const code = tens ? Number(tens) : parseInt(hex!, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});

function inline(tokens: Token[] | undefined, marks: readonly Mark[] = []): Node[] {
	return (tokens ?? []).flatMap((token): Node[] => {
		const words = (text: string) => (text ? [schema.text(text, marks)] : []);
		const within = (mark: Mark) => inline((token as Tokens.Strong).tokens, mark.addToSet(marks));
		switch (token.type) {
			case "text":
				return (token as Tokens.Text).tokens
					? inline((token as Tokens.Text).tokens, marks)
					: words(decoded(token.text));
			case "escape":
				return words(token.text);
			case "strong":
				return within(M.strong.create());
			case "em":
				return within(M.em.create());
			case "del":
				return within(M.strike.create());
			case "codespan":
				return token.text ? [schema.text(token.text, M.code.create().addToSet(marks))] : [];
			case "link":
				return within(M.link.create({ href: token.href, title: token.title || null }));
			case "br":
				return [N.hard_break.create(null, null, marks)];
			case "checkbox":
				return [];
			case "html":
				if (/^<br\s*\/?>$/i.test(token.raw.trim())) return [N.hard_break.create(null, null, marks)];
		}
		return [N.raw_inline.create({ source: token.raw }, null, marks)];
	});
}

function items(list: Tokens.List): Node[] {
	return list.items.map((item) => {
		const content = blocks(item.tokens);
		if (content[0]?.type !== N.paragraph) content.unshift(N.paragraph.create());
		return N.list_item.create({ checked: item.task ? !!item.checked : null }, content);
	});
}

function block(token: Token): Node[] {
	switch (token.type) {
		case "space":
		case "checkbox":
			return [];
		case "heading":
			return [N.heading.create({ level: token.depth }, inline(token.tokens))];
		case "text":
		case "paragraph": {
			const parts = ((token.tokens ?? []) as Token[]).filter((part) => part.type !== "checkbox");
			const alone = parts.length === 1 && parts[0]!.type === "image" ? (parts[0] as Tokens.Image) : null;
			const embed = alone && EMBED.exec(alone.href);
			if (embed) return [N.embed.create({ kind: embed[1], ref: embed[2], title: alone.text })];
			return [N.paragraph.create(null, inline(parts))];
		}
		case "blockquote": {
			const content = blocks(token.tokens ?? []);
			return [N.blockquote.create(null, content.length > 0 ? content : N.paragraph.create())];
		}
		case "code":
			return [N.code_block.create({ lang: token.lang ?? "" }, token.text ? schema.text(token.text) : null)];
		case "list": {
			const list = token as Tokens.List;
			const mark = /^\s*(?:\d+)?([-*+.)])/.exec(list.raw)?.[1];
			return list.ordered
				? [N.ordered_list.create({ start: Number(list.start), mark, loose: list.loose }, items(list))]
				: [N.bullet_list.create({ mark, loose: list.loose }, items(list))];
		}
		case "hr":
			return [N.rule.create()];
		case "table": {
			const { header, rows } = token as Tokens.Table;
			const row = (cells: Tokens.TableCell[], type = N.table_cell!) =>
				N.table_row!.create(
					null,
					cells.map((cell) =>
						type.create({ align: cell.align }, N.paragraph.create(null, inline(cell.tokens))),
					),
				);
			return [N.table!.create(null, [row(header, N.table_header), ...rows.map((cells) => row(cells))])];
		}
	}
	return [N.raw_block.create({ source: token.raw.replace(/\n+$/, "") })];
}

const blocks = (tokens: Token[]) => tokens.flatMap(block);

/** The blocks of a doc as they were read: what each one looked like, and the empty lines after it. */
export interface Origin {
	lead: string;
	blocks: { node: Node; raw: string; gap: string }[];
	/** Every line of the source ended as on Windows. */
	crlf: boolean;
}

export function read(source: string): { doc: Node; origin: Origin } {
	const crlf = source.includes("\r\n") && !/(?<!\r)\n/.test(source);
	const origin: Origin = { lead: "", blocks: [], crlf };
	for (const token of marked.lexer(crlf ? source.replaceAll("\r\n", "\n") : source)) {
		const last = origin.blocks.at(-1);
		const made = block(token);
		if (made.length === 0) {
			if (last) last.gap += token.raw;
			else origin.lead += token.raw;
			continue;
		}
		const raw = token.raw.replace(/\n+$/, "");
		origin.blocks.push({ node: made[0]!, raw, gap: token.raw.slice(raw.length) });
	}
	const nodes = origin.blocks.map((one) => one.node);
	return { doc: N.doc.create(null, nodes.length > 0 ? nodes : N.paragraph.create()), origin };
}

// ---------- writing ----------

interface Way {
	/** Escapes every mark that could mean something, when escaping only the usual ones was not enough. */
	careful: boolean;
	table?: boolean;
}

function escaped(text: string, lineStart: boolean, { careful, table }: Way): string {
	let result = text.replaceAll("\\", "\\\\").replaceAll("`", "\\`");
	if (careful) result = result.replace(/[*_~[\]<>|#]/g, "\\$&");
	else {
		result = result
			.replace(/\*(?! |$)|(?<! |^)\*/g, "\\*")
			.replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
			.replace(/~~/g, "\\~\\~")
			.replace(/\[(?=[^\]]*\][[(:])/g, "\\[")
			.replace(/<(?=[a-zA-Z/!?])/g, "\\<");
		if (table) result = result.replaceAll("|", "\\|");
	}
	result = result
		.replace(/&(?=(?:amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g, "&amp;")
		.replaceAll("\u00a0", "&nbsp;");
	if (!lineStart) return result;
	return result
		.replace(/^\s+/, "")
		.replace(/^(#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|-{3,}|={2,}|\[(?=[ xX]\]\s))/, "\\$1")
		.replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
}

const SIGNS = { strong: "**", em: "*", strike: "~~" } as const;
type Sign = keyof typeof SIGNS;

interface Piece {
	node: Node;
	text: string;
	marks: readonly Mark[];
}

/** Bold cannot start or end with a space in Markdown, so spaces at its edges are left out of it. */
function pieces(parent: Node): Piece[] {
	const list: Piece[] = [];
	parent.forEach((node) => {
		const code = node.marks.some((mark) => mark.type === M.code);
		if (!node.isText || code) return void list.push({ node, text: node.text ?? "", marks: node.marks });
		const [, before = "", middle = "", after = ""] = /^(\s*)([^]*?)(\s*)$/.exec(node.text!)!;
		for (const text of [before, middle, after]) if (text) list.push({ node, text, marks: node.marks });
	});
	const blank = (piece: Piece) => (piece.node.isText ? !piece.text.trim() : piece.node.type === N.hard_break);
	const solid = (from: number, by: number) => {
		for (let i = from + by; list[i]; i += by) if (!blank(list[i]!)) return list[i]!.marks;
		return [];
	};
	return list.map((piece, i) => {
		if (!blank(piece)) return piece;
		const [left, right] = [solid(i, -1), solid(i, 1)];
		return { ...piece, marks: piece.marks.filter((mark) => mark.isInSet(left) && mark.isInSet(right)) };
	});
}

function line(parent: Node, way: Way): string {
	const all = pieces(parent);
	// Nothing shows of a break at the very end.
	while (all.length > 0 && all.at(-1)!.node.type === N.hard_break) all.pop();
	const heading = parent.type === N.heading;
	let out = "";
	let open: Sign[] = [];
	let link: Mark | null = null;
	let linkStart = 0;
	const signsOf = (marks: readonly Mark[]) =>
		marks.map((m) => m.type.name).filter((n): n is Sign => n in SIGNS);
	const close = (keep: number) => {
		while (open.length > keep) out += SIGNS[open.pop()!];
	};
	const endLink = () => {
		if (!link) return;
		close(0);
		const { href, title } = link.attrs as { href: string; title: string | null };
		const label = out.slice(linkStart);
		const bare = label.replace(/\\(.)/g, "$1") === href && /^https?:\/\/[^\s<>()*~]+[\w/]$/.test(href);
		const to = /[\s()<>]/.test(href) ? `<${href.replace(/[<>\n]/g, encodeURIComponent)}>` : href;
		const more = title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : "";
		out = out.slice(0, linkStart) + (bare && !title ? href : `[${label}](${to}${more})`);
		link = null;
	};
	all.forEach((piece, i) => {
		const target = piece.marks.find((mark) => mark.type === M.link) ?? null;
		if (link && !(target && target.eq(link))) endLink();
		const wanted = signsOf(piece.marks);
		if (target && !link) {
			close(0);
			link = target;
			linkStart = out.length;
		}
		// What stays open longest is opened first, so it closes last.
		const lasts = (sign: Sign) => {
			let n = i;
			while (all[n] && signsOf(all[n]!.marks).includes(sign)) n++;
			return n;
		};
		let kept = 0;
		while (kept < open.length && wanted.includes(open[kept]!)) kept++;
		close(kept);
		const fresh = wanted.filter((sign) => !open.includes(sign)).sort((a, b) => lasts(b) - lasts(a));
		for (const sign of fresh) out += SIGNS[sign];
		open = [...open, ...fresh];
		const { node, text } = piece;
		if (node.type === N.hard_break) {
			if (way.table) out += "<br>";
			else if (heading) out += " ";
			else out += out === "" || out.endsWith("\n") ? "<br>\n" : "\n";
		} else if (node.type === N.raw_inline) out += node.attrs.source;
		else if (piece.marks.some((mark) => mark.type === M.code)) {
			const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
			const fence = "`".repeat(longest + 1);
			const pad = /^`|`$|^ .* $/.test(text) ? " " : "";
			const code = way.table ? text.replaceAll("|", "\\|") : text;
			out += fence + pad + code.replaceAll("\n", " ") + pad + fence;
		} else {
			const start = !way.table && !heading && (out === "" || out.endsWith("\n"));
			out += escaped(text.replaceAll("\n", " "), start, way);
		}
	});
	endLink();
	close(0);
	return out.replace(/[ \t]+$/gm, "");
}

const indented = (text: string, by: string) => text.replace(/\n(?!\n|$)/g, "\n" + by);

function write(node: Node, way: Way, mark?: string): string {
	switch (node.type) {
		case N.paragraph:
			return line(node, way);
		case N.heading:
			return `${"#".repeat(node.attrs.level)} ${line(node, way)}`.trimEnd();
		case N.rule:
			return "---";
		case N.code_block: {
			const text = node.textContent;
			const longest = Math.max(2, ...[...text.matchAll(/^\s*(`{3,})/gm)].map((found) => found[1]!.length));
			const fence = "`".repeat(longest + 1);
			return `${fence}${node.attrs.lang}\n${text}${text ? "\n" : ""}${fence}`;
		}
		case N.embed:
			return `![${String(node.attrs.title).replace(/[[\]\\\n]/g, " ")}](${node.attrs.kind}:${node.attrs.ref})`;
		case N.raw_block:
			return node.attrs.source;
		case N.blockquote:
			return writeAll(node.content, way)
				.split("\n")
				.map((text) => (text ? "> " + text : ">"))
				.join("\n");
		case N.bullet_list:
		case N.ordered_list: {
			const { loose } = node.attrs;
			const sign = mark ?? node.attrs.mark;
			const list: string[] = [];
			node.forEach((item, _, i) => {
				const start = node.type === N.ordered_list ? `${node.attrs.start + i}${sign} ` : `${sign} `;
				const tick = item.attrs.checked === null ? "" : item.attrs.checked ? "[x] " : "[ ] ";
				let text = "";
				item.forEach((child, _, at) => {
					const next = write(child, way);
					const list = child.type === N.bullet_list || child.type === N.ordered_list;
					if (text) text += list && !loose ? "\n" : "\n\n";
					else if (at === 1 && list) text += "\n";
					text += next;
				});
				list.push((start + tick + indented(text, " ".repeat(start.length))).trimEnd());
			});
			return list.join(loose ? "\n\n" : "\n");
		}
		case N.table: {
			const rows: string[][] = [];
			node.forEach((row) => {
				const cells: string[] = [];
				row.forEach((cell) => cells.push(line(cell.firstChild!, { ...way, table: true })));
				rows.push(cells);
			});
			const wide = Math.max(...rows.map((row) => row.length));
			const signs: string[] = [];
			node.firstChild!.forEach((cell) => {
				const align = cell.attrs.align as Align;
				signs.push({ left: ":--", center: ":-:", right: "--:" }[align!] ?? "---");
			});
			const row = (cells: string[]) =>
				`| ${Array.from({ length: wide }, (_, i) => cells[i] ?? "").join(" | ")} |`;
			return [row(rows[0]!), row(signs), ...rows.slice(1).map(row)].join("\n");
		}
	}
	return node.textContent;
}

/** Two lists in a row would become one, so the second gets another mark. */
function other(node: Node, before: Node | undefined): string | undefined {
	if (!before || before.type !== node.type || before.attrs.mark !== node.attrs.mark) return;
	if (node.type === N.bullet_list) return node.attrs.mark === "-" ? "*" : "-";
	if (node.type === N.ordered_list) return node.attrs.mark === "." ? ")" : ".";
}

function writeAll(content: Fragment, way: Way): string {
	const list: string[] = [];
	content.forEach((node, _, i) => {
		const text = write(node, way, other(node, content.maybeChild(i - 1) ?? undefined));
		if (text) list.push(text);
	});
	return list.join("\n\n");
}

/** A new or changed block. Reading it back must give the same text. */
function fresh(node: Node, before: Node | undefined): string {
	const mark = other(node, before);
	const usual = write(node, { careful: false }, mark);
	const back = read(usual).doc;
	if (back.childCount <= 1 && back.firstChild!.type === node.type && back.textContent === node.textContent) {
		return usual;
	}
	const careful = write(node, { careful: true }, mark);
	return read(careful).doc.textContent.trim() === node.textContent.trim() ? careful : usual;
}

const written = new WeakMap<Node, string>();

/** The Markdown of a doc, and that of each of its blocks: empty for an empty line that is not saved. */
export function toMarkdown(doc: Node, origin: Origin): { text: string; blocks: string[] } {
	const from = origin.blocks;
	const nodes: Node[] = [];
	doc.forEach((node) => nodes.push(node));
	const same = (node: Node, one: Origin["blocks"][number] | undefined) =>
		!!one && (one.node === node || one.node.eq(node));
	/** For each block, the one it was. */
	const was: (number | null)[] = nodes.map(() => null);
	let start = 0;
	while (start < nodes.length && same(nodes[start]!, from[start])) was[start] = start++;
	let [end, last] = [nodes.length, from.length];
	while (end > start && last > start && same(nodes[end - 1]!, from[last - 1])) was[--end] = --last;
	for (let i = start, next = start; i < end; i++) {
		const at = from.findIndex((one, n) => n >= next && n < last && same(nodes[i]!, one));
		if (at >= 0) [was[i], next] = [at, at + 1];
	}
	// The same number of blocks: those that changed stand where the old ones did.
	const place = [...was];
	if (end - start === last - start) for (let i = start; i < end; i++) place[i] ??= i;

	let previous: number | undefined;
	let text = origin.lead;
	const list = nodes.map((node, i) => {
		const kept = was[i];
		let raw = kept === null ? "" : from[kept!]!.raw;
		if (kept === null) {
			const before = previous === undefined ? undefined : nodes[previous];
			raw = written.get(node) ?? "";
			if (!raw || other(node, before)) written.set(node, (raw = fresh(node, before)));
		}
		if (!raw && kept === null) return "";
		if (previous !== undefined) {
			const [a, b] = [place[previous], place[i]];
			const alike =
				a !== null &&
				b === a! + 1 &&
				from[a!]!.node.type === nodes[previous]!.type &&
				from[b!]!.node.type === node.type;
			text += alike ? from[a!]!.gap || "\n" : "\n\n";
		}
		text += raw;
		previous = i;
		return raw;
	});
	if (previous !== undefined) text += from.at(-1)?.gap ?? "\n";
	return { text: origin.crlf ? text.replaceAll("\n", "\r\n") : text, blocks: list };
}
