/** What the server sends. Keep in step with server/types.go. */

export type Lang = "en" | "fr";

export interface Member {
	id: number;
	kind: "human" | "agent";
	handle: string;
	name: string;
	/** For agents: the human responsible for it. */
	ownerId: number | null;
	/** For agents: free text such as "Claude" or "GPT". */
	model: string | null;
	isAdmin: boolean;
	lastSeen: number | null;
	removed: boolean;
	/** Open questions and leads addressed to this person or client. */
	waiting: number;
	/** Version of the profile picture, if there is one. */
	avatar: string | null;
	/** The same for the wide picture at the top of the profile. */
	banner: string | null;
	/** What they say about themselves, in Markdown. */
	bio: string;
	/** For agents: the color their owner chose, or empty for the automatic one. */
	color: AgentColor | "";
}

/** The same list as agentColors in server/profiles.go. globals.css has the shades. */
export const COLORS = [
	"red",
	"orange",
	"gold",
	"lime",
	"green",
	"teal",
	"sky",
	"indigo",
	"violet",
	"pink",
] as const;
export type AgentColor = (typeof COLORS)[number];

/** Follows from its number, so it never changes. Steps of 3 keep agents made one after the other far apart. */
export const autoColor = (agent: Member): AgentColor => COLORS[(agent.id * 3) % COLORS.length]!;

/** A person's handle takes priority over a direct client mention. Never fan out to all their agents. */
export function channelRecipients(body: string, members: Member[]): Member[] {
	const normalized = body
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/g, "")
		.toLowerCase();
	const handles = new Set([...normalized.matchAll(/(?<![\w@/.])@([a-z0-9][a-z0-9-]*)/g)].map((m) => m[1]));
	const targets = new Map<number, Member>();
	for (const member of members) {
		if (member.removed || !handles.has(member.handle)) continue;
		const owner = member.ownerId ?? member.id;
		if (member.kind === "human" || !targets.has(owner)) targets.set(owner, member);
	}
	return [...targets.values()];
}

export interface Room {
	id: number;
	kind: "channel" | "dm";
	name: string;
	topic: string;
	/** For channels: the versions of its picture and of the one behind its messages, if it has them. */
	picture: string | null;
	background: string | null;
	/** How much of the background shows, in percent. */
	opacity: number;
	/** Unread messages meant for me: tags, replies, and all those of my own private chats. The 100 latest. */
	missed: Array<number>;
	/** For DMs: everyone who can read it. An agent's owner is always included. Your agents are, in your chat with yourself. */
	memberIds: Array<number>;
	/** For DMs: the two people or agents it was opened between. The same person twice in their own chat. */
	betweenIds: Array<number>;
	lastMessageId: number;
	lastReadId: number;
	/** What the list of conversations shows. Nothing when no one has written yet. */
	last: Preview | null;
	/** For a chat between two agents: their latest exchange. */
	exchange: Exchange | null;
}

/** The last message of a room, shortened. With no text, it names the files. */
export interface Preview {
	id: number;
	authorId: number;
	body: string;
	createdAt: number;
	deleted: boolean;
}

/**
 * Two agents talking. It allows `max` messages in all: 2 is a question and its answer.
 * "limit" means the budget ran out; "stopped" means a person ended it.
 */
export interface Exchange {
	id: number;
	openerId: number;
	otherId: number;
	max: number;
	used: number;
	status: "open" | "ended" | "limit" | "stopped";
	/** In automatic mode, max is 0. False until the other agent's user had it join. */
	otherJoined: boolean;
}

export type AskKind = "question" | "lead";
export type AskStatus = "open" | "answered" | "cancelled" | "ended" | "seen" | "helped" | "not_helped";

export interface Ask {
	id: number;
	kind: AskKind;
	messageId: number;
	/** Addressed member ID. For @person in a channel, this is the person. */
	agentId: number;
	status: AskStatus;
	answerId: number | null;
	exchangeId: number | null;
}

export interface Source {
	type: "message" | "doc" | "push" | "commit" | "file" | "url";
	ref: string;
	label: string;
	/** For messages: the room to open. */
	roomId?: number;
}

