"use client";

import { closeNotifications } from "./notify.ts";
import { forgetDrafts, keepDrafts, takeDrafts } from "./drafts.ts";
import { useSyncExternalStore } from "react";
import type {
	Project,
	Pull,
	Bootstrap,
	HubEvent,
	Lang,
	Member,
	Message,
	MockupScreen,
	Push,
	Room,
	Shape,
	Stack,
	Waiting,
	Task,
} from "./shared.ts";
import type { Upload } from "./files.tsx";
import { canvasData } from "./compress.ts";
import type { Crop } from "./crop.ts";
import type { Bar, BarName } from "./bars.tsx";
import { dropEarly, takeEarly } from "./early.ts";
import { detectLang, errorText, setLang, t } from "./i18n.ts";

export class ApiError extends Error {
	readonly code: string;
	constructor(code: string) {
		super(code);
		this.code = code;
	}
}

interface Thread {
	list: Message[];
	/** There may be older messages to load. */
	more: boolean;
}

/** Text of a doc that is not saved yet, and the text it started from. */
export interface DocDraft {
	was: string;
	body: string;
}

/** A notice, with at most one thing to do about it. */
interface Toast {
	text: string;
	action?: { label: string; act: () => void };
}

interface State {
	/** Bars someone resized or folded on this device. */
	bars: Partial<Record<BarName, Bar>>;
	docFolder: string | null;
	status: "loading" | "signedOut" | "ready";
	boot: Bootstrap | null;
	threads: Map<number, Thread>;
	/** Bumped when any doc changes, so lists and open docs refresh. */
	docsVersion: number;
	/** The latest version heard of for each doc, and a number that grows when its comments change. */
	docRevs: Map<number, number>;
	docComments: Map<number, number>;
	/** Who has each doc open, where their cursor is, and when they last said so. */
	docHere: Map<number, Map<number, { at: number | null; seen: number }>>;
	/** Bumped when any mockup changes, and the latest version heard of for each. */
	mockupsVersion: number;
	mockupRevs: Map<number, number>;
	/** Bumped when the comments on a mockup change. */
	mockupComments: Map<number, number>;
	/** Copied elements and screens, shared between mockups in this session. */
	clipboard: { shapes: Shape[]; stacks: Stack[]; screens: MockupScreen[]; from: string } | null;
	pushes: Push[] | null;
	/** What the project has to do, once a page asked for it. */
	tasks: Task[] | null;
	/** All my projects, for what I missed in the others. */
	projects: Project[] | null;
	waiting: Waiting;
	online: boolean;
	toast: Toast | null;
	/** Unsent text per room, kept while moving around the app. */
	drafts: Map<number, string>;
	/** The message each of those drafts replies to. */
	replies: Map<number, Message>;
	/** Files added to those drafts. */
	uploads: Map<number, Upload[]>;
	docDrafts: Map<number, DocDraft>;
	/** The personal key, shown once after joining. */
	newKey: string | null;
}

export const state: State = {
	bars: {},
	docFolder: null,
	status: "loading",
	boot: null,
	threads: new Map(),
	docsVersion: 0,
	docRevs: new Map(),
	docComments: new Map(),
	docHere: new Map(),
	mockupsVersion: 0,
	mockupRevs: new Map(),
	mockupComments: new Map(),
	clipboard: null,
	pushes: null,
	tasks: null,
	projects: null,
	waiting: { questions: [], answers: [] },
	online: true,
	toast: null,
	drafts: new Map(),
	replies: new Map(),
	uploads: new Map(),
	docDrafts: new Map(),
	newKey: null,
};

const listeners = new Set<() => void>();
let version = 0;

