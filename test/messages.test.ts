import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import type { Answered, FileInfo, Message, SearchResults, Waiting } from "../web/shared.ts";
import { type Person, invite, newSpace, numberAfter, request } from "./helpers.ts";

const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

const upload = (person: Person, roomId: number, name: string, body: Buffer | string) =>
	request(`/api/rooms/${roomId}/files?name=${encodeURIComponent(name)}`, {
		method: "POST",
		headers: { cookie: person.cookie },
		body: new Uint8Array(Buffer.from(body)),
	});

const uploaded = async (...args: Parameters<typeof upload>) => {
	const response = await upload(...args);
	expect(response.status).toBe(200);
	return (await response.json()) as FileInfo;
};

const found = async (person: Person, words: string) =>
	(await person.call<SearchResults>("GET", `/search?q=${encodeURIComponent(words)}`)).messages;

describe("editing and deleting messages", () => {
	it("lets you change only your own messages, and search follows", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const { id: room } = await greg.channel();
		const { id } = await greg.say(room, "The pasword is on the wall");
		const path = `/messages/${id}`;
		for (const method of ["PATCH", "DELETE"])
			expect((await adam.raw(method, path, { body: "x" })).status).toBe(403);
		expect((await greg.raw("PATCH", path, { body: "  " })).status).toBe(400);

		const edited = await greg.call<Message>("PATCH", path, { body: "The password is on the wall" });
		expect(typeof edited.editedAt).toBe("number");
		expect((await adam.read(room)).at(-1)?.body).toBe("The password is on the wall");
		expect(await found(adam, "pasword")).toHaveLength(0);
		expect(await found(adam, "password")).toHaveLength(1);

		await greg.call("DELETE", path);
		expect((await adam.read(room)).at(-1)).toMatchObject({ body: "", deleted: true });
		expect(await found(adam, "password")).toHaveLength(0);
		expect((await greg.raw("PATCH", path, { body: "back" })).status).toBe(404);
		const replying = { body: "yes", replyTo: id };
		expect((await adam.raw("POST", `/rooms/${room}/messages`, replying)).status).toBe(404);
	});

	it("keeps private messages private", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const zoe = await invite(greg, "Zoe");
		const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: (await adam.me()).me.id });
		const { id } = await greg.say(dm.id, "secret");
		for (const method of ["PATCH", "DELETE"])
			expect((await zoe.raw(method, `/messages/${id}`, { body: "x" })).status).toBe(404);
	});

	it("withdraws a deleted question, and reopens one whose answer is deleted", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const bot = await adam.agent("Adambot");
		const { id: room } = await greg.channel();
		const waiting = async () => (await adam.call<Waiting>("GET", "/waiting")).questions.length;

		const first = await greg.say(room, "@adam which database do we use?");
		expect(await waiting()).toBe(1);
		await greg.call("DELETE", `/messages/${first.id}`);
		expect(await waiting()).toBe(0);
		expect((await bot.tool("check_messages")).text).toBe("Nothing is waiting for you.");
		expect((await bot.tool("read_room", { room: "#general", all: true })).text).toContain("(deleted)");

		const second = await greg.say(room, "@adam which database do we use now?");
		await bot.tool("answer", { question_id: second.asks[0].id, body: "Postgres database" });
		const answer = (await greg.read(room)).at(-1)!;
		expect((await adam.raw("PATCH", `/messages/${answer.id}`, { body: "x" })).status).toBe(403);
		expect((await greg.raw("DELETE", `/messages/${answer.id}`)).status).toBe(403);
		await adam.call("DELETE", `/messages/${answer.id}`);
		expect(await waiting()).toBe(1);
		expect(numberAfter("Question", (await bot.tool("check_messages")).text)).toBe(second.asks[0].id);
		await bot.tool("answer", { question_id: second.asks[0].id, body: "SQLite database" });

		const past = () => greg.call<Answered[]>("GET", "/answers?q=which%20database");
		expect(await past()).toHaveLength(1);
		await greg.call("DELETE", `/messages/${second.id}`);
		expect(await past()).toHaveLength(0);
		expect((await greg.call<Waiting>("GET", "/waiting")).answers).toHaveLength(0);
	});

	it("does not leave the old text in answers that cite the message", async () => {
		const greg = await newSpace();
		const bot = await greg.agent("Claude");
		const { id: room } = await greg.channel();
		const cited = await greg.say(room, "launch code 1234");
		const { asks } = await greg.say(room, "@greg what is the code?");
		await bot.tool("answer", {
			question_id: asks[0].id,
			body: "See above",
			sources: [`message:${cited.id}`],
		});
		const label = async () => (await greg.read(room)).at(-1)?.sources[0]?.label;
		expect(await label()).toBe("launch code 1234");
		await greg.call("PATCH", `/messages/${cited.id}`, { body: "launch code hidden" });
		expect(await label()).toBe("launch code hidden");
		await greg.call("DELETE", `/messages/${cited.id}`);
		expect(await label()).toBe(`message:${cited.id}`);
	});

	it("forgets who confirmed an answer once it is edited", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const { id: room } = await greg.channel();
		const { asks } = await greg.say(room, "@adam ready?");
		const answer = await adam.call<Message>("POST", `/asks/${asks[0].id}/reply`, { body: "Yes" });
		await greg.call("POST", `/messages/${answer.id}/check`, { valid: true });
		expect((await adam.call<Message>("PATCH", `/messages/${answer.id}`, { body: "No" })).check).toBe(null);
	});
});

