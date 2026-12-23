"use client";

import {
	baseKeymap,
	chainCommands,
	exitCode,
	lift,
	setBlockType,
	toggleMark,
	wrapIn,
} from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { history, redo, undo } from "prosemirror-history";
import {
	InputRule,
	inputRules,
	textblockTypeInputRule,
	undoInputRule,
	wrappingInputRule,
} from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { type Mark, type MarkType, type Node, Slice } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
	type Command,
	EditorState,
	Plugin,
	PluginKey,
	Selection,
	TextSelection,
	type Transaction,
} from "prosemirror-state";
import {
	addColumnAfter,
	addRowAfter,
	deleteColumn,
	deleteRow,
	deleteTable,
	goToNextCell,
	isInTable,
	selectedRect,
	tableEditing,
} from "prosemirror-tables";
import { Decoration, DecorationSet, EditorView, type NodeView } from "prosemirror-view";
import Link from "next/link";
import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { compressPicture } from "./compress.ts";
import { type Align, type Origin, read, safeLink, schema, toMarkdown } from "./doc-format.ts";
import type { Anchor, DocSession, DocTalk } from "./doc-session.ts";
import { type Range, locate, quoteOf, showText } from "./doc-text.ts";
import { firstScreen } from "./design.ts";
import { type TextKey, t } from "./i18n.ts";
import { tooHeavy } from "./markdown-safety.ts";
import { colored, highlight } from "./markdown.tsx";
import { Thumbnail, pictureUrl } from "./mockups.tsx";
import type { Mockup } from "./shared.ts";
import { api, attempt, memberById, projectPath, useStore } from "./store.ts";
import { Dialog, Icon, type IconName, isTouch, toneOf } from "./ui.tsx";

const { nodes: N, marks: M } = schema;

// ---------- what is drawn over the text ----------

interface Passage extends Range {
	id: number;
	quote: string;
	suggestion: boolean;
}

interface Extras {
	origin: Origin;
	/** Where each comment is. It follows the text as it changes. */
	passages: Passage[];
	open: number | null;
	others: { memberId: number; at: number }[];
	/** Counts what came from elsewhere. */
	colors: number;
}

const extras = new PluginKey<Extras>("extras");
const extrasPlugin = (origin: Origin) =>
	new Plugin<Extras>({
		key: extras,
		state: {
			init: () => ({ origin, passages: [], open: null, others: [], colors: 0 }),
			apply(tr, was) {
				const change = tr.getMeta(extras) as Partial<Extras> | undefined;
				if (!tr.docChanged && !change) return was;
				const passages = was.passages.map((one) => ({
					...one,
					from: tr.mapping.map(one.from, 1),
					to: tr.mapping.map(one.to, -1),
				}));
				const others = was.others.map((one) => ({ ...one, at: tr.mapping.map(one.at) }));
				return { ...was, passages, others, ...change };
			},
		},
		props: {
			decorations(state) {
				const { passages, open, others } = extras.getState(state)!;
				const size = state.doc.content.size;
				return DecorationSet.create(state.doc, [
					...passages
						.filter((one) => one.to > one.from)
						.map((one) =>
							Decoration.inline(one.from, one.to, {
								class: `commented ${one.suggestion ? "suggested" : ""} ${one.id === open ? "open" : ""}`,
								"data-comment": String(one.id),
							}),
						),
					...others.map(({ memberId, at }) =>
						Decoration.widget(Math.min(at, size), () => cursorOf(memberId), {
							key: `cursor ${memberId}`,
							side: -1,
						}),
					),
				]);
			},
		},
	});

function cursorOf(memberId: number): HTMLElement {
	const member = memberById(memberId);
	const cursor = document.createElement("span");
	cursor.className = `cursor-of ${toneOf(member)}`;
	const name = cursor.appendChild(document.createElement("span"));
	name.textContent = member?.name ?? "?";
	return cursor;
}

/** Colors in code, and mentions, which are only text. */
const painted = new WeakMap<Node, { ready: boolean; marks: [from: number, to: number, name: string][] }>();

function paint(node: Node): [number, number, string][] {
	const ready = highlight.ready;
	const kept = painted.get(node);
	if (kept && (kept.ready || !ready)) return kept.marks;
	const marks: [number, number, string][] = [];
	if (node.type === N.code_block) {
		const html = colored(node.textContent, /^[^\s{:]+/.exec(node.attrs.lang)?.[0]);
		if (html) {
			const walker = document.createTreeWalker(
				new DOMParser().parseFromString(`<pre>\n${html}</pre>`, "text/html").body.firstChild!,
				NodeFilter.SHOW_TEXT,
			);
			let at = 0;
			while (walker.nextNode()) {
				const text = walker.currentNode as Text;
				const name = text.parentElement!.className;
				if (name) marks.push([at, at + text.length, name]);
				at += text.length;
			}
		}
	} else {
		node.forEach((child, offset) => {
			if (!child.isText || child.marks.some((mark) => mark.type === M.code)) return;
			for (const found of child.text!.matchAll(/(?<![\p{L}\w@/.])@[\p{L}0-9][\p{L}\p{M}0-9-]*/gu))
				marks.push([offset + found.index, offset + found.index + found[0].length, "mention"]);
		});
	}
	painted.set(node, { ready, marks });
	return marks;
}

const paintPlugin = () =>
	new Plugin({
		props: {
			decorations(state) {
				const list: Decoration[] = [];
				state.doc.descendants((node, pos) => {
					if (!node.isTextblock) return;
					for (const [from, to, name] of paint(node))
						list.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: name }));
					return false;
				});
				return DecorationSet.create(state.doc, list);
			},
		},
	});

