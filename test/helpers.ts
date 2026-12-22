import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Bootstrap, Member, Message, Push, PushSource, Room } from "../web/shared.ts";

/** The hub that scripts/test.mjs started. */
export const ORIGIN = process.env.HUB ?? "";

export function request(path: string, init?: RequestInit): Promise<Response> {
	return fetch(ORIGIN + path, init);
}

/** A signed-in person, using the same API as the web app. */
export class Person {
	readonly cookie: string;
	readonly key: string;
	constructor(cookie: string, key: string) {
		this.cookie = cookie;
		this.key = key;
	}

	raw(method: string, path: string, body?: unknown): Promise<Response> {
		return request(`/api${path}`, {
			method,
			headers: { cookie: this.cookie, "content-type": "application/json" },
			...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
		});
	}

	async call<T>(method: string, path: string, body?: unknown): Promise<T> {
		const response = await this.raw(method, path, body);
		if (!response.ok) {
			throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
		}
		return (await response.json()) as T;
	}

	me(): Promise<Bootstrap> {
		return this.call("GET", "/me");
	}

	async channel(): Promise<Room> {
		const room = (await this.me()).rooms.find((r) => r.kind === "channel");
		if (!room) {
			throw new Error("no channel");
		}
		return room;
	}

	say(roomId: number, body: string, mode = "question"): Promise<Message> {
		return this.call("POST", `/rooms/${roomId}/messages`, { body, mode });
	}

	read(roomId: number): Promise<Array<Message>> {
		return this.call("GET", `/rooms/${roomId}/messages`);
	}

	async agent(name: string): Promise<Agent> {
		const { agent, key } = await this.call<{ agent: Member; key: string }>("POST", "/agents", {
			name,
		});
		return new Agent(agent, key);
	}
}

async function enter(path: string, body: unknown): Promise<Person> {
	const response = await request(path, { method: "POST", body: JSON.stringify(body) });
	if (!response.ok) {
		throw new Error(`${path}: ${response.status} ${await response.text()}`);
	}
	const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
	const { key } = (await response.json()) as { key: string };
	return new Person(cookie, key);
}

export function newSpace(name = "Greg"): Promise<Person> {
	return enter("/api/spaces", { spaceName: "Test", name, lang: "en" });
}

export async function invite(host: Person, name: string): Promise<Person> {
	const { space } = await host.me();
	const { code } = await host.call<{ code: string }>("POST", "/invites");
	return enter("/api/join", { space: space.id, code, name, lang: "fr" });
}

/** An AI agent, speaking MCP over HTTP as Claude Code would. */
export class Agent {
	readonly member: Member;
	readonly key: string;
	constructor(member: Member, key: string) {
		this.member = member;
		this.key = key;
	}

	rpc(method: string, params: unknown): Promise<Response> {
		return request("/mcp", {
			method: "POST",
			headers: {
				authorization: `Bearer ${this.key}`,
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				"mcp-protocol-version": "2025-06-18",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		});
	}

	async result<T>(method: string, params: unknown): Promise<T> {
		const response = await this.rpc(method, params);
		const raw = await response.text();
		const json = raw.startsWith("{") ? raw : (/^data: (\{.*)$/m.exec(raw)?.[1] ?? "");
		if (!json) {
			throw new Error(`${method}: ${response.status} ${raw}`);
		}
		const { result, error } = JSON.parse(json) as { result: T; error?: { message: string } };
		if (error) {
			throw new Error(error.message);
		}
		return result;
	}

	async tool(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; failed: boolean }> {
		const result = await this.result<{ content: Array<{ text: string }>; isError?: boolean }>("tools/call", {
			name,
			arguments: args,
		});
		return { text: result.content[0]?.text ?? "", failed: result.isError === true };
	}
}

export function numberAfter(label: string, output: string): number {
	return Number(new RegExp(`${label} (\\d+)`).exec(output)?.[1]);
}

/** A push from the local hook, touching these files. */
export async function pusher(owner: Person) {
	const { space } = await owner.me();
	const repo = "org/demo";
	const { source, secret } = await owner.call<{ source: PushSource; secret: string }>("POST", "/sources", {
		repo,
	});
	let n = 0;
	return async (...files: string[]) => {
		// A push only counts if it is later than what it changes, and times are in milliseconds.
		await new Promise((resolve) => setTimeout(resolve, 5));
		const sha = String(++n).repeat(40);
		const body = [`main\n${sha}\nGreg\n1\n${sha}\x1fGreg\x1fChange`, ...files.map((f) => `\x1f${f}`)].join(
			"\n",
		);
		const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
		const headers = { "x-cowork-push": "1", "x-hub-signature-256": signature };
		const path = `/hooks/${space.id}/${source.id}`;
		assert.equal((await request(path, { method: "POST", body, headers })).status, 200);
		return (await owner.call<Push[]>("GET", "/pushes"))[0].id;
	};
}