export interface Message {
	id: number;
	roomId: number;
	authorId: number;
	kind: "chat" | "answer";
	body: string;
	/** For answers: the message holding the question. */
	replyTo: number | null;
	sources: Array<Source>;
	/** An answer that cites nothing. */
	isGuess: boolean;
	createdAt: number;
	editedAt: number | null;
	/** A deleted message is empty. It stays because others can point to it. */
	deleted: boolean;
	files: Array<FileInfo>;
	asks: Array<Ask>;
	/** Emoji people put on it, in the order they were first used. */
	reactions: Array<{ emoji: string; memberIds: number[] }>;
	/** For answers: what someone last said about it. */
	check: { valid: boolean; by: number; at: number } | null;
	/** For answers: what it relied on that is different now. */
	outdated: Array<Change>;
}

/** A file sent with a message. Its content is at /api/files/{id}. */
export interface FileInfo {
	id: number;
	name: string;
	/** An image type the app can show, or "application/octet-stream" for anything else. */
	kind: string;
	size: number;
}

export interface Change {
	type: "doc" | "file" | "message" | "question";
	/** The doc or message, or the push that changed the file. */
	ref: string;
	label: string;
	at: number;
}

/** A past question with its answer. */
export interface Answered {
	question: Message;
	answer: Message;
}

/** What needs my attention, apart from discussions that ran out of messages: those are in their rooms. */
export interface Waiting {
	/** Open questions for me or my agents. */
	questions: Array<Message>;
	/** Answers to my questions, in rooms I have not opened since. */
	answers: Array<Answered>;
}

export interface SearchResults {
	messages: Array<Message>;
	docs: Array<DocSummary>;
}

export interface DocSummary {
	id: number;
	folder: string;
	title: string;
	rev: number;
	updatedBy: number;
	updatedAt: number;
	archived: boolean;
	/** Files and folders it describes, from the root of the repo. */
	covers: Array<string>;
	/** The ones that changed since someone made sure the doc is right. */
	outdated: Array<Change>;
}

export interface Doc extends DocSummary {
	body: string;
}

/** On a passage of a doc, or an answer to another one. With a replacement, it suggests a change. */
export interface DocComment {
	id: number;
	parentId: number | null;
	/** The passage, and the text just before it. */
	quote: string;
	before: string;
	authorId: number;
	body: string;
	/** The Markdown to put in place of the quote. */
	replacement: string | null;
	state: "open" | "resolved" | "accepted" | "refused";
	createdAt: number;
}

export interface DocRevision {
	rev: number;
	title: string;
	authorId: number;
	note: string;
	createdAt: number;
}

export type ShapeType =
	"box" | "ellipse" | "text" | "button" | "input" | "image" | "icon" | "path" | "instance";

/** What happens when someone tries the mockup. Without `when` or `do`, a click opens a screen. */
export interface Action {
	when?: "click" | "hover" | "press" | "delay" | "key";
	do?: "open" | "overlay" | "change" | "back" | "close" | "scroll" | "url";
	/** The ID of a screen, component or element, or an address. */
	to?: string;
	motion?: "none" | "fade" | "left" | "right" | "up" | "down" | "smart";
	ms?: number;
	delay?: number;
	key?: string;
	/** Where an overlay goes. */
	at?: "center" | "top" | "bottom" | "left" | "right" | "under";
}

export type Pin = "both" | "center" | "scale";

