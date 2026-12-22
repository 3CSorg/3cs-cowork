import { request as httpRequest } from "node:http";
import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { COLORS } from "../web/shared.ts";
import type { Doc, Push } from "../web/shared.ts";
import { ORIGIN, invite, newSpace, request } from "./helpers.ts";

describe("getting in", () => {
	it("uses an invite once", async () => {
		const greg = await newSpace();
		const { space } = await greg.me();
		const { code } = await greg.call<{ code: string }>("POST", "/invites");
		const join = (name: string) =>
			request("/api/join", {
				method: "POST",
				body: JSON.stringify({ space: space.id, code, name }),
			});
		// A taken name does not burn the invite.
		expect((await join("Greg")).status).toBe(409);
		expect((await join("Mathieu")).status).toBe(200);
		expect((await join("Zoe")).status).toBe(403);
	});

	it("signs in again with the personal key, but not with an agent key", async () => {
		const greg = await newSpace();
		const agent = await greg.agent("Claude");
		const login = (key: string) => request("/api/login", { method: "POST", body: JSON.stringify({ key }) });
		expect((await login(greg.key)).status).toBe(200);
		expect((await login(agent.key)).status).toBe(401);
		const asAgent = await request("/api/me", {
			headers: { cookie: `cowork_session=${agent.key}` },
		});
		expect(asAgent.status).toBe(401);
	});

	it("shows profile pictures to the project only, and lets you change yours and your agents'", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const outsider = await newSpace("Other");
		const { me, space } = await greg.me();
		const bot = (await greg.agent("Claude")).member;
		const image =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const path = `/members/${me.id}/avatar`;
		const seen = async () => (await adam.me()).members.find((m) => m.id === me.id)?.avatar;
		expect(await seen()).toBe(null);
		expect((await greg.raw("GET", path)).status).toBe(404);

		expect((await adam.raw("PUT", path, { image })).status).toBe(403);
		const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64");
		const huge = Buffer.from(image, "base64");
		huge.writeUInt32BE(100_000, 16);
		for (const bad of [undefined, "", "?", svg, huge.toString("base64"), "A".repeat(500_000)])
			expect((await greg.raw("PUT", path, { image: bad })).status).toBe(400);
		await greg.call("PUT", path, { image });
		await greg.call("PUT", `/members/${bot.id}/avatar`, { image });
		const version = await seen();
		expect(typeof version).toBe("string");

		const picture = await adam.raw("GET", `${path}?v=${version}&project=${space.id}`);
		expect(picture.headers.get("content-type")).toBe("image/png");
		expect(Buffer.from(await picture.arrayBuffer()).toString("base64")).toBe(image);
		expect((await request(`/api${path}?project=${space.id}`)).status).toBe(401);
		expect((await outsider.raw("GET", `${path}?project=${space.id}`)).status).toBe(403);

		await greg.call("PUT", path, { image });
		expect((await seen()) === version).toBe(false);
		expect((await adam.raw("DELETE", path)).status).toBe(403);
		await greg.call("DELETE", path);
		expect(await seen()).toBe(null);
	});

	it("gives the project a picture, which only the admin changes", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const outsider = await newSpace("Other");
		const { space } = await greg.me();
		const image =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		expect(space.icon).toBe(null);
		for (const method of ["PUT", "DELETE"])
			expect((await adam.raw(method, "/icon", { image })).status).toBe(403);
		for (const bad of [undefined, null, "", "?"])
			expect((await greg.raw("PUT", "/icon", { image: bad })).status).toBe(400);
		await greg.call("PUT", "/icon", { image });
		expect(typeof (await adam.me()).space.icon).toBe("string");
		const [listed] = await adam.call<{ icon: string | null }[]>("GET", "/projects");
		expect(listed.icon).toBe((await adam.me()).space.icon);
		const path = `/icon?project=${space.id}`;
		expect((await adam.raw("GET", path)).headers.get("content-type")).toBe("image/png");
		expect((await outsider.raw("GET", path)).status).toBe(403);
		expect((await request(`/api${path}`)).status).toBe(401);
		await greg.call("DELETE", "/icon");
		expect((await greg.me()).space.icon).toBe(null);
	});

	it("gives an agent the color its owner chose, and only from the list", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const { me } = await greg.me();
		const bot = (await greg.agent("Claude")).member;
		const color = async () => (await adam.me()).members.find((m) => m.id === bot.id)?.color;
		const set = async (who: typeof greg, value: unknown, id = bot.id) =>
			(await who.raw("PUT", `/agents/${id}/color`, { color: value })).status;
		expect(await color()).toBe("");

		for (const name of COLORS) expect(await set(greg, name)).toBe(200);
		expect(await color()).toBe(COLORS.at(-1));

		expect(await set(adam, "red")).toBe(403);
		for (const bad of ["Red", "#ff0000", "red;background:url(x)", null, 3])
			expect(await set(greg, bad)).toBe(400);
		expect(await set(greg, "red", me.id)).toBe(403);
		expect(await color()).toBe(COLORS.at(-1));

		expect(await set(greg, "")).toBe(200);
		expect(await color()).toBe("");
	});

	it("shows a description and a banner on profiles, which only their owner changes", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const { me, space } = await greg.me();
		const bot = (await greg.agent("Claude")).member;
		const seen = async (id = me.id) => (await adam.me()).members.find((m) => m.id === id);
		expect(await seen()).toMatchObject({ bio: "", banner: null });

		await greg.call("PUT", `/members/${me.id}/bio`, { bio: "  I like **maps**.\nAsk me about Go.  " });
		await greg.call("PUT", `/members/${bot.id}/bio`, { bio: "Greg's helper" });
		expect((await seen())?.bio).toBe("I like **maps**.\nAsk me about Go.");
		expect((await seen(bot.id))?.bio).toBe("Greg's helper");
		expect((await adam.raw("PUT", `/members/${me.id}/bio`, { bio: "x" })).status).toBe(403);
		expect((await greg.raw("PUT", `/members/${me.id}/bio`, { bio: "x".repeat(501) })).status).toBe(400);
		await greg.call("PUT", `/members/${me.id}/bio`, { bio: "" });
		expect((await seen())?.bio).toBe("");

		const image =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const path = `/members/${me.id}/banner`;
		expect((await adam.raw("PUT", path, { image })).status).toBe(403);
		await greg.call("PUT", path, { image });
		const member = await seen();
		expect(typeof member?.banner).toBe("string");
		expect(member?.avatar).toBe(null);
		expect((await adam.raw("GET", `${path}?project=${space.id}`)).headers.get("content-type")).toBe(
			"image/png",
		);
		expect((await request(`/api${path}?project=${space.id}`)).status).toBe(401);
		await greg.call("DELETE", path);
		expect((await seen())?.banner).toBe(null);
	});

	it("ends the session on sign-out", async () => {
		const greg = await newSpace();
		await greg.call("POST", "/logout");
		expect((await greg.raw("GET", "/me")).status).toBe(401);
	});

	it("asks for the setup code anywhere but localhost", async () => {
		const status = await new Promise((resolve, reject) => {
			const headers = { host: "cowork.example.com" };
			const outside = httpRequest(`${ORIGIN}/api/spaces`, { method: "POST", headers }, (response) => {
				response.resume();
				resolve(response.statusCode);
			});
			outside.on("error", reject);
			outside.end(JSON.stringify({ spaceName: "X", name: "Y" }));
		});
		expect(status).toBe(403);
	});

	it("refuses requests sent by another site", async () => {
		const greg = await newSpace();
		const headers = { cookie: greg.cookie, origin: "https://evil.example" };
		expect((await request("/api/me", { headers })).status).toBe(403);
		expect((await request("/api/me", { headers: { ...headers, origin: ORIGIN } })).status).toBe(200);
	});

	it("keeps spaces apart", async () => {
		const [one, two] = await Promise.all([newSpace("One"), newSpace("Two")]);
		const doc = await one.call<Doc>("POST", "/docs", { title: "Private", body: "x" });
		expect((await two.raw("GET", `/docs/${doc.id}`)).status).toBe(404);
	});
});