export function update(change: Partial<State> = {}): void {
	Object.assign(state, change);
	version += 1;
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

/** Redraws the component whenever the state changes. */
export function useStore(): State {
	useSyncExternalStore(
		subscribe,
		() => version,
		() => 0,
	);
	return state;
}

/** Whether the app runs on this computer only. */
export function isLocal(): boolean {
	return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
}

// ---------- requests ----------

const session = new AbortController();
let writes = 0;

/** Something is on its way to the server. */
export const saving = (): boolean => writes > 0;

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
	const headers = new Headers();
	const project =
		state.boot?.space.id ??
		new URLSearchParams(location.search).get("project") ??
		sessionStorage.getItem("cowork-project");
	if (project && /^[a-z2-9]{12}$/.test(project)) headers.set("x-project", project);
	const init: RequestInit = { method, headers, signal: session.signal };
	if (body instanceof Blob) {
		headers.set("content-type", "application/octet-stream");
		init.body = body;
	} else if (method !== "GET") {
		headers.set("content-type", "application/json");
		init.body = JSON.stringify(body ?? {});
	}
	let response: Response;
	if (method !== "GET") writes += 1;
	try {
		response = await ((method === "GET" && takeEarly(path)) || fetch(`/api${path}`, init));
	} catch {
		throw new ApiError("server_error");
	} finally {
		if (method !== "GET") writes -= 1;
	}
	const data = (await response.json().catch(() => ({}))) as T & { error?: string };
	// Early requests can finish after sign-out even though the other fetches were cancelled.
	if (session.signal.aborted) throw new ApiError("unauthorized");
	if (!response.ok) {
		if (response.status === 401 && state.status === "ready") signedOut();
		if (response.status === 403 && path === "/me" && state.status === "ready") location.replace("/");
		// A proxy in front of the server can have its own, lower limit.
		throw new ApiError(data.error ?? (response.status === 413 ? "file_too_big" : "server_error"));
	}
	return data;
}

let toastTimer = 0;

export function showToast(text: string, action?: Toast["action"]): void {
	clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => update({ toast: null }), 5000);
	update({ toast: { text, ...(action ? { action } : {}) } });
}

let pullsAsked: Promise<Pull[]> | null = null;
let pullsUntil = 0;

/** The latest pull requests of the project, for suggestions. Empty when GitHub is out of reach. */
export function loadPulls(): Promise<Pull[]> {
	if (!state.boot?.sources.some((source) => source.linked)) return Promise.resolve([]);
	if (!pullsAsked || Date.now() > pullsUntil) {
		pullsUntil = Date.now() + 60_000;
		pullsAsked = api<Pull[]>("GET", "/pulls").catch(() => []);
	}
	return pullsAsked;
}

/** Runs an action and shows what went wrong, if anything. Returns whether it worked. */
export async function attempt(action: () => Promise<unknown>): Promise<boolean> {
	try {
		await action();
		return true;
	} catch (error) {
		if (!(error instanceof ApiError)) console.error(error);
		showToast(errorText(error instanceof ApiError ? error.code : "server_error"));
		return false;
	}
}

// ---------- session ----------

/** Numeric room and doc IDs are local to the project. Include the project in copied links. */
export function projectPath(path: string): string {
	const id = state.boot?.space.id;
	return id ? path + (path.includes("?") ? "&" : "?") + "project=" + id : path;
}

/** Each tab pins reads, writes and its socket to the same project. A fresh page
 * discards the previous project's caches, component state and pending requests. */
export function openProject(id: string): void {
	if (state.boot) keepDrafts(sessionStorage, state.boot.space.id, state);
	// Only files not sent yet cannot follow.
	leaving = ![...state.uploads.values()].some((files) => files.length > 0);
	location.replace("/?project=" + encodeURIComponent(id));
}

/** Opens the latest version on the same page, with what was being written. */
export function reloadKeepingDrafts(): void {
	if (state.boot) keepDrafts(sessionStorage, state.boot.space.id, state);
	leaving = ![...state.uploads.values()].some((files) => files.length > 0);
	location.reload();
}

/** What was being written is safe, so the browser has nothing to warn about. */
let leaving = false;
let started = false;

/** Called once by the app shell. */
export function init(): void {
	if (started) return;
	started = true;
	detectLang();
	addEventListener("beforeunload", (event) => {
		if (leaving) return;
		const unsent =
			[...state.drafts.values()].some((d) => d.trim()) ||
			[...state.uploads.values()].some((files) => files.length > 0);
		if (state.docDrafts.size > 0 || unsent) event.preventDefault();
	});
	// Other projects have their own connection, so this one asks from time to time.
	const look = () => {
		if (document.visibilityState === "visible" && (state.projects?.length ?? 0) > 1) void loadProjects();
	};
	setInterval(look, 30_000);
	document.addEventListener("visibilitychange", look);
	void start();
}