const hintPlugin = () =>
	new Plugin({
		props: {
			decorations(state) {
				const { doc, selection } = state;
				const { $from, empty } = selection;
				const node = $from.parent;
				const alone =
					doc.childCount === 1 && doc.firstChild!.type === N.paragraph && !doc.firstChild!.childCount;
				if (!alone && !(empty && node.type === N.paragraph && !node.childCount && $from.depth === 1))
					return null;
				const at = alone ? 0 : $from.before();
				const size = alone ? 2 : node.nodeSize;
				return DecorationSet.create(doc, [
					Decoration.node(at, at + size, { class: "hint-line", "data-hint": t("slashHint") }),
				]);
			},
		},
	});

// ---------- typing ----------

const usable = (state: EditorState, type: MarkType) => !state.selection.$from.parent.type.spec.code && !!type;

/** `**bold**` becomes bold once its last star is typed. */
const markRule = (pattern: RegExp, type: MarkType) =>
	new InputRule(pattern, (state, match, start, end) => {
		const [whole, before = "", text = ""] = match;
		if (!usable(state, type) || state.doc.rangeHasMark(start, end, M.code)) return null;
		const from = start + before.length;
		const sign = (whole.length - before.length - text.length) / 2;
		const tr = state.tr;
		// The last character is not in the doc yet.
		tr.delete(from + sign + text.length, end);
		tr.delete(from, from + sign);
		tr.addMark(from, from + text.length, type.create());
		return tr.removeStoredMark(type);
	});

