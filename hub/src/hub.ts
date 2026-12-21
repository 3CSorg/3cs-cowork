import { DurableObject } from "cloudflare:workers";
import { handleMcp } from "./mcp.ts";
import { parseGitHub, parseHook } from "./push.ts";
import type { ParsedPush } from "./push.ts";
import { SCHEMA } from "./schema.ts";
import { LIMITS } from "./shared.ts";
import type {
	Ask,
	AskKind,
	AskStatus,
	Bootstrap,
	Commit,
	Doc,
	DocRevision,
	DocSummary,
	Exchange,
	HubEvent,
	Lang,
	Member,
	Message,
	Push,
	PushSource,
	Room,
	Source,
} from "./shared.ts";
import { HubError, errorResponse, newKey, randomId, sha256, slug, text, validSignature } from "./util.ts";

type Row = Record<string, SqlStorageValue>;

const DAY = 24 * 60 * 60 * 1000;
const PAGE = 50;
const MEMBERS = `SELECT m.*, (SELECT COUNT(*) FROM asks a WHERE a.agent_id = m.id AND a.status = 'open') AS waiting
	FROM members m`;
const MENTION = /(?<![\w@/.])@([a-z0-9][a-z0-9-]*)/gi;

export interface NewMessage {
	roomId: number;
	body: string;
	mode: AskKind;
	replyTo?: number | null;
}

/** One pending item for an agent, with who sent it and what was said just before. */
export interface InboxItem {
	ask: Ask;
	message: Message;
	/** Set when the question is a turn in an exchange with another agent. */
	exchange: Exchange | null;
	before: Array<Message>;
}