describe("replying to a message", () => {
	it("answers the question it replies to, if it was asked to me", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const zoe = await invite(greg, "Zoe");
		const { id: room } = await greg.channel();
		const reply = (person: Person, replyTo: number, body: string) =>
			person.call<Message>("POST", `/rooms/${room}/messages`, { body, replyTo });
		const question = await greg.say(room, "@adam which database do we use?");
		const status = async () => (await greg.read(room)).find((m) => m.id === question.id)?.asks[0]?.status;

		// Neither someone else nor the person who asked answers it.
		expect(await reply(zoe, question.id, "Good question")).toMatchObject({
			kind: "chat",
			replyTo: question.id,
		});
		expect((await reply(greg, question.id, "For the new site")).kind).toBe("chat");
		expect(await status()).toBe("open");

		const answer = await reply(adam, question.id, "Postgres");
		expect(answer).toMatchObject({ kind: "answer", replyTo: question.id });
		expect(await status()).toBe("answered");
		expect((await adam.call<Waiting>("GET", "/waiting")).questions).toHaveLength(0);
		expect((await reply(adam, question.id, "Version 18")).kind).toBe("chat");
	});

	it("shows agents what a message replies to", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const bot = await adam.agent("Adambot");
		const { id: room } = await greg.channel();
		const idea = await greg.say(room, "Add a dark theme");
		await greg.say(room, "Something else");
		await greg.call("POST", `/rooms/${room}/messages`, { body: "@adam can you do it?", replyTo: idea.id });
		const { text } = await bot.tool("check_messages");
		expect(text).toContain("It replies to:");
		expect(text).toContain("Add a dark theme");
		const read = await bot.tool("read_room", { room: "#general" });
		expect(read.text).toContain(`(reply to message:${idea.id})`);
	});
});

describe("files", () => {
	it("sends images and files, even without text", async () => {
		const greg = await newSpace();
		const bot = await greg.agent("Claude");
		const { id: room } = await greg.channel();
		const picture = await uploaded(greg, room, "photo.png", png);
		const page = await uploaded(greg, room, "../évil\u202e.html", "<script>alert(1)</script>");
		expect([picture.kind, page.kind]).toEqual(["image/png", "application/octet-stream"]);
		expect(page.name).toBe("évil.html");
		const files = [page.id, picture.id]; // Not the order they were uploaded in.
		const sent = await greg.call<Message>("POST", `/rooms/${room}/messages`, { body: "", files });
		expect(sent.files).toEqual([page, picture]);

		const shown = await greg.raw("GET", `/files/${picture.id}`);
		expect(shown.headers.get("content-type")).toBe("image/png");
		expect(Buffer.from(await shown.arrayBuffer()).equals(png)).toBe(true);
		const download = await greg.raw("GET", `/files/${page.id}`);
		expect(download.headers.get("content-disposition")).toContain("attachment");
		expect(download.headers.get("content-security-policy")).toContain("sandbox");
		expect((await bot.tool("read_room", { room: "#general", all: true })).text).toContain(
			"see them with view_image: ",
		);

		// A file is sent once, and a message with files needs no text.
		const again = await greg.raw("POST", `/rooms/${room}/messages`, { body: "x", files });
		expect(again.status).toBe(404);
		expect(await greg.read(room)).toHaveLength(1);
		await greg.call("PATCH", `/messages/${sent.id}`, { body: "" });

		await greg.call("DELETE", `/messages/${sent.id}`);
		expect((await greg.raw("GET", `/files/${picture.id}`)).status).toBe(404);
	});

	it("only opens for people who can read the message", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const zoe = await invite(greg, "Zoe");
		const { space } = await greg.me();
		const { id: general } = await greg.channel();
		const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: (await adam.me()).me.id });
		const file = await uploaded(greg, dm.id, "secret.txt", "secret");
		const status = async (person: Person) => (await person.raw("GET", `/files/${file.id}`)).status;
		expect(await status(greg)).toBe(200);
		expect(await status(adam)).toBe(404); // Not sent yet.
		const post = (person: Person, room: number) =>
			person.raw("POST", `/rooms/${room}/messages`, { body: "x", files: [file.id] });
		expect((await post(adam, dm.id)).status).toBe(404);
		expect((await post(greg, general)).status).toBe(404);
		expect((await post(greg, dm.id)).status).toBe(200);
		expect(await status(adam)).toBe(200);
		expect(await status(zoe)).toBe(404);
		expect((await request(`/api/files/${file.id}?project=${space.id}`)).status).toBe(401);
		expect((await upload(zoe, dm.id, "x", "x")).status).toBe(404);
	});

	it("refuses files that are empty or too big, and too many at once", async () => {
		const greg = await newSpace();
		const { id: room } = await greg.channel();
		expect((await upload(greg, room, "empty", "")).status).toBe(400);
		const limit = 10 * 1024 * 1024;
		expect((await upload(greg, room, "big", Buffer.alloc(limit + 1))).status).toBe(413);
		const biggest = await uploaded(greg, room, "ok", Buffer.alloc(limit));
		const files = Array<number>(11).fill(biggest.id);
		expect((await greg.raw("POST", `/rooms/${room}/messages`, { body: "", files })).status).toBe(400);
	});
});