const rules = () =>
	inputRules({
		rules: [
			textblockTypeInputRule(/^(#{1,6})\s$/, N.heading, (match) => ({ level: match[1]!.length })),
			textblockTypeInputRule(/^```([a-z0-9+#-]*)\s$/, N.code_block, (match) => ({ lang: match[1] })),
			wrappingInputRule(/^\s*>\s$/, N.blockquote),
			wrappingInputRule(/^\s*([-*+])\s$/, N.bullet_list),
			wrappingInputRule(
				/^(\d{1,9})[.)]\s$/,
				N.ordered_list,
				(match) => ({ start: Number(match[1]) }),
				(match, node) => node.childCount + node.attrs.start === Number(match[1]),
			),
			new InputRule(/^\[([ xX]?)\]\s$/, (state, match, start, end) => {
				const { $from } = state.selection;
				const item = $from.node(-1);
				const checked = /x/i.test(match[1]!);
				const tr = state.tr.delete(start, end);
				if (item?.type === N.list_item) return tr.setNodeAttribute($from.before(-1), "checked", checked);
				const range = tr.selection.$from.blockRange();
				if (!range || $from.parent.type !== N.paragraph) return null;
				return tr.wrap(range, [{ type: N.bullet_list }, { type: N.list_item, attrs: { checked } }]);
			}),
			new InputRule(/^(?:---|—-)$/, (state, _, start) => {
				const { $from } = state.selection;
				if ($from.parent.type !== N.paragraph || $from.depth !== 1) return null;
				const tr = state.tr.replaceWith(start - 1, $from.after(), [N.rule.create(), N.paragraph.create()]);
				return tr.setSelection(TextSelection.create(tr.doc, start + 1));
			}),
			markRule(/(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, M.strong),
			markRule(/(^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, M.em),
			markRule(/(^|[^\p{L}\p{N}_])_([^_\s](?:[^_]*[^_\s])?)_$/u, M.em),
			markRule(/(^|[^~])~~([^~\s](?:[^~]*[^~\s])?)~~$/, M.strike),
			markRule(/(^|[^`])`([^`]+)`$/, M.code),
		],
	});

const inList = (state: EditorState) => {
	const { $from } = state.selection;
	for (let depth = $from.depth; depth > 0; depth--) {
		const { type } = $from.node(depth);
		if (type === N.bullet_list || type === N.ordered_list)
			return { node: $from.node(depth), pos: $from.before(depth) };
	}
	return null;
};

const newLine: Command = (state, dispatch) => {
	if (state.selection.$from.parent.type.spec.code) return false;
	dispatch?.(state.tr.replaceSelectionWith(N.hard_break.create()).scrollIntoView());
	return true;
};

/** A new item to tick starts unticked. */
const splitItem: Command = (state, dispatch) => {
	const item = state.selection.$from.node(-1);
	const checked = item?.type === N.list_item && item.attrs.checked !== null ? false : null;
	return splitListItem(N.list_item, { checked })(state, dispatch);
};

const keys = (link: () => void) =>
	keymap({
		"Mod-z": undo,
		"Shift-Mod-z": redo,
		"Mod-y": redo,
		"Mod-b": toggleMark(M.strong),
		"Mod-i": toggleMark(M.em),
		"Mod-e": toggleMark(M.code),
		"Mod-Shift-x": toggleMark(M.strike),
		"Mod-k": () => (link(), true),
		"Mod-Alt-0": setBlockType(N.paragraph),
		"Mod-Alt-1": setBlockType(N.heading, { level: 1 }),
		"Mod-Alt-2": setBlockType(N.heading, { level: 2 }),
		"Mod-Alt-3": setBlockType(N.heading, { level: 3 }),
		"Mod-Shift-7": toggleList(N.ordered_list),
		"Mod-Shift-8": toggleList(N.bullet_list),
		Backspace: undoInputRule,
		Enter: (state, dispatch) => (isInTable(state) ? newLine : splitItem)(state, dispatch),
		"Shift-Enter": chainCommands(exitCode, newLine),
		"Mod-Enter": exitCode,
		Tab: (state, dispatch) => {
			if (isInTable(state)) {
				if (goToNextCell(1)(state, dispatch)) return true;
				addRowAfter(state, dispatch);
				return true;
			}
			if (state.selection.$from.parent.type.spec.code) {
				dispatch?.(state.tr.insertText("\t").scrollIntoView());
				return true;
			}
			return sinkListItem(N.list_item)(state, dispatch);
		},
		"Shift-Tab": (state, dispatch) =>
			isInTable(state) ? goToNextCell(-1)(state, dispatch) : liftListItem(N.list_item)(state, dispatch),
	});

function toggleList(type: typeof N.bullet_list, checked: boolean | null = null): Command {
	return (state, dispatch, view) => {
		const list = inList(state);
		if (!list) {
			// Only a line of text can start an item.
			if (state.selection.$from.parent.type !== N.paragraph && view && dispatch) {
				setBlockType(N.paragraph)(state, dispatch);
				state = view.state;
			}
			return wrapInList(type)(
				state,
				dispatch && ((tr) => dispatch(checked === null ? tr : ticked(tr, checked))),
			);
		}
		const ticks = list.node.firstChild!.attrs.checked !== null;
		if (list.node.type === type && ticks === (checked !== null))
			return liftListItem(N.list_item)(state, dispatch);
		const tr = state.tr;
		if (list.node.type !== type) tr.setNodeMarkup(list.pos, type, { loose: list.node.attrs.loose });
		list.node.forEach((_, offset) => tr.setNodeAttribute(list.pos + 1 + offset, "checked", checked));
		dispatch?.(tr);
		return true;
	};
}

function ticked(tr: Transaction, checked: boolean): Transaction {
	const { from, to } = tr.selection;
	tr.doc.nodesBetween(from, to, (node, pos) => {
		if (node.type === N.list_item) tr.setNodeAttribute(pos, "checked", checked);
	});
	return tr;
}

/** Puts a block in place of an empty line, or under the current block. */
function insertBlock(view: EditorView, node: Node): void {
	const { state } = view;
	const { $from } = state.selection;
	const depth = $from.depth === 0 ? 0 : 1;
	const tr = state.tr;
	const emptyLine = $from.depth === 1 && $from.parent.type === N.paragraph && !$from.parent.childCount;
	const at = depth === 0 ? $from.pos : emptyLine ? $from.before(1) : $from.after(1);
	if (emptyLine) tr.delete($from.before(1), $from.after(1));
	const last = at >= tr.doc.content.size;
	tr.insert(at, last && !node.isTextblock ? [node, N.paragraph.create()] : [node]);
	const inside = node.isLeaf ? at + node.nodeSize : at + 1;
	tr.setSelection(Selection.near(tr.doc.resolve(Math.min(inside, tr.doc.content.size)), 1));
	view.dispatch(tr.scrollIntoView());
	view.focus();
}

function newTable(): Node {
	const cell = (type = N.table_cell!) => type.create(null, N.paragraph.create());
	const row = (type = N.table_cell!) => N.table_row!.create(null, [cell(type), cell(type), cell(type)]);
	return N.table!.create(null, [row(N.table_header), row(), row()]);
}

const addPictures = (view: EditorView, files: Iterable<File>) =>
	void attempt(async () => {
		for (const file of [...files].filter((one) => one.type.startsWith("image/"))) {
			const { id } = await api<{ id: string }>("POST", "/mockup-pictures", await compressPicture(file));
			if (view.isDestroyed) return;
			insertBlock(view, N.embed.create({ kind: "picture", ref: id, title: file.name.replace(/\.\w+$/, "") }));
		}
	});

// ---------- blocks that are more than text ----------

class ItemView implements NodeView {
	dom = document.createElement("li");
	contentDOM: HTMLElement;
	private node: Node;
	private box: HTMLInputElement | null = null;
	constructor(node: Node, view: EditorView, getPos: () => number | undefined) {
		this.node = node;
		if (node.attrs.checked === null) {
			this.contentDOM = this.dom;
			return;
		}
		this.dom.className = "tick";
		const box = (this.box = this.dom.appendChild(document.createElement("input")));
		box.type = "checkbox";
		box.contentEditable = "false";
		box.checked = node.attrs.checked;
		box.setAttribute("aria-label", t("tick"));
		box.addEventListener("change", () => {
			const pos = getPos();
			if (view.editable && pos !== undefined)
				view.dispatch(view.state.tr.setNodeAttribute(pos, "checked", box.checked));
			else box.checked = this.node.attrs.checked;
		});
		this.contentDOM = this.dom.appendChild(document.createElement("div"));
	}
	update(node: Node): boolean {
		if (node.type !== N.list_item || (node.attrs.checked === null) !== (this.box === null)) return false;
		this.node = node;
		if (this.box) this.box.checked = node.attrs.checked;
		return true;
	}
	stopEvent = (event: Event) => event.target === this.box;
	ignoreMutation = (change: { target: globalThis.Node }) => !this.contentDOM.contains(change.target);
}

/** React draws what is in these, or stops when the block is gone. */
type Show = (dom: HTMLElement, node: Node | null) => void;

class EmbedView implements NodeView {
	dom = document.createElement("div");
	private readonly show: Show;
	constructor(node: Node, show: Show) {
		this.show = show;
		this.dom.className = "embed";
		show(this.dom, node);
	}
	update(node: Node): boolean {
		if (node.type !== N.embed) return false;
		this.show(this.dom, node);
		return true;
	}
	stopEvent = (event: Event) => event.type === "click" && !!(event.target as Element).closest?.("a");
	ignoreMutation = () => true;
	destroy(): void {
		this.show(this.dom, null);
	}
}

function Embed({ node: { attrs } }: { node: Node }) {
	return attrs.kind === "picture" ? (
		<img src={pictureUrl(attrs.ref)} alt={attrs.title} draggable={false} />
	) : (
		<LiveMockup of={attrs.ref} title={attrs.title} />
	);
}

/** A screen of a canvas, as it is now. */
function LiveMockup({ of, title }: { of: string; title: string }) {
	const { mockupRevs, online } = useStore();
	const [id, screenId] = of.split("#") as [string, string?];
	const [mockup, setMockup] = useState<Mockup | null | undefined>();
	const box = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(0);
	const rev = mockupRevs.get(Number(id)) ?? 0;
	useEffect(() => {
		if (!online) return;
		let current = true;
		// Someone drawing saves often, so wait for a pause.
		const timer = setTimeout(
			() =>
				void api<Mockup>("GET", `/mockups/${Number(id)}`).then(
					(found) => current && setMockup(found),
					() => current && setMockup((kept) => kept ?? null),
				),
			rev ? 400 : 0,
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [id, rev, online]);
	useLayoutEffect(() => {
		const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
		observer.observe(box.current!);
		return () => observer.disconnect();
	}, []);
	const screen =
		mockup && (mockup.design.screens.find((s) => s.id === screenId) ?? firstScreen(mockup.design));
	return (
		<div className="live-mockup" ref={box}>
			{screen && width > 0 && (
				<Thumbnail design={mockup!.design} screen={screen} width={width - 32} height={460} />
			)}
			<p>
				<Icon name="mockup" />
				<span className="grow">
					{mockup === null ? t("lostMockup") : (mockup?.title ?? title)}
					{screen && screenId && <span className="muted"> · {screen.name}</span>}
				</span>
				{mockup && <Link href={projectPath(`/mockups?id=${mockup.id}`)}>{t("openMockup")}</Link>}
			</p>
		</div>
	);
}

/** Which canvas, then which of its screens. */
function PickMockup({
	onPick,
	onClose,
}: {
	onPick: (ref: string, title: string) => void;
	onClose: () => void;
}) {
	const [mockups, setMockups] = useState<Mockup[] | null>(null);
	const [chosen, setChosen] = useState<Mockup | null>(null);
	useEffect(() => void attempt(async () => setMockups(await api("GET", "/mockups"))), []);
	const cover = (mockup: Mockup, screen = firstScreen(mockup.design)) => (
		<span className="cover">
			{screen && <Thumbnail design={mockup.design} screen={screen} width={122} height={92} />}
		</span>
	);
	return (
		<Dialog title={chosen?.title ?? t("insertMockup")} className="adding" onClose={onClose}>
			{mockups?.length === 0 && <p className="muted">{t("noMockups")}</p>}
			<div className="block-grid">
				{chosen
					? chosen.design.screens
							.filter((screen) => !screen.component)
							.map((screen) => (
								<button
									key={screen.id}
									type="button"
									onClick={() => onPick(`${chosen.id}#${screen.id}`, `${chosen.title}, ${screen.name}`)}
								>
									{cover(chosen, screen)}
									{screen.name}
								</button>
							))
					: mockups?.map((mockup) => (
							<button
								key={mockup.id}
								type="button"
								onClick={() =>
									void attempt(async () => {
										const full = await api<Mockup>("GET", `/mockups/${mockup.id}`);
										const screens = full.design.screens.filter((screen) => !screen.component);
										if (screens.length > 1) setChosen(full);
										else onPick(String(full.id), full.title);
									})
								}
							>
								{cover(mockup)}
								{mockup.title}
							</button>
						))}
			</div>
		</Dialog>
	);
}