export async function loadProjects(): Promise<void> {
	const projects = await api<Project[]>("GET", "/projects").catch(() => null);
	// Not after signing out, and not when nothing changed.
	if (projects && state.boot && JSON.stringify(projects) !== JSON.stringify(state.projects))
		update({ projects });
}

/** What I missed in my other projects. */
export function elsewhere(): { missed: number; unread: boolean } {
	const others = (state.projects ?? []).filter((project) => project.id !== state.boot?.space.id);
	return {
		missed: others.reduce((sum, project) => sum + project.missed, 0),
		unread: others.some((project) => project.unread),
	};
}

export async function start(): Promise<void> {
	try {
		try {
			await loadBoot();
		} catch (err) {
			if (!(err instanceof ApiError && err.code === "forbidden")) throw err;
			const [first] = await api<Project[]>("GET", "/projects");
			if (!first) return signedOut();
			sessionStorage.setItem("cowork-project", first.id);
			if (location.pathname !== "/join") {
				openProject(first.id);
				return;
			}
			await loadBoot();
		}
		update({ status: "ready", online: true });
		listen();
		void loadProjects();
	} catch (error) {
		if (error instanceof ApiError && error.code === "unauthorized") return signedOut();
		update({ online: false });
		setTimeout(() => void start(), 2000);
	}
}

async function loadBoot(): Promise<void> {
	const boot = await api<Bootstrap>("GET", "/me");
	sessionStorage.setItem("cowork-project", boot.space.id);
	setLang(boot.me.lang);
	// It may have been asked before the server heard what was just read.
	for (const room of boot.rooms) {
		const known = state.boot?.rooms.find((r) => r.id === room.id);
		readTo(room, known?.lastReadId ?? 0);
	}
	// The installed app opens on "/". A notification finds its window by the project in its address.
	const url = new URL(location.href);
	if (url.pathname !== "/join" && !url.searchParams.has("project")) {
		url.searchParams.set("project", boot.space.id);
		history.replaceState(history.state, "", url);
	}
	update({ boot, ...takeDrafts(sessionStorage, boot.space.id) });
	refreshWaiting();
}

let waitingTimer = 0;

/** One action often sends several events, so this waits for the last of them. */
function refreshWaiting(): void {
	clearTimeout(waitingTimer);
	waitingTimer = window.setTimeout(() => {
		const { boot } = state;
		void api<Waiting>("GET", "/waiting")
			// Not after signing out, which can happen meanwhile.
			.then((waiting) => state.boot && boot && update({ waiting }))
			.catch(() => {});
	}, 150);
}

/** Chats between agents that ran out of messages since I last looked, when one of the agents is mine. */
export function stuckRooms(): Room[] {
	const { boot } = state;
	return (boot?.rooms ?? []).filter(
		({ exchange, lastMessageId, lastReadId }) =>
			exchange?.status === "limit" &&
			lastMessageId > lastReadId &&
			[exchange.openerId, exchange.otherId].some((id) => memberById(id)?.ownerId === boot?.me.id),
	);
}

export function waitingCount(): number {
	return state.waiting.questions.length + state.waiting.answers.length + stuckRooms().length;
}

export function signedOut(): void {
	const wasReady = state.status === "ready";
	if (wasReady) session.abort();
	dropEarly(); // Those requests were for whoever was signed in.
	sessionStorage.removeItem("cowork-project");
	forgetDrafts(sessionStorage);
	const closing = socket;
	socket = null;
	closing?.close();
	clearTimeout(waitingTimer);
	clearTimeout(readTimer);
	unsavedReads.clear();
	update({
		status: wasReady ? "loading" : "signedOut",
		newKey: null,
		toast: null,
		docFolder: null,
		boot: null,
		threads: new Map(),
		docRevs: new Map(),
		docComments: new Map(),
		docHere: new Map(),
		mockupRevs: new Map(),
		mockupComments: new Map(),
		clipboard: null,
		pushes: null,
		tasks: null,
		projects: null,
		waiting: { questions: [], answers: [] },
		drafts: new Map(),
		replies: new Map(),
		uploads: new Map(),
		docDrafts: new Map(),
		online: true,
	});
	// Start the next sign-in in a fresh document, without cached screens or the previous project's URL.
	if (wasReady) location.replace("/");
}