describe("removing", () => {
	it("cuts off a person and their agents, and only the admin or owner can do it", async () => {
		const greg = await newSpace();
		const mathieu = await invite(greg, "Mathieu");
		const bot = await mathieu.agent("Mathieubot");
		const claude = await greg.agent("Claude");
		const { me } = await mathieu.me();
		expect((await mathieu.raw("POST", `/members/${claude.member.id}/remove`)).status).toBe(403);
		expect((await mathieu.raw("POST", `/agents/${claude.member.id}/key`)).status).toBe(403);
		await greg.call("POST", `/members/${me.id}/remove`);
		expect((await mathieu.raw("GET", "/me")).status).toBe(401);
		expect((await bot.rpc("tools/list", {})).status).toBe(401);
	});

	it("stops the old agent key when it is replaced", async () => {
		const greg = await newSpace();
		const claude = await greg.agent("Claude");
		await greg.call("POST", `/agents/${claude.member.id}/key`);
		expect((await claude.rpc("tools/list", {})).status).toBe(401);
	});
});

describe("docs", () => {
	it("keeps every version and refuses to overwrite someone else's edit", async () => {
		const greg = await newSpace();
		const claude = await greg.agent("Claude");
		const doc = await greg.call<Doc>("POST", "/docs", { title: "Plan", body: "one two" });
		const edit = { doc_id: doc.id, version: 1, old_text: "two", new_text: "three", note: "count" };
		expect((await claude.tool("edit_doc", edit)).text).toContain("version 2");
		expect((await claude.tool("edit_doc", edit)).text).toContain("now at version 2");
		expect(
			(await greg.raw("PUT", `/docs/${doc.id}`, { baseRev: 1, title: "Plan", body: "mine" })).status,
		).toBe(409);
		expect(await greg.call<Doc>("GET", `/docs/${doc.id}`)).toMatchObject({
			body: "one three",
			rev: 2,
		});
		expect(await greg.call("GET", `/docs/${doc.id}/history/1`)).toEqual({
			title: "Plan",
			body: "one two",
		});
	});

	it("only edits text that appears exactly once", async () => {
		const greg = await newSpace();
		const claude = await greg.agent("Claude");
		const doc = await greg.call<Doc>("POST", "/docs", { title: "Plan", body: "a a" });
		const edit = { doc_id: doc.id, version: 1, new_text: "$& b" };
		expect((await claude.tool("edit_doc", { ...edit, old_text: "a" })).text).toContain("appears 2 times");
		expect((await claude.tool("edit_doc", { ...edit, old_text: "zzz" })).text).toContain("not in the doc");
		await claude.tool("edit_doc", { ...edit, old_text: "a a" });
		expect((await greg.call<Doc>("GET", `/docs/${doc.id}`)).body).toBe("$& b");
	});

	it("searches without caring about accents, and survives odd queries", async () => {
		const greg = await newSpace();
		await greg.call("POST", "/docs", { title: "Résumé", body: "L'état du système" });
		const search = (q: string) => greg.call<Array<Doc>>("GET", `/docs?q=${encodeURIComponent(q)}`);
		expect(await search("systeme etat")).toHaveLength(1);
		expect(await search("rés")).toHaveLength(1);
		expect(await search('" OR *')).toHaveLength(0);
		expect(await search("***")).toHaveLength(0);
	});
});