// ---------- the menu behind "/" ----------

interface Choice {
	icon: IconName;
	label: TextKey;
	/** Other words that find it. */
	words: string;
	run: (view: EditorView, open: Openers) => void;
}
interface Openers {
	picture: () => void;
	mockup: () => void;
	link: () => void;
}
const by = (command: Command) => (view: EditorView) => {
	command(view.state, view.dispatch, view);
	view.focus();
};
const CHOICES: Choice[] = [
	{
		icon: "text",
		label: "blockText",
		words: "texte paragraph paragraphe",
		run: by(setBlockType(N.paragraph)),
	},
	...([1, 2, 3] as const).map((level): Choice => ({
		icon: "hash",
		label: `blockTitle${level}`,
		words: `h${level} titre title heading`,
		run: by(setBlockType(N.heading, { level })),
	})),
	{ icon: "list", label: "bulletList", words: "liste puces bullets ul", run: by(toggleList(N.bullet_list)) },
	{
		icon: "rows",
		label: "numberList",
		words: "liste numeros numbers ol 1",
		run: by(toggleList(N.ordered_list)),
	},
	{
		icon: "task",
		label: "tickList",
		words: "liste cocher taches todo check",
		run: by(toggleList(N.bullet_list, false)),
	},
	{
		icon: "table",
		label: "blockTable",
		words: "tableau table",
		run: (view) => insertBlock(view, newTable()),
	},
	{ icon: "image", label: "blockPicture", words: "image photo picture", run: (_, open) => open.picture() },
	{
		icon: "mockup",
		label: "insertMockup",
		words: "canevas maquette mockup canvas ecran",
		run: (_, open) => open.mockup(),
	},
	{ icon: "code", label: "blockCode", words: "code", run: by(setBlockType(N.code_block)) },
	{ icon: "quote", label: "blockQuote", words: "citation quote", run: by(wrapIn(N.blockquote)) },
	{
		icon: "minus",
		label: "blockRule",
		words: "ligne separation divider hr",
		run: (view) => insertBlock(view, N.rule.create()),
	},
	{ icon: "link", label: "link", words: "lien url", run: (_, open) => open.link() },
];
const bare = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** What was typed after a slash that starts a line or follows a space. */
function slashAt(state: EditorState): { from: number; to: number; query: string } | null {
	const { $from, empty } = state.selection;
	if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
	const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
	const found = /(?:^|\s)\/([\p{L}\p{N}]{0,20})$/u.exec(before);
	if (!found) return null;
	return { from: $from.pos - found[1]!.length - 1, to: $from.pos, query: found[1]! };
}

// ---------- the editor ----------