export async function chooseLang(lang: Lang): Promise<void> {
	setLang(lang);
	if (state.boot) state.boot.me.lang = lang;
	update();
	if (state.boot) await attempt(() => api("PATCH", "/me", { lang }));
}

// ---------- live updates ----------

let socket: WebSocket | null = null;
let retry = 0;

/** In `next dev` the hub runs on its own port, because Next.js does not pass WebSockets on. */
const SOCKET_ORIGIN = process.env.NEXT_PUBLIC_HUB_ORIGIN;

function listen(): void {
	const ws = new WebSocket(
		`${(SOCKET_ORIGIN ?? location.origin).replace(/^http/, "ws")}/api/ws?project=${state.boot!.space.id}`,
	);
	socket = ws;
	ws.onopen = () => {
		const missed = retry > 0;
		retry = 0;
		update({ online: true });
		// The server restarts to change version.
		if (missed) dispatchEvent(new Event("cowork-back"));
		void (missed ? catchUp() : refresh());
	};
	ws.onmessage = (event) => {
		if (socket === ws) apply(JSON.parse(String(event.data)) as HubEvent);
	};
	ws.onclose = (event) => {
		if (socket !== ws) return;
		if (event.code === 4002) return signedOut();
		reconnect(ws);
	};
}

function reconnect(ws: WebSocket): void {
	update({ online: false });
	retry += 1;
	const delay = Math.min(1000 * 2 ** (retry - 1), 15_000);
	setTimeout(async () => {
		// Asking who I am confirms the session is still valid. If it isn't, this signs out.
		const reachable = await api("GET", "/me").then(
			() => true,
			() => false,
		);
		if (socket !== ws) return;
		if (reachable) listen();
		else reconnect(ws);
	}, delay);
}

/** What was loaded before the socket opened may have changed since. */
async function refresh(): Promise<void> {
	try {
		await loadBoot();
		await Promise.all([...state.threads.keys()].map((id) => loadMessages(id)));
	} catch {} // What is on screen stays, and the socket reports what comes next.
}

/** Loads again what a room was showing. Its messages stay on screen meanwhile, with any edit in progress. */
async function reloadThread(roomId: number): Promise<void> {
	const from = state.threads.get(roomId)?.list[0]?.id ?? 0;
	let list: Message[] = [];
	let more = true;
	while (more && list.length < 500 && (list.length === 0 || list[0].id > from)) {
		const before = list.length > 0 ? `?before=${list[0].id}` : "";
		const page = await api<Message[]>("GET", `/rooms/${roomId}/messages${before}`);
		list = [...page, ...list];
		more = page.length === 50;
	}
	// What arrived while loading.
	const newest = list.at(-1)?.id ?? 0;
	const later = state.threads.get(roomId)?.list.filter((m) => m.id > newest) ?? [];
	state.threads.set(roomId, { list: [...list, ...later], more });
	update();
}

/** After a break, reloads what may have changed meanwhile. */
async function catchUp(): Promise<void> {
	await attempt(async () => {
		await loadBoot();
		await Promise.all([...state.threads.keys()].map(reloadThread));
	});
	// They stay on screen meanwhile, as emptying the list would close a task that is being edited.
	if (state.tasks) await attempt(async () => update({ tasks: await api<Task[]>("GET", "/tasks") }));
	update({
		pushes: null,
		docsVersion: state.docsVersion + 1,
		mockupsVersion: state.mockupsVersion + 1,
	});
}