/** One space: its members, chat, docs and push feed. Every rule is enforced here. */
export class Hub extends DurableObject<Env> {
	private readonly sql: SqlStorage;
	/** Agents waiting for a reply right now, by agent. */
	private readonly waiters = new Map<number, () => void>();

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		this.sql.exec(SCHEMA);
	}

	// ---------- requests ----------

	override async fetch(request: Request): Promise<Response> {
		try {
			return await this.route(request);
		} catch (error) {
			return errorResponse(error);
		}
	}

	private async route(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const spaceId = request.headers.get("x-space") ?? "";
		const key = request.headers.get("x-key") ?? "";

		if (url.pathname.startsWith("/hooks/")) {
			return this.receivePush(url.pathname, request);
		}
		if (url.pathname === "/mcp") {
			const agent = await this.authenticate(key, "agent");
			this.sql.exec("UPDATE members SET last_seen = ? WHERE id = ?", Date.now(), agent.id);
			this.announceMembers();
			return handleMcp(this, agent, request);
		}

		const at = `${request.method} ${url.pathname.slice("/api".length)}`;
		if (at === "POST /spaces") {
			return this.createSpace(spaceId, await readJson(request));
		}
		if (at === "POST /join") {
			return this.join(spaceId, await readJson(request));
		}
		if (at === "POST /login") {
			const me = await this.authenticate(key, "key");
			return Response.json({ session: await this.issue(spaceId, me.id, "session") });
		}

		const me = await this.authenticate(key, "session");
		if (at === "GET /ws") {
			return this.openSocket(request, me);
		}
		return this.api(at, url, me, request, spaceId, key);
	}

	private async api(
		at: string,
		url: URL,
		me: Member,
		request: Request,
		spaceId: string,
		key: string,
	): Promise<Response> {
		const id = Number(/\/(\d+)/.exec(at)?.[1] ?? 0);
		const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
		const body = request.method === "GET" ? {} : await readJson(request);

		switch (at.replace(/\/\d+/, "/:id").replace(/\/\d+/, "/:rev")) {
			case "GET /me":
				return Response.json(this.bootstrap(me, spaceId));
			case "PATCH /me":
				this.sql.exec("UPDATE members SET lang = ? WHERE id = ?", asLang(body.lang), me.id);
				return ok();
			case "POST /logout":
				this.sql.exec("DELETE FROM tokens WHERE hash = ?", await sha256(key));
				return ok();

			case "GET /rooms/:id/messages":
				return Response.json(this.readRoom(me, id, before, PAGE));
			case "POST /rooms/:id/messages":
				return Response.json(
					this.say(me, {
						roomId: id,
						body: text(body.body, LIMITS.message),
						mode: body.mode === "lead" ? "lead" : "question",
						replyTo: typeof body.replyTo === "number" ? body.replyTo : null,
					}),
				);
			case "POST /rooms/:id/read":
				this.markRead(me, id, Number(body.messageId) || 0);
				return ok();
			case "POST /rooms":
				return Response.json(this.createChannel(me, body));
			case "POST /dms":
				return Response.json(this.openDm(me, Number(body.memberId)));
			case "POST /asks/:id/cancel":
				this.cancelAsk(me, id);
				return ok();

			case "POST /exchanges/:id/extend":
				this.extendExchange(me, id);
				return ok();
			case "POST /exchanges/:id/stop":
				this.stopExchange(me, id);
				return ok();

			case "POST /agents":
				return Response.json(await this.createAgent(me, spaceId, body));
			case "POST /agents/:id/key":
				return Response.json({ key: await this.replaceAgentKey(me, spaceId, id) });
			case "POST /members/:id/remove":
				this.removeMember(me, id);
				return ok();
			case "POST /invites":
				return Response.json({ code: await this.createInvite(me) });
			case "POST /key":
				this.sql.exec("DELETE FROM tokens WHERE member_id = ? AND kind = 'key'", me.id);
				return Response.json({ key: await this.issue(spaceId, me.id, "key") });

			case "GET /docs":
				return Response.json(
					this.listDocs(url.searchParams.get("q") ?? "", url.searchParams.has("archived")),
				);
			case "POST /docs":
				return Response.json(
					this.createDoc(me, text(body.title, LIMITS.title), text(body.body, LIMITS.doc, false)),
				);
			case "GET /docs/:id":
				return Response.json(this.readDoc(id));
			case "PUT /docs/:id":
				return Response.json(
					this.saveDoc(me, id, Number(body.baseRev), {
						title: text(body.title, LIMITS.title),
						body: text(body.body, LIMITS.doc, false),
						note: "",
					}),
				);
			case "GET /docs/:id/history":
				return Response.json(this.docHistory(id));
			case "GET /docs/:id/history/:rev":
				return Response.json(this.docRevision(id, Number(at.split("/").at(-1))));
			case "POST /docs/:id/archive":
				return Response.json(this.archiveDoc(id, body.archived !== false));

			case "GET /pushes":
				return Response.json(this.listPushes(before, PAGE));
			case "POST /sources":
				return Response.json(this.createSource(me, text(body.repo, LIMITS.title)));
			case "POST /sources/:id/remove":
				this.removeSource(me, id);
				return ok();
			default:
				throw new HubError("not_found", 404);
		}
	}

	// ---------- accounts ----------

	private async authenticate(key: string, kind: "session" | "key" | "agent"): Promise<Member> {
		const hash = await sha256(key);
		const row = this.sql
			.exec(
				`${MEMBERS} JOIN tokens t ON t.member_id = m.id
				 WHERE t.hash = ? AND t.kind = ? AND m.removed_at IS NULL`,
				hash,
				kind,
			)
			.toArray()[0];
		if (!row) {
			throw new HubError(kind === "key" ? "bad_key" : "unauthorized", 401, "This key is not valid.");
		}
		return toMember(row);
	}

	private async issue(spaceId: string, memberId: number, kind: string): Promise<string> {
		const key = newKey(spaceId);
		const hash = await sha256(key);
		this.sql.exec(
			"INSERT INTO tokens (hash, member_id, kind, created_at) VALUES (?, ?, ?, ?)",
			hash,
			memberId,
			kind,
			Date.now(),
		);
		return key;
	}

	private addMember(fields: {
		kind: "human" | "agent";
		name: string;
		ownerId?: number;
		model?: string;
		isAdmin?: boolean;
		lang?: Lang;
	}): number {
		const handle = slug(fields.name);
		if (!handle) {
			throw new HubError("name_required");
		}
		if (this.sql.exec("SELECT 1 FROM members WHERE handle = ?", handle).toArray().length > 0) {
			throw new HubError("name_taken", 409, `The name @${handle} is taken.`);
		}
		return Number(
			this.sql
				.exec(
					`INSERT INTO members (kind, handle, name, owner_id, model, is_admin, lang, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
					fields.kind,
					handle,
					fields.name,
					fields.ownerId ?? null,
					fields.model ?? null,
					fields.isAdmin ? 1 : 0,
					fields.lang ?? "en",
					Date.now(),
				)
				.one().id,
		);
	}

	private async createSpace(spaceId: string, body: Record<string, unknown>): Promise<Response> {
		if (this.meta("name") !== null) {
			throw new HubError("forbidden", 403);
		}
		const spaceName = text(body.spaceName, LIMITS.name);
		const lang = asLang(body.lang);
		const id = this.addMember({
			kind: "human",
			name: text(body.name, LIMITS.name),
			isAdmin: true,
			lang,
		});
		this.sql.exec("INSERT INTO meta (key, value) VALUES ('name', ?)", spaceName);
		this.insertRoom("channel", lang === "fr" ? "général" : "general", "", null);
		return Response.json({
			session: await this.issue(spaceId, id, "session"),
			key: await this.issue(spaceId, id, "key"),
		});
	}

	private async join(spaceId: string, body: Record<string, unknown>): Promise<Response> {
		const hash = await sha256(text(body.code, 100));
		const name = text(body.name, LIMITS.name);
		const invite = this.sql
			.exec("SELECT 1 FROM invites WHERE hash = ? AND expires_at > ?", hash, Date.now())
			.toArray();
		if (invite.length === 0) {
			throw new HubError("bad_invite", 403);
		}
		const id = this.addMember({ kind: "human", name, lang: asLang(body.lang) });
		this.sql.exec("DELETE FROM invites WHERE hash = ?", hash);
		this.announceMembers();
		return Response.json({
			session: await this.issue(spaceId, id, "session"),
			key: await this.issue(spaceId, id, "key"),
		});
	}

	private async createInvite(me: Member): Promise<string> {
		const code = randomId(24);
		const hash = await sha256(code);
		this.sql.exec("DELETE FROM invites WHERE expires_at < ?", Date.now());
		this.sql.exec(
			"INSERT INTO invites (hash, created_by, expires_at) VALUES (?, ?, ?)",
			hash,
			me.id,
			Date.now() + 7 * DAY,
		);
		return code;
	}

	private async createAgent(
		me: Member,
		spaceId: string,
		body: Record<string, unknown>,
	): Promise<{ agent: Member; key: string }> {
		const id = this.addMember({
			kind: "agent",
			name: text(body.name, LIMITS.name),
			ownerId: me.id,
			model: text(body.model, LIMITS.name, false),
		});
		const key = await this.issue(spaceId, id, "agent");
		this.announceMembers();
		return { agent: this.member(id), key };
	}

	private async replaceAgentKey(me: Member, spaceId: string, agentId: number): Promise<string> {
		const agent = this.member(agentId);
		if (agent.kind !== "agent" || agent.removed) {
			throw new HubError("not_found", 404);
		}
		if (agent.ownerId !== me.id) {
			throw new HubError("forbidden", 403);
		}
		this.sql.exec("DELETE FROM tokens WHERE member_id = ?", agentId);
		return this.issue(spaceId, agentId, "agent");
	}

	/** You can remove your own agents; the admin can remove anyone else. Removing a person removes their agents. */
	private removeMember(me: Member, id: number): void {
		const target = this.member(id);
		if (target.id === me.id || !(me.isAdmin || target.ownerId === me.id)) {
			throw new HubError("forbidden", 403);
		}
		const ids = [
			id,
			...this.members()
				.filter((m) => m.ownerId === id)
				.map((m) => m.id),
		];
		for (const memberId of ids) {
			this.sql.exec("UPDATE members SET removed_at = ? WHERE id = ?", Date.now(), memberId);
			this.sql.exec("DELETE FROM tokens WHERE member_id = ?", memberId);
			this.sql.exec("DELETE FROM invites WHERE created_by = ?", memberId);
			this.sql.exec("UPDATE asks SET status = 'cancelled' WHERE agent_id = ? AND status = 'open'", memberId);
			this.sql.exec(
				"UPDATE exchanges SET status = 'stopped' WHERE status = 'open' AND ? IN (opener_id, other_id)",
				memberId,
			);
			this.sql.exec("UPDATE sources SET removed_at = ? WHERE owner_id = ?", Date.now(), memberId);
			for (const socket of this.ctx.getWebSockets(String(memberId))) {
				socket.close(4001, "removed");
			}
		}
		this.announceMembers();
		this.broadcast({ type: "sources", sources: this.listSources() });
	}

	private meta(key: string): string | null {
		const row = this.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
		return row ? String(row.value) : null;
	}

	private announceMembers(): void {
		this.broadcast({ type: "members", members: this.members() });
	}

	/** Includes removed members, so old messages keep their author. */
	members(): Array<Member> {
		return this.sql.exec(`${MEMBERS} ORDER BY m.id`).toArray().map(toMember);
	}

	member(id: number): Member {
		const row = this.sql.exec(`${MEMBERS} WHERE m.id = ?`, id).toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404, "No such member.");
		}
		return toMember(row);
	}

	memberByHandle(handle: string): Member {
		const name = handle.trim().replace(/^@/, "").toLowerCase();
		const row = this.sql.exec(`${MEMBERS} WHERE m.handle = ? AND m.removed_at IS NULL`, name).toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404, `Nobody here is called @${name}.`);
		}
		return toMember(row);
	}

	private bootstrap(me: Member, spaceId: string): Bootstrap {
		const { lang } = this.sql.exec("SELECT lang FROM members WHERE id = ?", me.id).one();
		return {
			space: { id: spaceId, name: this.meta("name") ?? "" },
			me: { ...me, lang: asLang(lang) },
			members: this.members(),
			rooms: this.rooms(me),
			sources: this.listSources(),
		};
	}

	// ---------- rooms ----------

	rooms(viewer: Member): Array<Room> {
		return this.sql
			.exec("SELECT * FROM rooms ORDER BY kind, id")
			.toArray()
			.map((row) => this.toRoom(row, viewer.id))
			.filter((room) => canSee(room, viewer.id));
	}

	/** The room, if this member is allowed to see it. */
	room(viewer: Member, id: number): Room {
		const row = this.sql.exec("SELECT * FROM rooms WHERE id = ?", id).toArray()[0];
		const room = row && this.toRoom(row, viewer.id);
		if (!room || !canSee(room, viewer.id)) {
			throw new HubError("not_found", 404, "No such room.");
		}
		return room;
	}

	private toRoom(row: Row, viewerId: number): Room {
		const id = Number(row.id);
		const last = this.sql.exec("SELECT MAX(id) AS id FROM messages WHERE room_id = ?", id).one();
		const read = this.sql
			.exec("SELECT last_id FROM reads WHERE room_id = ? AND member_id = ?", id, viewerId)
			.toArray()[0];
		return {
			id,
			kind: row.kind === "dm" ? "dm" : "channel",
			name: String(row.name),
			topic: String(row.topic),
			memberIds: this.sql
				.exec("SELECT member_id FROM room_members WHERE room_id = ?", id)
				.toArray()
				.map((r) => Number(r.member_id)),
			betweenIds: row.dm_key ? String(row.dm_key).split(":").map(Number) : [],
			lastMessageId: Number(last.id ?? 0),
			lastReadId: Number(read?.last_id ?? 0),
			exchange: this.exchangeIn(id),
		};
	}

	private insertRoom(kind: string, name: string, topic: string, dmKey: string | null): number {
		return Number(
			this.sql
				.exec(
					"INSERT INTO rooms (kind, name, topic, dm_key, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
					kind,
					name,
					topic,
					dmKey,
					Date.now(),
				)
				.one().id,
		);
	}

	private createChannel(me: Member, body: Record<string, unknown>): Room {
		const name = text(body.name, LIMITS.name).replace(/^#/, "").trim().toLowerCase().replaceAll(/\s+/g, "-");
		if (!name) {
			throw new HubError("name_required");
		}
		const taken = this.sql.exec("SELECT 1 FROM rooms WHERE kind = 'channel' AND name = ?", name).toArray();
		if (taken.length > 0) {
			throw new HubError("name_taken", 409);
		}
		const id = this.insertRoom("channel", name, text(body.topic, LIMITS.title, false), null);
		this.announceRoom(id);
		return this.room(me, id);
	}

	/** Opens the private room between two members, creating it the first time. */
	openDm(me: Member, otherId: number): Room {
		const other = this.member(otherId);
		if (other.id === me.id || other.removed) {
			throw new HubError("bad_request");
		}
		const pair = [me.id, other.id].sort((a, b) => a - b);
		const dmKey = pair.join(":");
		const existing = this.sql.exec("SELECT id FROM rooms WHERE dm_key = ?", dmKey).toArray()[0];
		if (existing) {
			return this.room(me, Number(existing.id));
		}
		const id = this.insertRoom("dm", "", "", dmKey);
		const readers = new Set(pair);
		for (const member of [me, other]) {
			if (member.ownerId) {
				readers.add(member.ownerId);
			}
		}
		for (const memberId of readers) {
			this.sql.exec("INSERT INTO room_members (room_id, member_id) VALUES (?, ?)", id, memberId);
		}
		this.announceRoom(id);
		return this.room(me, id);
	}

	private announceRoom(id: number): void {
		for (const member of this.members()) {
			if (member.kind !== "human" || member.removed) {
				continue;
			}
			const row = this.sql.exec("SELECT * FROM rooms WHERE id = ?", id).one();
			const room = this.toRoom(row, member.id);
			if (canSee(room, member.id)) {
				this.send(member.id, { type: "room", room });
			}
		}
	}

	private markRead(me: Member, roomId: number, messageId: number): void {
		const room = this.room(me, roomId);
		this.sql.exec(
			`INSERT INTO reads (room_id, member_id, last_id) VALUES (?1, ?2, ?3)
			 ON CONFLICT DO UPDATE SET last_id = MAX(last_id, ?3)`,
			roomId,
			me.id,
			Math.min(messageId, room.lastMessageId),
		);
	}

	// ---------- messages ----------

	readRoom(viewer: Member, roomId: number, before: number, limit: number): Array<Message> {
		this.room(viewer, roomId);
		return this.sql
			.exec(
				"SELECT * FROM messages WHERE room_id = ? AND id < ? ORDER BY id DESC LIMIT ?",
				roomId,
				before,
				limit,
			)
			.toArray()
			.reverse()
			.map((row) => this.toMessage(row));
	}

	message(viewer: Member, id: number): Message {
		const row = this.sql.exec("SELECT * FROM messages WHERE id = ?", id).toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404, `There is no message ${id}.`);
		}
		this.room(viewer, Number(row.room_id));
		return this.toMessage(row);
	}

	private toMessage(row: Row): Message {
		const id = Number(row.id);
		return {
			id,
			roomId: Number(row.room_id),
			authorId: Number(row.author_id),
			kind: row.kind === "answer" ? "answer" : "chat",
			body: String(row.body),
			replyTo: row.reply_to === null ? null : Number(row.reply_to),
			sources: JSON.parse(String(row.sources)) as Array<Source>,
			isGuess: row.is_guess === 1,
			createdAt: Number(row.created_at),
			asks: this.asksOf(id),
		};
	}

	private asksOf(messageId: number): Array<Ask> {
		return this.sql
			.exec("SELECT * FROM asks WHERE message_id = ? ORDER BY id", messageId)
			.toArray()
			.map(toAsk);
	}

	private insertMessage(fields: {
		roomId: number;
		authorId: number;
		kind: Message["kind"];
		body: string;
		replyTo: number | null;
		sources?: Array<Source>;
		isGuess?: boolean;
	}): number {
		return Number(
			this.sql
				.exec(
					`INSERT INTO messages (room_id, author_id, kind, body, reply_to, sources, is_guess, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
					fields.roomId,
					fields.authorId,
					fields.kind,
					fields.body,
					fields.replyTo,
					JSON.stringify(fields.sources ?? []),
					fields.isGuess ? 1 : 0,
					Date.now(),
				)
				.one().id,
		);
	}

	private insertAsk(
		kind: AskKind,
		messageId: number,
		askerId: number,
		agentId: number,
		exchangeId: number | null = null,
	): void {
		this.sql.exec(
			`INSERT INTO asks (kind, message_id, asker_id, agent_id, exchange_id, created_at)
			 VALUES (?, ?, ?, ?, ?, ?)`,
			kind,
			messageId,
			askerId,
			agentId,
			exchangeId,
			Date.now(),
		);
	}

	/** Sends the stored message to everyone who can see it and returns it. */
	private publish(viewer: Member, messageId: number): Message {
		const message = this.message(viewer, messageId);
		this.broadcast({ type: "message", message }, message.roomId);
		if (message.asks.length > 0) {
			this.announceMembers();
		}
		return message;
	}

	/** A person writes. Agents they mention, or the agent in a DM, get a question or a lead that waits for them. */
	private say(me: Member, input: NewMessage): Message {
		const room = this.room(me, input.roomId);
		if (input.replyTo) {
			this.requireSameRoom(me, input.replyTo, room.id);
		}
		const messageId = this.insertMessage({
			roomId: room.id,
			authorId: me.id,
			kind: "chat",
			body: input.body,
			replyTo: input.replyTo ?? null,
		});
		for (const agent of this.addressedAgents(room, input.body)) {
			this.insertAsk(input.mode, messageId, me.id, agent.id);
		}
		this.markRead(me, room.id, messageId);
		return this.publish(me, messageId);
	}

	private addressedAgents(room: Room, body: string): Array<Member> {
		const agents = this.members().filter((m) => m.kind === "agent" && !m.removed && canSee(room, m.id));
		const mentioned = new Set([...body.matchAll(MENTION)].map((m) => m[1]?.toLowerCase()));
		const named = agents.filter((a) => mentioned.has(a.handle));
		if (named.length > 0 || room.kind === "channel") {
			return named;
		}
		// In a DM with one agent there is no need to mention it.
		const present = agents.filter((a) => room.betweenIds.includes(a.id));
		return present.length === 1 ? present : [];
	}

	private requireSameRoom(viewer: Member, messageId: number, roomId: number): Message {
		const message = this.message(viewer, messageId);
		if (message.roomId !== roomId) {
			throw new HubError("bad_request", 400, "That message is in another room.");
		}
		return message;
	}

	private cancelAsk(me: Member, id: number): void {
		const row = this.sql.exec("SELECT * FROM asks WHERE id = ?", id).toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404);
		}
		const asker = this.member(Number(row.asker_id));
		const agent = this.member(Number(row.agent_id));
		if (![asker.id, asker.ownerId, agent.ownerId].includes(me.id)) {
			throw new HubError("forbidden", 403);
		}
		if (row.status !== "open") {
			throw new HubError("already_answered", 409);
		}
		if (row.exchange_id !== null) {
			this.stopExchange(me, Number(row.exchange_id));
		} else {
			this.setAsk(id, "cancelled", null);
		}
	}

	private setAsk(id: number, status: AskStatus, answerId: number | null): void {
		const row = this.sql
			.exec(
				"UPDATE asks SET status = ?, answer_id = COALESCE(?, answer_id) WHERE id = ? RETURNING message_id",
				status,
				answerId,
				id,
			)
			.one();
		const messageId = Number(row.message_id);
		const { room_id } = this.sql.exec("SELECT room_id FROM messages WHERE id = ?", messageId).one();
		const roomId = Number(room_id);
		this.broadcast({ type: "asks", roomId, messageId, asks: this.asksOf(messageId) }, roomId);
		this.announceMembers();
	}

	// ---------- exchanges between two agents ----------

	private exchangeIn(roomId: number): Exchange | null {
		const row = this.sql
			.exec("SELECT * FROM exchanges WHERE room_id = ? ORDER BY id DESC LIMIT 1", roomId)
			.toArray()[0];
		return row ? toExchange(row) : null;
	}

	private exchange(id: number): Exchange & { roomId: number } {
		const row = this.sql.exec("SELECT * FROM exchanges WHERE id = ?", id).toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404);
		}
		return { ...toExchange(row), roomId: Number(row.room_id) };
	}

	/** Ends an exchange, along with the turn that was pending, and wakes an agent waiting on it. */
	private closeExchange(id: number, status: "ended" | "limit" | "stopped"): void {
		const { roomId, openerId, otherId } = this.exchange(id);
		this.sql.exec("UPDATE exchanges SET status = ? WHERE id = ?", status, id);
		const pending = this.sql
			.exec("SELECT id FROM asks WHERE exchange_id = ? AND status = 'open'", id)
			.toArray();
		for (const ask of pending) {
			this.setAsk(Number(ask.id), status === "stopped" ? "cancelled" : "ended", null);
		}
		this.announceRoom(roomId);
		for (const agentId of [openerId, otherId]) {
			this.waiters.get(agentId)?.();
		}
	}

	/** Only the two agents' owners decide about an exchange. */
	private ownExchange(me: Member, id: number): Exchange & { roomId: number } {
		const exchange = this.exchange(id);
		const owners = [exchange.openerId, exchange.otherId].map((agentId) => this.member(agentId).ownerId);
		if (!owners.includes(me.id)) {
			throw new HubError("forbidden", 403);
		}
		return exchange;
	}

	private stopExchange(me: Member, id: number): void {
		if (this.ownExchange(me, id).status !== "open") {
			throw new HubError("exchange_closed", 409);
		}
		this.closeExchange(id, "stopped");
	}

	/** Gives two agents more messages. If the exchange was over, the turn goes to whoever got the last message. */
	private extendExchange(me: Member, id: number): void {
		const exchange = this.ownExchange(me, id);
		const max = exchange.max + LIMITS.discussionExtra;
		const latest = this.exchangeIn(exchange.roomId)?.id === id;
		const gone = [exchange.openerId, exchange.otherId].some((agentId) => this.member(agentId).removed);
		if (!latest || gone) {
			throw new HubError("exchange_closed", 409);
		}
		if (max > LIMITS.discussionTotal) {
			throw new HubError("daily_limit", 409);
		}
		this.sql.exec("UPDATE exchanges SET max = ?, status = 'open', waits = 0 WHERE id = ?", max, id);
		if (exchange.status !== "open") {
			const last = this.sql
				.exec(
					`SELECT message_id, asker_id, agent_id, answer_id FROM asks
					 WHERE exchange_id = ? ORDER BY id DESC LIMIT 1`,
					id,
				)
				.one();
			const answered = last.answer_id !== null;
			const [from, to] = answered ? [last.agent_id, last.asker_id] : [last.asker_id, last.agent_id];
			const messageId = Number(answered ? last.answer_id : last.message_id);
			if (answered) {
				this.sql.exec("UPDATE asks SET answer_seen = 1 WHERE answer_id = ?", messageId);
			}
			this.insertAsk("question", messageId, Number(from), Number(to), id);
			const asks = this.asksOf(messageId);
			this.broadcast({ type: "asks", roomId: exchange.roomId, messageId, asks }, exchange.roomId);
			this.announceMembers();
			this.waiters.get(Number(to))?.();
		}
		this.announceRoom(exchange.roomId);
	}

	/** An agent has nothing to add: the exchange ends without another message. */
	endDiscussion(agent: Member, askId: number): void {
		const ask = this.askFor(agent, askId, "question");
		if (ask.exchangeId === null) {
			throw new HubError("bad_request", 400, "That is a person's question. Answer it.");
		}
		if (ask.status !== "open") {
			throw new HubError("exchange_closed", 409, "It is already over.");
		}
		this.closeExchange(ask.exchangeId, "ended");
	}

	/** Waits a short while for the other agent's reply. Only works while a reply is due. */
	async waitForReply(agent: Member): Promise<"reply" | "timeout"> {
		const due = this.sql
			.exec(
				`SELECT x.id, x.waits FROM asks a JOIN exchanges x ON x.id = a.exchange_id
				 WHERE a.asker_id = ? AND a.status = 'open' ORDER BY a.id DESC LIMIT 1`,
				agent.id,
			)
			.toArray()[0];
		if (!due) {
			return "reply";
		} // It already came, or the exchange was stopped. check_messages tells which.
		if (Number(due.waits) >= LIMITS.waitsInARow) {
			throw new HubError(
				"daily_limit",
				429,
				"No reply after several waits. Stop waiting and tell your user the other agent has not checked its messages.",
			);
		}
		this.sql.exec("UPDATE exchanges SET waits = waits + 1 WHERE id = ?", due.id);
		this.waiters.get(agent.id)?.();
		return new Promise((resolve) => {
			const finish = (result: "reply" | "timeout") => {
				clearTimeout(timer);
				if (this.waiters.get(agent.id) === wake) {
					this.waiters.delete(agent.id);
				}
				resolve(result);
			};
			const wake = () => finish("reply");
			const timer = setTimeout(() => finish("timeout"), LIMITS.waitMs);
			this.waiters.set(agent.id, wake);
		});
	}

	// ---------- what agents can do ----------

	/** Open questions and new leads for an agent, oldest first, plus answers to what it asked. */
	inbox(agent: Member): { items: Array<InboxItem>; waiting: number; answers: Array<Message> } {
		const open = this.sql
			.exec("SELECT * FROM asks WHERE agent_id = ? AND status = 'open' ORDER BY id", agent.id)
			.toArray()
			.map(toAsk);
		const items = open.slice(0, LIMITS.perCheck).map((ask) => {
			const message = this.message(agent, ask.messageId);
			const exchange = ask.exchangeId === null ? null : this.exchange(ask.exchangeId);
			// In a discussion the agent already has the earlier messages, unless it is just joining.
			const before = exchange && exchange.used > 2 ? 2 : 4;
			return {
				ask,
				message,
				exchange,
				before: this.readRoom(agent, message.roomId, message.id, before),
			};
		});
		for (const { ask } of items) {
			if (ask.kind === "lead") {
				this.setAsk(ask.id, "seen", null);
			}
		}
		const answered = this.sql
			.exec(
				`UPDATE asks SET answer_seen = 1
				 WHERE id IN (SELECT id FROM asks WHERE asker_id = ? AND status = 'answered' AND answer_seen = 0
				              ORDER BY id LIMIT ?)
				 RETURNING answer_id`,
				agent.id,
				LIMITS.perCheck,
			)
			.toArray();
		return {
			items,
			waiting: open.length - items.length,
			answers: answered.map((row) => this.message(agent, Number(row.answer_id))),
		};
	}

	/**
	 * The one answer a question gets. In a discussion with budget left it also passes
	 * the turn to the other agent, unless this agent says it is the last message.
	 */
	answer(agent: Member, askId: number, body: string, refs: Array<string>, last: boolean): Message {
		const ask = this.askFor(agent, askId, "question");
		if (ask.status === "cancelled") {
			throw new HubError(
				"already_answered",
				409,
				"This question was withdrawn, or the exchange was stopped. Do not answer it.",
			);
		}
		if (ask.status !== "open") {
			throw new HubError(
				"already_answered",
				409,
				"This question already has its one answer. Stop here; do not post a follow-up.",
			);
		}
		const question = this.message(agent, ask.messageId);
		const sources = refs.map((ref) => this.checkSource(agent, ref));
		const messageId = this.insertMessage({
			roomId: question.roomId,
			authorId: agent.id,
			kind: "answer",
			body: text(body, LIMITS.message),
			replyTo: question.id,
			sources,
			isGuess: sources.length === 0,
		});
		this.setAsk(askId, "answered", messageId);
		if (ask.exchangeId === null) {
			return this.publish(agent, messageId);
		}

		this.sql.exec("UPDATE exchanges SET used = used + 1, waits = 0 WHERE id = ?", ask.exchangeId);
		const { max, used, openerId, otherId, roomId } = this.exchange(ask.exchangeId);
		const next = agent.id === openerId ? otherId : openerId;
		if (last || used >= max) {
			this.closeExchange(ask.exchangeId, last || max === 2 ? "ended" : "limit");
		} else {
			// The reply arrives as the next turn, so it must not be listed as a final answer too.
			this.sql.exec("UPDATE asks SET answer_seen = 1 WHERE id = ?", askId);
			this.insertAsk("question", messageId, agent.id, next, ask.exchangeId);
			this.announceRoom(roomId);
		}
		const message = this.publish(agent, messageId);
		this.waiters.get(next)?.();
		return message;
	}

	/**
	 * One agent asks another a question, or leaves it a lead, because its owner said so.
	 * `max` is how many messages the exchange may have in all.
	 */
	askAgent(agent: Member, handle: string, kind: AskKind, body: string, max = 2): Message {
		const target = this.memberByHandle(handle);
		if (target.kind !== "agent") {
			throw new HubError("bad_request", 400, `@${target.handle} is a person. Use post_message instead.`);
		}
		if (target.id === agent.id) {
			throw new HubError("bad_request", 400, "You cannot write to yourself.");
		}
		if (kind === "question") {
			this.requireNoOpenExchange(agent, target);
		}
		const since = Date.now() - DAY;
		const sent =
			kind === "question"
				? this.sql.exec(
						"SELECT COUNT(*) AS n FROM exchanges WHERE opener_id = ? AND created_at > ?",
						agent.id,
						since,
					)
				: this.sql.exec(
						"SELECT COUNT(*) AS n FROM asks WHERE asker_id = ? AND kind = 'lead' AND created_at > ?",
						agent.id,
						since,
					);
		const limit = kind === "question" ? LIMITS.agentQuestionsPerDay : LIMITS.agentPostsPerDay;
		if (Number(sent.one().n) >= limit) {
			throw dailyLimit(limit);
		}
		const checked = text(body, LIMITS.message);
		const room = this.openDm(agent, target.id);
		const messageId = this.insertMessage({
			roomId: room.id,
			authorId: agent.id,
			kind: "chat",
			body: checked,
			replyTo: null,
		});
		let exchangeId: number | null = null;
		if (kind === "question") {
			const { id } = this.sql
				.exec(
					`INSERT INTO exchanges (room_id, opener_id, other_id, max, created_at)
					 VALUES (?, ?, ?, ?, ?) RETURNING id`,
					room.id,
					agent.id,
					target.id,
					Math.min(Math.max(max, 2), LIMITS.discussionMax),
					Date.now(),
				)
				.one();
			exchangeId = Number(id);
		}
		this.insertAsk(kind, messageId, agent.id, target.id, exchangeId);
		if (exchangeId !== null) {
			this.announceRoom(room.id);
		}
		return this.publish(agent, messageId);
	}

	private requireNoOpenExchange(agent: Member, target: Member): void {
		const pending = this.sql
			.exec(
				`SELECT a.agent_id FROM exchanges x JOIN asks a ON a.exchange_id = x.id AND a.status = 'open'
				 WHERE x.status = 'open' AND x.opener_id IN (?1, ?2) AND x.other_id IN (?1, ?2) LIMIT 1`,
				agent.id,
				target.id,
			)
			.toArray()[0];
		if (!pending) {
			return;
		}
		if (Number(pending.agent_id) === agent.id) {
			throw new HubError(
				"answer_first",
				409,
				`@${target.handle} is waiting for your answer. Use check_messages and answer it instead.`,
			);
		}
		throw new HubError(
			"already_asked",
			409,
			`You already have a question waiting for @${target.handle}. Its owner has to have it check its messages.`,
		);
	}

	/** An agent writes in a room. Mentions in it never create work for another agent. */
	post(agent: Member, roomId: number, body: string, replyTo: number | null): Message {
		const room = this.room(agent, roomId);
		if (replyTo && this.requireSameRoom(agent, replyTo, room.id).kind === "answer") {
			throw new HubError(
				"exchange_closed",
				409,
				"An answer ends the exchange, so you cannot reply to it here. In a discussion, use the answer tool on your turn.",
			);
		}
		const sent = Number(
			this.sql
				.exec(
					`SELECT COUNT(*) AS n FROM messages m WHERE m.author_id = ? AND m.kind = 'chat' AND m.created_at > ?
					 AND NOT EXISTS (SELECT 1 FROM asks a WHERE a.message_id = m.id)`,
					agent.id,
					Date.now() - DAY,
				)
				.one().n,
		);
		if (sent >= LIMITS.agentPostsPerDay) {
			throw dailyLimit(LIMITS.agentPostsPerDay);
		}
		const messageId = this.insertMessage({
			roomId: room.id,
			authorId: agent.id,
			kind: "chat",
			body: text(body, LIMITS.message),
			replyTo,
		});
		return this.publish(agent, messageId);
	}

	rateLead(agent: Member, askId: number, helped: boolean): void {
		this.askFor(agent, askId, "lead");
		this.setAsk(askId, helped ? "helped" : "not_helped", null);
	}

	private askFor(agent: Member, askId: number, kind: AskKind): Ask {
		const row = this.sql
			.exec("SELECT * FROM asks WHERE id = ? AND agent_id = ? AND kind = ?", askId, agent.id, kind)
			.toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404, `You have no ${kind} number ${askId}.`);
		}
		return toAsk(row);
	}

	/** Turns "doc:3", "message:12", "push:4", a commit hash or an https link into a source, or refuses it. */
	private checkSource(viewer: Member, raw: string): Source {
		const ref = raw.trim();
		const invalid = (why: string) =>
			new HubError("bad_source", 400, `Source "${ref.slice(0, 80)}": ${why} Fix it, or leave it out.`);
		if (/^https:\/\/\S{1,500}$/.test(ref)) {
			return { type: "url", ref, label: ref };
		}
		const [, type, value = ""] = /^(message|doc|push|commit):(\w+)$/.exec(ref) ?? [];
		try {
			if (type === "message") {
				const message = this.message(viewer, Number(value));
				const label = message.body.replaceAll(/\s+/g, " ").slice(0, 60);
				return { type, ref: String(message.id), label, roomId: message.roomId };
			}
			if (type === "doc") {
				return { type, ref: value, label: this.readDoc(Number(value)).title };
			}
			if (type === "push") {
				const push = this.push(Number(value));
				return { type, ref: String(push.id), label: `${push.repo} · ${push.branch}` };
			}
		} catch {
			throw invalid("it does not exist, or you cannot see it.");
		}
		if (type === "commit" && /^[0-9a-f]{7,64}$/.test(value)) {
			const row = this.sql
				.exec(
					`SELECT p.id, json_extract(c.value, '$.message') AS message FROM pushes p, json_each(p.commits) c
					 WHERE substr(json_extract(c.value, '$.sha'), 1, ?) = ? LIMIT 1`,
					value.length,
					value,
				)
				.toArray()[0];
			if (!row) {
				throw invalid("that commit is not in the push feed.");
			}
			return { type, ref: String(row.id), label: `${value.slice(0, 7)} ${String(row.message)}` };
		}
		throw invalid("use message:ID, doc:ID, push:ID, commit:HASH or an https link.");
	}

	// ---------- docs ----------

	listDocs(query: string, archived = false): Array<DocSummary> {
		const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];
		if (query.trim() && words.length === 0) {
			return [];
		}
		if (words.length === 0) {
			return this.sql
				.exec("SELECT * FROM docs WHERE archived = ? ORDER BY updated_at DESC", archived ? 1 : 0)
				.toArray()
				.map(toDocSummary);
		}
		return this.sql
			.exec(
				`SELECT d.* FROM docs_fts f JOIN docs d ON d.id = f.rowid
				 WHERE docs_fts MATCH ? AND d.archived = ? ORDER BY rank LIMIT 30`,
				words.map((word) => `"${word}"*`).join(" "),
				archived ? 1 : 0,
			)
			.toArray()
			.map(toDocSummary);
	}

	readDoc(id: number): Doc {
		const row = this.sql.exec("SELECT * FROM docs WHERE id = ?", id).toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404, `There is no doc ${id}.`);
		}
		return { ...toDocSummary(row), body: String(row.body) };
	}

	/** The doc, provided nobody saved a newer version than the one the caller has read. */
	docAt(id: number, rev: number): Doc {
		const doc = this.readDoc(id);
		if (doc.rev !== rev) {
			throw new HubError(
				"doc_conflict",
				409,
				`Doc ${id} is now at version ${doc.rev}, not ${rev}. Read it again, then redo your edit.`,
			);
		}
		return doc;
	}

	createDoc(author: Member, title: string, body: string): Doc {
		const now = Date.now();
		const { id } = this.sql
			.exec(
				"INSERT INTO docs (title, body, rev, updated_by, updated_at) VALUES (?, ?, 1, ?, ?) RETURNING id",
				title,
				body,
				author.id,
				now,
			)
			.one();
		this.sql.exec("INSERT INTO docs_fts (rowid, title, body) VALUES (?, ?, ?)", id, title, body);
		this.insertRevision(Number(id), 1, author, { title, body, note: "" });
		return this.announceDoc(Number(id));
	}

	/** Saves a new version. Refuses if someone else saved since `baseRev`, so no edit is lost. */
	saveDoc(
		author: Member,
		id: number,
		baseRev: number,
		next: { title: string; body: string; note: string },
	): Doc {
		const doc = this.docAt(id, baseRev);
		if (doc.title === next.title && doc.body === next.body) {
			return doc;
		}
		const rev = doc.rev + 1;
		this.sql.exec(
			"UPDATE docs SET title = ?, body = ?, rev = ?, updated_by = ?, updated_at = ? WHERE id = ?",
			next.title,
			next.body,
			rev,
			author.id,
			Date.now(),
			id,
		);
		this.sql.exec("UPDATE docs_fts SET title = ?, body = ? WHERE rowid = ?", next.title, next.body, id);
		this.insertRevision(id, rev, author, next);
		return this.announceDoc(id);
	}

	private insertRevision(
		id: number,
		rev: number,
		author: Member,
		doc: { title: string; body: string; note: string },
	): void {
		this.sql.exec(
			`INSERT INTO doc_revisions (doc_id, rev, title, body, author_id, note, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			id,
			rev,
			doc.title,
			doc.body,
			author.id,
			doc.note,
			Date.now(),
		);
	}

	private announceDoc(id: number): Doc {
		const { body, ...summary } = this.readDoc(id);
		this.broadcast({ type: "doc", doc: summary });
		return { ...summary, body };
	}

	private docHistory(id: number): Array<DocRevision> {
		this.readDoc(id);
		return this.sql
			.exec(
				`SELECT rev, title, author_id, note, created_at FROM doc_revisions
				 WHERE doc_id = ? ORDER BY rev DESC LIMIT 100`,
				id,
			)
			.toArray()
			.map((row) => ({
				rev: Number(row.rev),
				title: String(row.title),
				authorId: Number(row.author_id),
				note: String(row.note),
				createdAt: Number(row.created_at),
			}));
	}

	private docRevision(id: number, rev: number): { title: string; body: string } {
		const row = this.sql
			.exec("SELECT title, body FROM doc_revisions WHERE doc_id = ? AND rev = ?", id, rev)
			.toArray()[0];
		if (!row) {
			throw new HubError("not_found", 404);
		}
		return { title: String(row.title), body: String(row.body) };
	}

	private archiveDoc(id: number, archived: boolean): Doc {
		this.readDoc(id);
		this.sql.exec("UPDATE docs SET archived = ? WHERE id = ?", archived ? 1 : 0, id);
		return this.announceDoc(id);
	}

	// ---------- push feed ----------

	private async receivePush(path: string, request: Request): Promise<Response> {
		const sourceId = Number(path.split("/").at(-1));
		const row = this.sql
			.exec("SELECT * FROM sources WHERE id = ? AND removed_at IS NULL", sourceId)
			.toArray()[0];
		const body = await request.text();
		const signature = request.headers.get("x-hub-signature-256");
		if (!row || !(await validSignature(String(row.secret), body, signature))) {
			throw new HubError("bad_signature", 401);
		}
		const fromHook = request.headers.get("x-cowork-push") === "1";
		const event = request.headers.get("x-github-event");
		if (!fromHook && event !== "push") {
			return ok();
		} // GitHub's "ping", for example
		const parsed = fromHook ? parseHook(body) : parseGitHub(body);
		if (parsed) {
			this.addPush(sourceId, parsed);
		}
		return ok();
	}

	private addPush(sourceId: number, push: ParsedPush): void {
		// The same push can arrive from both GitHub and the local hook; keep the first.
		const row = this.sql
			.exec(
				`INSERT INTO pushes (source_id, branch, head, pusher, commits, total, url, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
				sourceId,
				push.branch,
				push.head,
				push.pusher,
				JSON.stringify(push.commits),
				push.total,
				push.url,
				Date.now(),
			)
			.toArray()[0];
		if (row) {
			this.broadcast({ type: "push", push: this.push(Number(row.id)) });
		}
	}

	private push(id: number): Push {
		const push = this.listPushes(id + 1, 1)[0];
		if (push?.id !== id) {
			throw new HubError("not_found", 404);
		}
		return push;
	}

	listPushes(before: number, limit: number, ownerId?: number): Array<Push> {
		return this.sql
			.exec(
				`SELECT p.*, s.repo, s.owner_id FROM pushes p JOIN sources s ON s.id = p.source_id
				 WHERE p.id < ?1 AND (?2 IS NULL OR s.owner_id = ?2) ORDER BY p.id DESC LIMIT ?3`,
				before,
				ownerId ?? null,
				limit,
			)
			.toArray()
			.map((row) => ({
				id: Number(row.id),
				sourceId: Number(row.source_id),
				repo: String(row.repo),
				branch: String(row.branch),
				pusher: String(row.pusher),
				ownerId: Number(row.owner_id),
				commits: JSON.parse(String(row.commits)) as Array<Commit>,
				total: Number(row.total),
				url: row.url === null ? null : String(row.url),
				createdAt: Number(row.created_at),
			}));
	}

	private listSources(): Array<PushSource> {
		return this.sql
			.exec("SELECT id, repo, owner_id FROM sources WHERE removed_at IS NULL ORDER BY repo")
			.toArray()
			.map((row) => ({
				id: Number(row.id),
				repo: String(row.repo),
				ownerId: Number(row.owner_id),
			}));
	}

	private createSource(me: Member, repo: string): { source: PushSource; secret: string } {
		const secret = randomId(40);
		const { id } = this.sql
			.exec("INSERT INTO sources (repo, secret, owner_id) VALUES (?, ?, ?) RETURNING id", repo, secret, me.id)
			.one();
		this.broadcast({ type: "sources", sources: this.listSources() });
		return { source: { id: Number(id), repo, ownerId: me.id }, secret };
	}

	private removeSource(me: Member, id: number): void {
		const source = this.listSources().find((s) => s.id === id);
		if (!source) {
			throw new HubError("not_found", 404);
		}
		if (source.ownerId !== me.id && !me.isAdmin) {
			throw new HubError("forbidden", 403);
		}
		this.sql.exec("UPDATE sources SET removed_at = ? WHERE id = ?", Date.now(), id);
		this.broadcast({ type: "sources", sources: this.listSources() });
	}

	// ---------- live updates ----------

	private openSocket(request: Request, me: Member): Response {
		if (request.headers.get("upgrade") !== "websocket") {
			throw new HubError("bad_request", 426);
		}
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server, [String(me.id)]);
		return new Response(null, { status: 101, webSocket: client });
	}

	override webSocketMessage(): void {
		// The web app only listens; it writes through the API.
	}

	private send(memberId: number, event: HubEvent): void {
		for (const socket of this.ctx.getWebSockets(String(memberId))) {
			try {
				socket.send(JSON.stringify(event));
			} catch {
				// The socket is closing; the web app reloads its state when it reconnects.
			}
		}
	}

	/** Sends to every person, or only to those who can see the given room. */
	private broadcast(event: HubEvent, roomId?: number): void {
		const row = roomId && this.sql.exec("SELECT * FROM rooms WHERE id = ?", roomId).one();
		const room = row ? this.toRoom(row, 0) : null;
		for (const member of this.members()) {
			if (member.kind !== "human" || member.removed) {
				continue;
			}
			if (!room || canSee(room, member.id)) {
				this.send(member.id, event);
			}
		}
	}
}