export default function DocEditor(props: {
	session: DocSession;
	/** Shows this text instead, which cannot be changed. */
	fixed?: string;
	editable: boolean;
	talks: DocTalk[];
	openTalk: number | null;
	onOpenTalk: (id: number) => void;
	onComment: (place: { quote: string; before: string }) => void;
	others: { memberId: number; at: number | null }[];
	onMove: (at: number | null) => void;
	/** The comments whose passage is not in the doc any more. */
	onLost: (passages: number[]) => void;
	onTooHeavy: () => void;
}) {
	const { session, fixed, talks, openTalk } = props;
	const editable = props.editable && fixed === undefined;
	const place = useRef<HTMLDivElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const [view, setView] = useState<EditorView | null>(null);
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	const [dialog, setDialog] = useState<"mockup" | "link" | null>(null);
	const [chosen, setChosen] = useState(0);
	const [dismissed, setDismissed] = useState(-1);
	const [embeds, setEmbeds] = useState<ReadonlyMap<HTMLElement, Node>>(new Map());
	const now = useRef({ props, editable, slash: (_: KeyboardEvent): boolean => false, link: () => {} });
	now.current = { ...now.current, props, editable, link: () => setDialog("link") };

	useLayoutEffect(() => {
		const show: Show = (dom, node) =>
			setEmbeds((all) => {
				const next = new Map(all);
				if (node) next.set(dom, node);
				else next.delete(dom);
				return next;
			});
		const { doc, origin } = read(fixed ?? session.body);
		const editor = new EditorView(place.current, {
			state: EditorState.create({
				doc,
				plugins: [
					// The menu comes first: it takes the arrows and Enter while it is open.
					new Plugin({ props: { handleKeyDown: (_, event) => now.current.slash(event) } }),
					extrasPlugin(origin),
					rules(),
					keys(() => now.current.link()),
					keymap(baseKeymap),
					history(),
					dropCursor({ color: "var(--accent)", width: 2 }),
					gapCursor(),
					tableEditing(),
					paintPlugin(),
					hintPlugin(),
				],
			}),
			editable: () => now.current.editable,
			attributes: { class: "md", "aria-label": t("docBody"), spellcheck: "true" },
			nodeViews: {
				list_item: (node, view, getPos) => new ItemView(node, view, getPos),
				embed: (node) => new EmbedView(node, show),
			},
			dispatchTransaction(tr) {
				const next = editor.state.apply(tr);
				editor.updateState(next);
				if (tr.docChanged && !tr.getMeta("elsewhere") && fixed === undefined)
					session.write(toMarkdown(next.doc, extras.getState(next)!.origin).text);
				if (editor.hasFocus()) now.current.props.onMove(next.selection.head);
				redraw();
			},
			clipboardTextParser: (text, _, asPlain) => {
				if (asPlain) return undefined as unknown as Slice;
				const { doc } = read(text.replaceAll("\r\n", "\n"));
				return new Slice(
					doc.content,
					doc.firstChild!.isTextblock ? 1 : 0,
					doc.lastChild!.isTextblock ? 1 : 0,
				);
			},
			clipboardTextSerializer: (slice) => {
				const only = slice.content.childCount === 1 && slice.content.firstChild!;
				if (only && only.isTextblock && slice.openStart > 0)
					return only.textBetween(0, only.content.size, "\n", "\n");
				const whole = N.doc.createAndFill(null, slice.content);
				if (!whole) return slice.content.textBetween(0, slice.content.size, "\n\n");
				return toMarkdown(whole, { lead: "", blocks: [], crlf: false }).text.trimEnd();
			},
			handlePaste: (view, event) => {
				const files = [...(event.clipboardData?.files ?? [])];
				// Office apps add a picture of the text they copy. The text is what was meant.
				if (
					!files.some((f) => f.type.startsWith("image/")) ||
					event.clipboardData!.types.includes("text/plain")
				)
					return false;
				addPictures(view, files);
				return true;
			},
			handleDOMEvents: {
				drop: (view, event) => {
					const files = [...(event.dataTransfer?.files ?? [])];
					if (!files.some((f) => f.type.startsWith("image/"))) return false;
					event.preventDefault();
					const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
					if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));
					addPictures(view, files);
					return true;
				},
				blur: () => {
					now.current.props.onMove(null);
					redraw();
					return false;
				},
				focus: () => (redraw(), false),
			},
			handleClick: (view, _, event) => {
				const target = event.target as HTMLElement;
				const comment = target.closest<HTMLElement>("[data-comment]")?.dataset.comment;
				if (comment) now.current.props.onOpenTalk(Number(comment));
				const link = target.closest<HTMLAnchorElement>("a[href]");
				if (link && view.editable && (event.ctrlKey || event.metaKey)) {
					window.open(link.href, "_blank", "noopener,noreferrer");
					return true;
				}
				return false;
			},
		});
		setView(editor);
		void highlight.load().then(() => {
			if (!editor.isDestroyed) editor.dispatch(editor.state.tr.setMeta(extras, { colors: 1 }));
		});
		if (fixed === undefined)
			session.editor = {
				show: (body) => {
					const { state } = editor;
					const tr = state.tr.setMeta("elsewhere", true).setMeta("addToHistory", false);
					if (tooHeavy(body)) return now.current.props.onTooHeavy();
					const origin = showText(tr, extras.getState(state)!.origin, body);
					editor.dispatch(tr.setMeta(extras, { origin }));
				},
				anchors: () => {
					const { doc } = editor.state;
					return extras
						.getState(editor.state)!
						.passages.filter((one) => !one.suggestion && one.to > one.from)
						.flatMap((one): Anchor[] => {
							const { quote, before } = quoteOf(doc, one);
							return quote.trim() && quote !== one.quote ? [{ id: one.id, quote, before }] : [];
						})
						.slice(0, 500);
				},
			};
		return () => {
			// What was typed last is saved with the comments where they are now.
			void session.sync();
			session.editor = null;
			editor.destroy();
		};
	}, [session, fixed]);

	useEffect(() => {
		view?.setProps({ editable: () => now.current.editable });
	}, [view, editable]);

	// Comments that are known already keep their place, which followed the text.
	useEffect(() => {
		if (!view || fixed !== undefined) return;
		const { doc } = view.state;
		const known = new Map(extras.getState(view.state)!.passages.map((one) => [one.id, one]));
		const lost: number[] = [];
		const passages = talks
			.filter(({ first }) => first.state === "open" || first.id === openTalk)
			.flatMap(({ first }): Passage[] => {
				const suggestion = first.replacement !== null;
				const { id, quote } = first;
				const was = known.get(id);
				const kept = was && was.to > was.from && (was.quote === quote || quoteOf(doc, was).quote === quote);
				const range = kept ? was : locate(doc, quote, first.before);
				if (!range) lost.push(id);
				return range ? [{ id, quote, suggestion, from: range.from, to: range.to }] : [];
			});
		view.dispatch(view.state.tr.setMeta(extras, { passages, open: openTalk }));
		props.onLost(lost);
	}, [view, talks, openTalk, fixed]);

	useEffect(() => {
		if (!view || openTalk === null) return;
		const mark = view.dom.querySelector(`[data-comment="${openTalk}"]`);
		const box = mark?.getBoundingClientRect();
		if (box && (box.top < 90 || box.bottom > innerHeight - 40))
			mark!.scrollIntoView({ block: "center", behavior: "smooth" });
	}, [view, openTalk]);

	const cursors = props.others.map(({ memberId, at }) => `${memberId}:${at}`).join();
	useEffect(() => {
		const others = props.others.flatMap(({ memberId, at }) => (at === null ? [] : [{ memberId, at }]));
		view?.dispatch(view.state.tr.setMeta(extras, { others }));
	}, [view, cursors]);

	// Text that cannot be changed has no focus, so only the selection says whether some is chosen.
	const [reading, setReading] = useState(false);
	useEffect(() => {
		if (editable || !view) return;
		const look = () => {
			const chosen = getSelection();
			setReading(!!chosen && !chosen.isCollapsed && view.dom.contains(chosen.anchorNode));
		};
		document.addEventListener("selectionchange", look);
		return () => document.removeEventListener("selectionchange", look);
	}, [view, editable]);

	// ---------- the menu ----------

	const openers: Openers = {
		picture: () => picker.current!.click(),
		mockup: () => setDialog("mockup"),
		link: () => setDialog("link"),
	};
	const slash = view && editable && view.hasFocus() ? slashAt(view.state) : null;
	const words = slash ? bare(slash.query) : "";
	const found =
		slash && slash.from !== dismissed && !(view && isInTable(view.state))
			? CHOICES.filter((one) =>
					bare(`${t(one.label)} ${one.words}`)
						.split(/\s+/)
						.some((word) => word.startsWith(words)),
				)
			: [];
	const at = Math.min(chosen, found.length - 1);
	const choose = (choice: Choice) => {
		if (!view || !slash) return;
		view.dispatch(view.state.tr.delete(slash.from, slash.to));
		setChosen(0);
		view.focus();
		choice.run(view, openers);
	};
	now.current.slash = (event) => {
		if (found.length === 0 || event.isComposing) return false;
		if (event.key === "ArrowDown") setChosen((at + 1) % found.length);
		else if (event.key === "ArrowUp") setChosen((at + found.length - 1) % found.length);
		else if (event.key === "Enter" || event.key === "Tab") choose(found[at]!);
		else if (event.key === "Escape") setDismissed(slash!.from);
		else {
			setChosen(0);
			return false;
		}
		return true;
	};

	const selection = view?.state.selection;
	const text = selection instanceof TextSelection && !selection.empty ? selection : null;
	const comment = () => {
		if (!view || !text) return;
		const place = quoteOf(view.state.doc, text);
		if (place.quote) props.onComment(place);
	};
	return (
		<div className={`doc-editor ${editable ? "editable" : ""}`}>
			{editable && view && <Toolbar view={view} open={openers} comment={text ? comment : undefined} />}
			<div className="doc-page">
				<div ref={place} />
				{view && text && fixed === undefined && (editable ? view.hasFocus() && !isTouch() : reading) && (
					<Floating view={view} from={text.from} to={text.to} above={!isTouch()}>
						{editable && (
							<>
								<MarkButton view={view} type={M.strong} label="shapeBold" sign={<b>B</b>} />
								<MarkButton view={view} type={M.em} label="shapeItalic" sign={<em>I</em>} />
								<MarkButton view={view} type={M.strike} label="strike" sign={<s>S</s>} />
								<MarkButton view={view} type={M.code} label="blockCode" sign={<Icon name="code" />} />
								<Press label="link" onPress={openers.link} pressed={!!linkAt(view.state)}>
									<Icon name="link" />
								</Press>
							</>
						)}
						<Press label="comment" onPress={comment} wide>
							<Icon name="chat" />
							{t("comment")}
						</Press>
					</Floating>
				)}
				{view && editable && !text && view.hasFocus() && linkAt(view.state) && (
					<Floating view={view} from={selection!.from} to={selection!.to}>
						<a href={linkAt(view.state)!.mark.attrs.href} target="_blank" rel="noopener noreferrer">
							{linkAt(view.state)!.mark.attrs.href}
						</a>
						<Press label="edit" onPress={openers.link}>
							<Icon name="edit" />
						</Press>
						<Press
							label="removeLink"
							onPress={() => {
								const { from, to } = linkAt(view.state)!;
								view.dispatch(view.state.tr.removeMark(from, to, M.link));
							}}
						>
							<Icon name="close" />
						</Press>
					</Floating>
				)}
				{view && slash && found.length > 0 && (
					<Floating view={view} from={slash.from} to={slash.from}>
						<ul className="slash" role="listbox" aria-label={t("insertHere")}>
							{found.map((choice, i) => (
								<li
									key={choice.label}
									role="option"
									aria-selected={i === at}
									ref={i === at ? (row) => row?.scrollIntoView({ block: "nearest" }) : undefined}
									onMouseDown={(event) => {
										event.preventDefault();
										choose(choice);
									}}
								>
									<Icon name={choice.icon} />
									{t(choice.label)}
								</li>
							))}
						</ul>
					</Floating>
				)}
			</div>
			{[...embeds].map(([dom, node], i) => createPortal(<Embed node={node} />, dom, i))}
			<input
				ref={picker}
				type="file"
				accept="image/*"
				multiple
				hidden
				onChange={(event) => {
					if (view) addPictures(view, [...(event.currentTarget.files ?? [])]);
					event.currentTarget.value = "";
				}}
			/>
			{dialog === "mockup" && view && (
				<PickMockup
					onClose={() => setDialog(null)}
					onPick={(ref, title) => {
						setDialog(null);
						insertBlock(view, N.embed.create({ kind: "mockup", ref, title }));
					}}
				/>
			)}
			{dialog === "link" && view && <LinkDialog view={view} onClose={() => setDialog(null)} />}
		</div>
	);
}