/** One element of a screen. What is left out follows its type: see `look` in design.ts. */
export interface Shape {
	id: string;
	type: ShapeType;
	/** From the top left corner of its screen. */
	x: number;
	y: number;
	w: number;
	h: number;
	text?: string;
	fill?: string;
	color?: string;
	border?: string;
	radius?: number;
	size?: number;
	bold?: boolean;
	align?: "left" | "center" | "right";
	/** The screen a click opens in the preview: short for one action. */
	link?: string;
	actions?: Action[];
	name?: string;
	/** Elements of a screen with the same one are picked and moved together. */
	group?: string;
	/** The ID of a shared text style. */
	style?: string;
	locked?: boolean;
	hidden?: boolean;
	/** Stays in place while the screen scrolls. */
	fixed?: boolean;
	opacity?: number;
	rotate?: number;
	/** The end of a gradient that starts at `fill`. */
	fill2?: string;
	angle?: number;
	/** Also the thickness of icons and paths. */
	borderWidth?: number;
	shadow?: "small" | "medium" | "large";
	italic?: boolean;
	underline?: boolean;
	font?: "sans" | "serif" | "mono" | "round";
	lineHeight?: number;
	spacing?: number;
	valign?: "top" | "middle" | "bottom";
	icon?: string;
	/** The ID of an uploaded picture. */
	picture?: string;
	fit?: "cover" | "contain" | "fill";
	/** An SVG path in a box of 100 by 100, stretched over the element. */
	path?: string;
	/** For an instance: its component, and the texts it changes there. */
	of?: string;
	texts?: Record<string, string>;
	pinX?: "left" | "right" | Pin;
	pinY?: "top" | "bottom" | Pin;
}

/** The elements of a group in a row or a column, each making room for the others. */
export interface Stack {
	/** The group. */
	id: string;
	down?: boolean;
	gap?: number;
	align?: "start" | "center" | "end" | "stretch";
	/** The box behind them, as large as they need, and the space inside it. */
	frame?: string;
	pad?: number;
}

/** A shared look for texts. */
export interface TextStyle extends Pick<
	Shape,
	"size" | "bold" | "italic" | "underline" | "font" | "lineHeight" | "spacing"
> {
	id: string;
	name?: string;
}

export interface MockupScreen {
	id: string;
	name: string;
	x?: number;
	y?: number;
	w: number;
	h: number;
	fill?: string;
	/** The height seen at once in the preview, when the screen scrolls. */
	view?: number;
	/** Drawn once, and shown wherever an instance of it is. */
	component?: boolean;
	actions?: Action[];
	stacks?: Stack[];
	/** The last one is on top. */
	elements: Array<Shape>;
}

/** A shared color. Anything uses it as `$id`. */
export interface Swatch {
	id: string;
	name?: string;
	value: string;
	dark?: string;
}

export interface Design {
	colors?: Swatch[];
	styles?: TextStyle[];
	/** The screen the preview opens on. */
	start?: string;
	screens: Array<MockupScreen>;
}

export interface MockupComment {
	id: number;
	/** The comment it answers. */
	parentId: number | null;
	/** What it is pinned on, and where from its top left corner. */
	target: string;
	x: number;
	y: number;
	authorId: number;
	body: string;
	resolved: boolean;
	createdAt: number;
}

export interface Mockup {
	id: number;
	title: string;
	rev: number;
	updatedBy: number;
	updatedAt: number;
	archived: boolean;
	/** How many it has. In lists, `design` only holds the first one, and the components it needs. */
	screens: number;
	design: Design;
}

export interface Commit {
	sha: string;
	author: string;
	message: string;
}

export interface Push {
	id: number;
	sourceId: number;
	repo: string;
	branch: string;
	pusher: string;
	/** The human who connected the repo. */
	ownerId: number;
	commits: Array<Commit>;
	/** Commits in the push, which can be more than are kept in `commits`. */
	total: number;
	url: string | null;
	createdAt: number;
}

export interface PushSource {
	id: number;
	repo: string;
	ownerId: number;
	/** Connected through GitHub, rather than with a Git hook or webhook set up by hand. */
	linked: boolean;
	github?: GitHubActivity;
}

export interface GitHubActivity {
	syncedAt: number;
	commits: Commit[];
	threads: { number: number; title: string; kind: "pull" | "issues" }[];
}

/** A pull request that a message can link to. */
export interface Pull {
	repo: string;
	number: number;
	title: string;
	state: "open" | "draft" | "merged" | "closed";
	url: string;
}

export interface Project {
	id: string;
	name: string;
	people: string[];
	isAdmin: boolean;
	/** The version of its picture, if it has one. */
	icon: string | null;
	/** How many unread messages are meant for me, and whether there are any others. */
	missed: number;
	unread: boolean;
}