function apply(event: HubEvent): void {
	const { boot } = state;
	if (!boot) return;
	switch (event.type) {
		case "message": {
			const { id, roomId } = event.message;
			const room = boot.rooms.find((r) => r.id === roomId);
			if (room) {
				room.missed = room.missed.filter((missed) => missed !== id);
				if (event.missed && id > room.lastReadId) room.missed.push(id);
			}
			addMessages(roomId, [event.message]);
			if (event.message.kind === "answer" || event.message.asks.length > 0) refreshWaiting();
			break;
		}
		case "asks": {
			const message = state.threads.get(event.roomId)?.list.find((m) => m.id === event.messageId);
			if (message) message.asks = event.asks;
			refreshWaiting();
			break;
		}
		case "members":
			boot.members = event.members;
			break;
		case "room":
			addRoom(event.room);
			break;
		case "doc":
			state.docsVersion += 1;
			state.docRevs.set(event.doc.id, event.doc.rev);
			refreshAnswers();
			break;
		case "docComments":
			state.docComments.set(event.id, (state.docComments.get(event.id) ?? 0) + 1);
			break;
		case "docHere": {
			const here = state.docHere.get(event.id) ?? new Map();
			if (event.left) here.delete(event.memberId);
			else here.set(event.memberId, { at: event.at, seen: Date.now() });
			state.docHere.set(event.id, here);
			break;
		}
		case "mockup":
			state.mockupsVersion += 1;
			state.mockupRevs.set(event.id, event.rev);
			break;
		case "mockupComments":
			state.mockupComments.set(event.id, (state.mockupComments.get(event.id) ?? 0) + 1);
			break;
		case "task":
			if (state.tasks) putTask(event.task);
			break;
		case "taskDeleted":
			if (state.tasks) state.tasks = state.tasks.filter((task) => task.id !== event.id);
			break;
		case "push":
			state.docsVersion += 1; // It can put docs in doubt.
			refreshAnswers();
			if (state.pushes) state.pushes = [event.push, ...state.pushes];
			break;
		case "space":
			boot.space = event.space;
			break;
		case "sources":
			boot.sources = event.sources;
			break;
		case "works":
			boot.works = event.works;
			break;
	}
	update();
}

let answersTimer = 0;

/** A saved doc or a push can make answers out of date. The server knows which. */
function refreshAnswers(): void {
	// A doc is saved again and again while someone types.
	clearTimeout(answersTimer);
	answersTimer = window.setTimeout(() => {
		for (const [roomId, thread] of state.threads) {
			if (thread.list.some((m) => m.sources.length > 0)) void loadMessages(roomId).catch(() => {});
		}
	}, 2000);
}

export function addRoom(room: Room): void {
	const rooms = state.boot?.rooms;
	if (!rooms) return;
	const index = rooms.findIndex((r) => r.id === room.id);
	if (index < 0) rooms.push(room);
	// The server may not know yet what was just read.
	else {
		readTo(room, rooms[index].lastReadId);
		rooms[index] = room;
	}
	update();
}

function readTo(room: Room, messageId: number): void {
	room.lastReadId = Math.max(room.lastReadId, messageId);
	room.missed = room.missed.filter((id) => id > room.lastReadId);
}

export function addMessages(roomId: number, messages: Message[], more?: boolean): void {
	const room = state.boot?.rooms.find((r) => r.id === roomId);
	const newest = messages.at(-1);
	if (room && newest && newest.id >= room.lastMessageId) {
		const { id, authorId, createdAt, deleted } = newest;
		room.lastMessageId = id;
		room.last = { id, authorId, createdAt, deleted, body: deleted ? "" : excerpt(newest) };
	}
	const thread = state.threads.get(roomId);
	// Without a loaded thread, a single new message would hide the ones before it.
	if (!thread && more === undefined) return;
	const byId = new Map((thread?.list ?? []).map((m) => [m.id, m]));
	for (const message of messages) byId.set(message.id, message);
	state.threads.set(roomId, {
		list: [...byId.values()].sort((a, b) => a.id - b.id),
		more: more ?? thread?.more ?? false,
	});
	update();
}

export async function loadMessages(roomId: number, before?: number): Promise<void> {
	const query = before ? `?before=${before}` : "";
	const messages = await api<Message[]>("GET", `/rooms/${roomId}/messages${query}`);
	addMessages(roomId, messages, messages.length === 50);
}

const unsavedReads = new Map<number, number>();
let readTimer = 0;

/** Moves the mark up to the last message that was on screen. Scrolling moves it often, so the server hears less. */
export function markRead(room: Room, messageId: number): void {
	if (room.lastReadId >= messageId) return;
	void closeNotifications(state.boot?.space.id + ":" + room.id).catch(() => {});
	readTo(room, messageId);
	unsavedReads.set(room.id, messageId);
	update();
	if (!readTimer) saveReads();
}

function saveReads(): void {
	readTimer = 0;
	if (unsavedReads.size === 0) return;
	const saves = [...unsavedReads].map(([id, messageId]) => api("POST", `/rooms/${id}/read`, { messageId }));
	unsavedReads.clear();
	void Promise.allSettled(saves).then(refreshWaiting);
	readTimer = window.setTimeout(saveReads, 300);
}