describe("push feed", () => {
	const sha = "a".repeat(40);
	const payload = JSON.stringify({
		ref: "refs/heads/main",
		after: sha,
		pusher: { name: "greg" },
		compare: "https://github.com/x/y/compare/1...2",
		commits: [{ id: sha, message: "Fix tab order\n\nDetails", author: { name: "Greg" } }],
	});

	async function sign(secret: string, body: string): Promise<string> {
		const encoder = new TextEncoder();
		const algorithm = { name: "HMAC", hash: "SHA-256" };
		const key = await crypto.subtle.importKey("raw", encoder.encode(secret), algorithm, false, ["sign"]);
		const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
		return `sha256=${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
	}

	it("takes signed GitHub pushes once and refuses the rest", async () => {
		const greg = await newSpace();
		const { space } = await greg.me();
		const { source, secret } = await greg.call<{ source: { id: number }; secret: string }>(
			"POST",
			"/sources",
			{ repo: "browser" },
		);
		const send = (signature: string, event = "push") =>
			request(`/hooks/${space.id}/${source.id}`, {
				method: "POST",
				headers: { "x-hub-signature-256": signature, "x-github-event": event },
				body: payload,
			});
		expect((await send(await sign("wrong", payload))).status).toBe(401);
		expect((await send("")).status).toBe(401);
		const good = await sign(secret, payload);
		expect((await send(good, "ping")).status).toBe(200);
		expect(await greg.call<Array<Push>>("GET", "/pushes")).toHaveLength(0);
		await send(good);
		await send(good);
		const pushes = await greg.call<Array<Push>>("GET", "/pushes");
		expect(pushes).toHaveLength(1);
		expect(pushes[0]).toMatchObject({
			repo: "browser",
			branch: "main",
			commits: [{ message: "Fix tab order" }],
		});

		// Agents can read it and cite its commits.
		const claude = await greg.agent("Claude");
		expect((await claude.tool("whats_new", { about: "@greg" })).text).toContain("Fix tab order");

		await greg.call("POST", `/sources/${source.id}/remove`);
		expect((await send(good)).status).toBe(401);
		expect(await greg.call<Array<Push>>("GET", "/pushes")).toHaveLength(1);
	});
});