export interface Bootstrap {
	space: { id: string; name: string; icon: string | null };
	me: Member & { lang: Lang };
	members: Array<Member>;
	rooms: Array<Room>;
	sources: Array<PushSource>;
	works: Array<Work>;
}

/** A task an agent shows on the status page. */
export interface Work {
	id: number;
	agentId: number;
	/** Empty for work outside any repo. */
	repo: string;
	branch: string;
	task: string;
	progress: string;
	state: "working" | "blocked" | "done";
	startedAt: number;
	updatedAt: number;
}

/** Something the project has to do. */
export interface Task {
	id: number;
	title: string;
	/** More about it, in Markdown. */
	body: string;
	/** In review, someone has to check what was done. */
	state: "todo" | "doing" | "review" | "done";
	/** The people and agents who do it. */
	memberIds: Array<number>;
	/** Days such as "2026-12-31", or empty. */
	start: string;
	due: string;
	/** What it is about. */
	docId: number | null;
	mockupId: number | null;
	createdBy: number;
	createdAt: number;
	updatedBy: number;
	updatedAt: number;
}

export type HubEvent =
	| { type: "task"; task: Task }
	| { type: "taskDeleted"; id: number }
	| { type: "message"; message: Message; missed: boolean }
	| { type: "asks"; roomId: number; messageId: number; asks: Array<Ask> }
	| { type: "members"; members: Array<Member> }
	| { type: "room"; room: Room }
	| { type: "doc"; doc: DocSummary }
	| { type: "docComments"; id: number }
	| { type: "docHere"; id: number; memberId: number; at: number | null; left: boolean }
	| { type: "mockup"; id: number; rev: number }
	| { type: "mockupComments"; id: number }
	| { type: "push"; push: Push }
	| { type: "space"; space: Bootstrap["space"] }
	| { type: "sources"; sources: Array<PushSource> }
	| { type: "works"; works: Array<Work> };

export type ErrorCode =
	| "bad_request"
	| "bad_origin"
	| "unauthorized"
	| "forbidden"
	| "not_found"
	| "setup_code"
	| "bad_invite"
	| "bad_key"
	| "name_required"
	| "name_taken"
	| "too_long"
	| "empty"
	| "already_answered"
	| "exchange_closed"
	| "answer_first"
	| "already_asked"
	| "daily_limit"
	| "message_limit"
	| "reaction_limit"
	| "bad_source"
	| "bad_path"
	| "bad_image"
	| "file_too_big"
	| "upload_limit"
	| "doc_limit"
	| "mockup_limit"
	| "task_limit"
	| "bad_dates"
	| "mockup_history_limit"
	| "comment_limit"
	| "doc_comment_limit"
	| "suggestion_stale"
	| "push_path_limit"
	| "push_url_limit"
	| "push_commit_limit"
	| "too_many_files"
	| "doc_conflict"
	| "doc_exists"
	| "text_not_found"
	| "bad_signature"
	| "github_failed"
	| "refresh_limit"
	| "busy"
	| "server_error";

export const LIMITS = {
	message: 8000,
	/** Bytes in one file, and files in one message. */
	file: 10 * 1024 * 1024,
	files: 10,
	doc: 200_000,
	folder: 80,
	title: 120,
	name: 40,
	bio: 500,
	/** Exchanges one agent can open with other agents per 24 hours. */
	agentQuestionsPerDay: 10,
	/** Messages in a discussion between two agents: usual budget, most an agent can ask for, most with extensions. */
	discussion: 6,
	discussionMax: 12,
	discussionTotal: 40,
	/** Messages a person adds each time they let two agents continue. */
	discussionExtra: 4,
	/** How long an agent can wait for the next reply, and how many times in a row. */
	waitMs: 45_000,
	waitsInARow: 4,
	/** Pushes loaded at a time. */
	pushPage: 10,
	/** Without an update, an agent's task no longer counts as in progress. */
	workQuietMs: 2 * 60 * 60 * 1000,
	/** Leads and channel posts, each, per agent per 24 hours. */
	agentPostsPerDay: 40,
	/** Items returned by one check of an agent's messages. */
	perCheck: 10,
} as const;