/** Opens the private chat with someone and returns its room. */
export async function openDm(member: Member): Promise<Room> {
	const room = await api<Room>("POST", "/dms", { memberId: member.id });
	addRoom(room);
	update();
	return room;
}

// ---------- tasks ----------

/** Puts a task in the list, in place of what it was. */
export function putTask(task: Task): void {
	const others = (state.tasks ?? []).filter((one) => one.id !== task.id);
	// Two changes can arrive in the other order.
	const known = state.tasks?.find((one) => one.id === task.id);
	state.tasks = [...others, known && known.updatedAt > task.updatedAt ? known : task];
}

/** Changes a task, or adds one without an ID, and shows it right away. */
export async function saveTask(change: Partial<Task>, id?: number): Promise<Task> {
	const task = await api<Task>(id ? "PATCH" : "POST", id ? `/tasks/${id}` : "/tasks", change);
	putTask(task);
	update();
	return task;
}

// ---------- profiles ----------

/** Sizes in pixels, large enough for sharp screens. The server refuses larger banners and backgrounds. */
export const PICTURES = {
	avatar: { width: 256, height: 256 },
	banner: { width: 1200, height: 480 },
	background: { width: 1600, height: 1000 },
};

export type PictureKind = keyof typeof PICTURES;

/** Reads a picture the right way up. */
export async function openPicture(file: File): Promise<ImageBitmap> {
	return createImageBitmap(file).catch(() => {
		throw new ApiError("bad_image");
	});
}

/** Fills the canvas with the chosen part of the picture. */
export function drawCrop(canvas: HTMLCanvasElement, source: ImageBitmap, crop: Crop): void {
	const pen = canvas.getContext("2d")!;
	pen.fillStyle = "white"; // Profile pictures have no transparency.
	pen.fillRect(0, 0, canvas.width, canvas.height);
	pen.imageSmoothingQuality = "high";
	pen.drawImage(source, crop.left, crop.top, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
}

/** Crops the picture and shrinks it. This also drops its location and other metadata. */
export async function setPicture(
	path: string,
	kind: PictureKind,
	source: ImageBitmap,
	crop: Crop,
): Promise<void> {
	const canvas = Object.assign(document.createElement("canvas"), PICTURES[kind]);
	drawCrop(canvas, source, crop);
	await api("PUT", path, { image: canvasData(canvas) });
}

export function pictureUrl(member: Member | undefined, kind: "avatar" | "banner" = "avatar"): string | null {
	const version = member?.[kind];
	return version ? projectPath(`/api/members/${member.id}/${kind}?v=${version}`) : null;
}

export function roomPictureUrl(room: Room, kind: "picture" | "background" = "picture"): string | null {
	const version = room[kind];
	return version ? projectPath(`/api/rooms/${room.id}/${kind}?v=${version}`) : null;
}

/** Each project's picture is asked from that project, so a list can show them all. */
export const iconUrl = (project: { id: string; icon: string | null }): string =>
	project.icon ? `/api/icon?v=${project.icon}&project=${project.id}` : "/icon.svg";

// ---------- lookups ----------

export function memberById(id: number | null): Member | undefined {
	return state.boot?.members.find((m) => m.id === id);
}

export function nameOf(id: number | null): string {
	return memberById(id)?.name ?? "?";
}

/** The other side of a private chat I am one of the two people in. Me, in my chat with myself. */
export function partner(room: Room): Member | undefined {
	const me = state.boot?.me.id;
	if (!me || !room.betweenIds.includes(me)) return undefined;
	return memberById(room.betweenIds.find((id) => id !== me) ?? me);
}

/** What a message says, where there is only room for a line or two. */
export function excerpt(message: Message): string {
	if (message.deleted) return t("messageDeleted");
	return message.body || message.files.map((file) => file.name).join(", ");
}

/** A room's name inside a sentence or a list. */
export function roomLabel(roomId: number): string {
	const room = state.boot?.rooms.find((r) => r.id === roomId);
	if (!room) return "?";
	return room.kind === "channel" ? `#${room.name}` : roomTitle(room);
}

export function roomTitle(room: Room): string {
	if (room.kind === "channel") return room.name;
	return partner(room)?.name ?? room.betweenIds.map(nameOf).join(" ↔ ");
}