/** The link the cursor is in, from its first to its last character. */
function linkAt(state: EditorState): (Range & { mark: Mark }) | null {
	const { $from } = state.selection;
	const { parent } = $from;
	const near = parent.childAfter($from.parentOffset);
	const start = near.node && M.link.isInSet(near.node.marks) ? near : parent.childBefore($from.parentOffset);
	const mark = start.node && M.link.isInSet(start.node.marks);
	if (!mark) return null;
	let [first, last] = [start.index, start.index];
	while (first > 0 && mark.isInSet(parent.child(first - 1).marks)) first--;
	while (last + 1 < parent.childCount && mark.isInSet(parent.child(last + 1).marks)) last++;
	let from = $from.start();
	for (let i = 0; i < first; i++) from += parent.child(i).nodeSize;
	let to = from;
	for (let i = first; i <= last; i++) to += parent.child(i).nodeSize;
	return { from, to, mark };
}

function LinkDialog({ view, onClose }: { view: EditorView; onClose: () => void }) {
	const [now] = useState(() => linkAt(view.state));
	const [href, setHref] = useState<string>(now?.mark.attrs.href ?? "");
	const full = /^[a-z][a-z0-9+.-]*:/i.test(href.trim()) ? href.trim() : `https://${href.trim()}`;
	const good = safeLink(full) && !/\s/.test(full) && URL.canParse(full);
	return (
		<Dialog title={t("link")} onClose={onClose}>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					if (!good) return;
					const { state } = view;
					const mark = M.link.create({ href: full });
					const { from, to, empty } = state.selection;
					const tr = state.tr;
					if (now) tr.removeMark(now.from, now.to, M.link).addMark(now.from, now.to, mark);
					else if (empty) tr.insert(from, schema.text(full, [mark]));
					else tr.addMark(from, to, mark);
					onClose();
					view.dispatch(tr);
					setTimeout(() => view.focus());
				}}
			>
				<label className="field">
					<span className="label">{t("linkUrl")}</span>
					<input
						autoFocus
						value={href}
						maxLength={2000}
						inputMode="url"
						spellCheck={false}
						placeholder="https://"
						onChange={(event) => setHref(event.currentTarget.value)}
					/>
				</label>
				<div className="actions">
					<button type="button" className="quiet" onClick={onClose}>
						{t("cancel")}
					</button>
					<button type="submit" className="primary" disabled={!good}>
						{t("save")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

/** Sits under some text, or above it, and inside the page. */
function Floating(props: {
	view: EditorView;
	from: number;
	to: number;
	above?: boolean;
	children: ReactNode;
}) {
	const box = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const { view, from, to, above } = props;
		const element = box.current;
		if (!element?.offsetParent) return;
		const page = element.offsetParent.getBoundingClientRect();
		const [start, end] = [view.coordsAtPos(from), view.coordsAtPos(to, -1)];
		const { offsetWidth: wide, offsetHeight: high } = element;
		const left = Math.min(start.left, innerWidth - wide - 12) - page.left;
		const over = above
			? start.top - high - 8 > 100
			: end.bottom + high + 8 > innerHeight && start.top > high + 100;
		element.style.left = `${Math.max(0, left)}px`;
		element.style.top = `${(over ? start.top - high - 8 : end.bottom + 6) - page.top}px`;
	});
	return (
		<div ref={box} className="floating" onMouseDown={(event) => keepFocus(event)}>
			{props.children}
		</div>
	);
}