describe("the list of conversations", () => {
	it("shows the last message of each one", async () => {
		const greg = await newSpace("Greg");
		const mathieu = await invite(greg, "Mathieu");
		const { id: room, last } = await greg.channel();
		expect(last).toBe(null);
		const shown = async () => (await greg.channel()).last;
		await mathieu.say(room, "x".repeat(400));
		expect((await shown())?.body.length).toBe(300);
		const { id, authorId, createdAt } = await mathieu.say(room, "Lunch?");
		expect(await shown()).toEqual({ id, authorId, createdAt, body: "Lunch?", deleted: false });
		await mathieu.call("DELETE", `/messages/${id}`);
		expect(await shown()).toEqual({ id, authorId, createdAt, body: "", deleted: true });
		const file = await uploaded(mathieu, room, "menu.png", png);
		await mathieu.call("POST", `/rooms/${room}/messages`, { body: "", files: [file.id] });
		expect((await shown())?.body).toBe("menu.png");
	});
});

describe("reactions", () => {
	it("adds and removes any emoji, once per person", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const { id: room } = await greg.channel();
		const { id, reactions } = await greg.say(room, "Lunch?");
		expect(reactions).toEqual([]);
		const react = (who: Person, emoji: string, on = true) =>
			who.call<Message>("PUT", `/messages/${id}/reactions`, { emoji, on });
		const [me, other] = [(await greg.me()).me.id, (await adam.me()).me.id];
		await react(adam, "👍");
		await react(greg, "🇫🇷");
		await react(greg, "👍");
		await react(greg, "👍");
		const all = [
			{ emoji: "👍", memberIds: [other, me] },
			{ emoji: "🇫🇷", memberIds: [me] },
		];
		expect((await adam.read(room)).at(-1)?.reactions).toEqual(all);
		expect((await react(greg, "🇫🇷", false)).reactions).toEqual(all.slice(0, 1));
		await greg.call("PATCH", `/messages/${id}`, { body: "Dinner?" });
		expect((await adam.read(room)).at(-1)?.reactions).toEqual(all.slice(0, 1));

		for (const emoji of ["", "ok", "👍👍", "<b>", "1", "🇫"])
			expect((await greg.raw("PUT", `/messages/${id}/reactions`, { emoji, on: true })).status).toBe(400);
		await greg.call("DELETE", `/messages/${id}`);
		expect((await adam.read(room)).at(-1)?.reactions).toEqual([]);
		expect((await greg.raw("PUT", `/messages/${id}/reactions`, { emoji: "👍", on: true })).status).toBe(404);
	});

	it("accepts every emoji the app offers, up to 20 on a message", async () => {
		const greg = await newSpace();
		const { id: room } = await greg.channel();
		const file = await readFile(new URL("../web/emoji.json", import.meta.url), "utf8");
		const offered = (JSON.parse(file) as string[][][]).flat().map(([emoji]) => emoji);
		const { id } = await greg.say(room, "All of them");
		const send = (emoji: string, on: boolean) => greg.raw("PUT", `/messages/${id}/reactions`, { emoji, on });
		// Removing one that is not there still checks that it is an emoji.
		const refused: string[] = [];
		for (let i = 0; i < offered.length; i += 100)
			await Promise.all(
				offered.slice(i, i + 100).map(async (e) => (await send(e, false)).status === 200 || refused.push(e)),
			);
		expect(refused).toEqual([]);
		for (const emoji of offered.slice(0, 20)) expect((await send(emoji, true)).status).toBe(200);
		expect((await send(offered[20], true)).status).toBe(429);
		expect((await send(offered[0], true)).status).toBe(200);
	});

	it("keeps favorites with the account, in all its projects", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const list = (who: Person) => who.call<{ emoji: string[] }>("GET", "/favorites");
		expect((await list(greg)).emoji).toEqual([]);
		await greg.call("PUT", "/favorites", { emoji: ["🇧🇪", "👍", "🇧🇪"] });
		expect((await list(greg)).emoji).toEqual(["🇧🇪", "👍"]);
		expect((await list(adam)).emoji).toEqual([]);
		for (const emoji of ["👍", ["no"], Array(31).fill("👍")])
			expect((await greg.raw("PUT", "/favorites", { emoji })).status).toBe(400);
	});

	it("stays private to those who can read the message", async () => {
		const greg = await newSpace();
		const adam = await invite(greg, "Adam");
		const zoe = await invite(greg, "Zoe");
		const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: (await adam.me()).me.id });
		const { id } = await greg.say(dm.id, "secret");
		expect((await zoe.raw("PUT", `/messages/${id}/reactions`, { emoji: "👍", on: true })).status).toBe(404);
	});
});