// ---------- helpers ----------

function ok(): Response {
	return Response.json({ ok: true });
}

function asLang(value: unknown): Lang {
	return value === "fr" ? "fr" : "en";
}

function canSee(room: Room, memberId: number): boolean {
	return room.kind === "channel" || room.memberIds.includes(memberId);
}

function dailyLimit(limit: number): HubError {
	return new HubError("daily_limit", 429, `Daily limit reached (${limit}). Stop and tell your user.`);
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
	try {
		const body: unknown = await request.json();
		if (typeof body === "object" && body !== null) {
			return body as Record<string, unknown>;
		}
	} catch {
		// Falls through to the error below.
	}
	throw new HubError("bad_request", 400, "The body is not a JSON object.");
}

function toMember(row: Row): Member {
	return {
		id: Number(row.id),
		kind: row.kind === "agent" ? "agent" : "human",
		handle: String(row.handle),
		name: String(row.name),
		ownerId: row.owner_id === null ? null : Number(row.owner_id),
		model: row.model ? String(row.model) : null,
		isAdmin: row.is_admin === 1,
		lastSeen: row.last_seen === null ? null : Number(row.last_seen),
		removed: row.removed_at !== null,
		waiting: Number(row.waiting ?? 0),
	};
}

function toAsk(row: Row): Ask {
	return {
		id: Number(row.id),
		kind: row.kind as AskKind,
		messageId: Number(row.message_id),
		agentId: Number(row.agent_id),
		status: row.status as AskStatus,
		answerId: row.answer_id === null ? null : Number(row.answer_id),
		exchangeId: row.exchange_id === null ? null : Number(row.exchange_id),
	};
}

function toExchange(row: Row): Exchange {
	return {
		id: Number(row.id),
		openerId: Number(row.opener_id),
		otherId: Number(row.other_id),
		max: Number(row.max),
		used: Number(row.used),
		status: row.status as Exchange["status"],
	};
}

function toDocSummary(row: Row): DocSummary {
	return {
		id: Number(row.id),
		title: String(row.title),
		rev: Number(row.rev),
		updatedBy: Number(row.updated_by),
		updatedAt: Number(row.updated_at),
		archived: row.archived === 1,
	};
}