/** Pressing a button leaves the selection in the text. */
const keepFocus = (event: { target: EventTarget; preventDefault: () => void }) => {
	if (!(event.target as Element).closest("select, input, a")) event.preventDefault();
};

function Press(props: {
	label: TextKey;
	onPress: () => void;
	pressed?: boolean;
	disabled?: boolean;
	wide?: boolean;
	hint?: string;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			className={`quiet ${props.wide ? "row" : "square"}`}
			aria-label={t(props.label)}
			title={t(props.label) + (props.hint ? ` (${props.hint})` : "")}
			aria-pressed={props.pressed}
			disabled={props.disabled}
			onClick={props.onPress}
		>
			{props.children}
		</button>
	);
}

function MarkButton(props: {
	view: EditorView;
	type: MarkType;
	label: TextKey;
	sign: ReactNode;
	hint?: string;
}) {
	const { view, type } = props;
	const { selection, storedMarks, doc } = view.state;
	const on = selection.empty
		? !!type.isInSet(storedMarks ?? selection.$from.marks())
		: doc.rangeHasMark(selection.from, selection.to, type);
	return (
		<Press label={props.label} hint={props.hint} pressed={on} onPress={() => by(toggleMark(type))(view)}>
			{props.sign}
		</Press>
	);
}

function Toolbar({ view, open, comment }: { view: EditorView; open: Openers; comment?: () => void }) {
	const { state } = view;
	const { $from } = state.selection;
	const block = $from.parent;
	const list = inList(state);
	const ticks = list && list.node.firstChild!.attrs.checked !== null;
	const table = isInTable(state);
	const quoted = Array.from({ length: $from.depth }, (_, i) => $from.node(i + 1)).some(
		(n) => n.type === N.blockquote,
	);
	const style =
		block.type === N.heading ? `h${block.attrs.level}` : block.type === N.code_block ? "code" : "text";
	const run = (command: Command) => () => by(command)(view);
	return (
		<div className="doc-bar" role="toolbar" aria-label={t("formatting")} onMouseDown={keepFocus}>
			<Press label="undo" hint="Ctrl+Z" onPress={run(undo)} disabled={!undo(state)}>
				<Icon name="undo" />
			</Press>
			<Press label="redo" hint="Ctrl+Y" onPress={run(redo)} disabled={!redo(state)}>
				<Icon name="redo" />
			</Press>
			<i />
			<select
				value={style}
				aria-label={t("textStyle")}
				title={t("textStyle")}
				onChange={(event) => {
					const { value } = event.currentTarget;
					if (value === "text") run(setBlockType(N.paragraph))();
					else if (value === "code") run(setBlockType(N.code_block))();
					else run(setBlockType(N.heading, { level: Number(value.slice(1)) }))();
				}}
			>
				<option value="text">{t("blockText")}</option>
				<option value="h1">{t("blockTitle1")}</option>
				<option value="h2">{t("blockTitle2")}</option>
				<option value="h3">{t("blockTitle3")}</option>
				{["h4", "h5", "h6"].includes(style) && <option value={style}>{style.toUpperCase()}</option>}
				<option value="code">{t("blockCode")}</option>
			</select>
			{block.type === N.code_block && (
				<input
					className="lang"
					value={block.attrs.lang}
					maxLength={40}
					placeholder={t("codeLang")}
					aria-label={t("codeLang")}
					spellCheck={false}
					onChange={(event) =>
						view.dispatch(
							state.tr.setNodeAttribute(
								$from.before(),
								"lang",
								event.currentTarget.value.replace(/[`\n]/g, ""),
							),
						)
					}
				/>
			)}
			<i />
			<MarkButton view={view} type={M.strong} label="shapeBold" sign={<b>B</b>} hint="Ctrl+B" />
			<MarkButton view={view} type={M.em} label="shapeItalic" sign={<em>I</em>} hint="Ctrl+I" />
			<MarkButton view={view} type={M.strike} label="strike" sign={<s>S</s>} hint="Ctrl+Shift+X" />
			<MarkButton view={view} type={M.code} label="inlineCode" sign={<Icon name="code" />} hint="Ctrl+E" />
			<Press label="link" hint="Ctrl+K" onPress={open.link} pressed={!!linkAt(state)}>
				<Icon name="link" />
			</Press>
			<i />
			<Press
				label="bulletList"
				pressed={list?.node.type === N.bullet_list && !ticks}
				onPress={run(toggleList(N.bullet_list))}
			>
				<Icon name="list" />
			</Press>
			<Press
				label="numberList"
				pressed={list?.node.type === N.ordered_list}
				onPress={run(toggleList(N.ordered_list))}
			>
				<span className="numbers">1.</span>
			</Press>
			<Press label="tickList" pressed={!!ticks} onPress={run(toggleList(N.bullet_list, false))}>
				<Icon name="task" />
			</Press>
			<Press label="blockQuote" pressed={quoted} onPress={run(quoted ? lift : wrapIn(N.blockquote))}>
				<Icon name="quote" />
			</Press>
			<i />
			<Press label="blockTable" disabled={table} onPress={() => insertBlock(view, newTable())}>
				<Icon name="table" />
			</Press>
			<Press label="blockPicture" onPress={open.picture}>
				<Icon name="image" />
			</Press>
			<Press label="insertMockup" onPress={open.mockup}>
				<Icon name="mockup" />
			</Press>
			<Press label="comment" disabled={!comment} onPress={() => comment?.()}>
				<Icon name="chat" />
			</Press>
			{table && <TableTools view={view} />}
		</div>
	);
}

function TableTools({ view }: { view: EditorView }) {
	const run = (command: Command) => () => by(command)(view);
	/** Markdown has one alignment per column. */
	const align =
		(to: Align): Command =>
		(state, dispatch) => {
			const { map, table, tableStart, left, right } = selectedRect(state);
			const tr = state.tr;
			const cells = new Set<number>();
			for (let row = 0; row < map.height; row++)
				for (let column = left; column < right; column++) cells.add(map.map[row * map.width + column]!);
			for (const cell of cells) if (table.nodeAt(cell)) tr.setNodeAttribute(tableStart + cell, "align", to);
			dispatch?.(tr);
			return true;
		};
	const { top, map } = selectedRect(view.state);
	return (
		<span className="table-tools">
			<Press label="addRow" wide onPress={run(addRowAfter)}>
				+ {t("row")}
			</Press>
			<Press label="addColumn" wide onPress={run(addColumnAfter)}>
				+ {t("column")}
			</Press>
			<Press label="deleteRow" wide disabled={top === 0 || map.height <= 1} onPress={run(deleteRow)}>
				− {t("row")}
			</Press>
			<Press label="deleteColumn" wide disabled={map.width <= 1} onPress={run(deleteColumn)}>
				− {t("column")}
			</Press>
			<Press label="alignLeft" onPress={run(align(null))}>
				<Icon name="left" />
			</Press>
			<Press label="alignCenter" onPress={run(align("center"))}>
				<Icon name="center" />
			</Press>
			<Press label="alignRight" onPress={run(align("right"))}>
				<Icon name="right" />
			</Press>
			<Press label="deleteTable" onPress={run(deleteTable)}>
				<Icon name="trash" />
			</Press>
		</span>
	);
}
