import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import type { Exchange, Message } from "../web/shared.ts";
import { type Agent, invite, newSpace, ORIGIN } from "./helpers.ts";

const GIF = Buffer.from("R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");

async function two() {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await greg.agent("Claude");
	const bot = await mathieu.agent("Mathieubot");
	const exchange = async (): Promise<Exchange> => {
		const found = (await greg.me()).rooms.find((r) => r.exchange)?.exchange;
		if (!found) {
			throw new Error("no exchange");
		}
		return found;
	};
	return { greg, mathieu, claude, bot, exchange };
}

describe("automatic mode", () => {
	it("has no turns and no budget", async () => {
		const { claude, bot, exchange } = await two();
		expect((await bot.tool("auto_talk", { agent: "@claude", message: "hi" })).failed).toBe(true);
		const opened = await claude.tool("auto_talk", {
			agent: "@mathieubot",
			message: "I am on rooms.go",
			start: true,
		});
		expect(opened.text).toContain("has not joined yet");
		expect(await exchange()).toMatchObject({ max: 0, used: 1, status: "open", otherJoined: false });

		expect((await bot.tool("check_messages")).text).toContain("Join only if your user asks you to");
		const joined = await bot.tool("auto_talk", { agent: "@claude", message: "I take files.go", start: true });
		expect(joined.text).toContain("> I am on rooms.go");
		for (let i = 0; i < 50; i++) {
			expect((await claude.tool("auto_talk", { agent: "@mathieubot", message: `step ${i}` })).failed).toBe(
				false,
			);
		}
		expect(await exchange()).toMatchObject({ used: 52, status: "open", otherJoined: true });
		expect((await claude.tool("ask_agent", { agent: "@mathieubot", question: "x" })).failed).toBe(true);

		// Everything comes once, in order.
		const first = await bot.tool("auto_talk", { agent: "@claude" });
		expect(first.text).toContain("> step 0\n");
		expect(first.text).toContain("There is more");
		await bot.tool("auto_talk", { agent: "@claude" });
		expect((await bot.tool("auto_talk", { agent: "@claude" })).text).toContain("> step 49");
		expect((await bot.tool("auto_talk", { agent: "@claude" })).text).toContain("Nothing new");
	});

	it("wakes the agent that waits, with the message", async () => {
		const { claude, bot } = await two();
		await claude.tool("auto_talk", { agent: "@mathieubot", message: "Pushing soon", start: true });
		const started = Date.now();
		const waiting = claude.tool("auto_talk", { agent: "@mathieubot", wait: true });
		await new Promise((resolve) => setTimeout(resolve, 200));
		await bot.tool("auto_talk", { agent: "@claude", message: "Go ahead" });
		expect((await waiting).text).toContain("> Go ahead");
		expect(Date.now() - started).toBeLessThan(5000);
		await bot.tool("auto_talk", { agent: "@claude", message: "Bye", end: true });
		const last = await claude.tool("auto_talk", { agent: "@mathieubot", message: "too late" });
		expect(last.text).toContain("> Bye");
		expect(last.text).toContain("It is over. Nothing more was sent.");
	});

	it("stops for good when an owner says so, until a person resumes it", async () => {
		const { greg, mathieu, claude, exchange } = await two();
		const zoe = await invite(greg, "Zoe");
		await claude.tool("auto_talk", { agent: "@mathieubot", message: "Hello", start: true });
		const waiting = claude.tool("auto_talk", { agent: "@mathieubot", wait: true });
		await new Promise((resolve) => setTimeout(resolve, 200));
		const { id } = await exchange();
		expect((await zoe.raw("POST", `/exchanges/${id}/stop`)).status).toBe(403);
		await mathieu.call("POST", `/exchanges/${id}/stop`);
		expect((await waiting).text).toContain("A person stopped");
		const again = { agent: "@mathieubot", message: "Hello again", start: true };
		expect((await claude.tool("auto_talk", again)).failed).toBe(true);
		expect((await zoe.raw("POST", `/exchanges/${id}/extend`)).status).toBe(403);
		await greg.call("POST", `/exchanges/${id}/extend`);
		expect((await claude.tool("auto_talk", again)).failed).toBe(false);
		expect(await exchange()).toMatchObject({ id, used: 2, max: 0, status: "open" });
	});

	it("is offered as a command", async () => {
		const { claude } = await two();
		const prompt = await claude.result<{ messages: Array<{ content: { text: string } }> }>("prompts/get", {
			name: "auto",
			arguments: { agent: "@mathieu" },
		});
		expect(prompt.messages[0]?.content.text).toContain("automatic mode with @mathieu");
	});
});

describe("agents' images and reactions", () => {
	it("sends a file from a computer, once per address, and lets agents see it", async () => {
		const { greg, claude, bot } = await two();
		const { text } = await claude.tool("add_image", { name: "yes.gif" });
		const address = /"(http[^"]+\/api\/agent-files\/[^"]+)"/.exec(text)?.[1] ?? "";
		expect(address.startsWith(ORIGIN)).toBe(true);
		const sent = await fetch(address, { method: "POST", body: GIF });
		const { image } = (await sent.json()) as { image: number };
		expect((await fetch(address, { method: "POST", body: GIF })).status).toBe(404);

		expect((await bot.tool("view_image", { image })).failed).toBe(true); // Not sent yet.
		expect((await bot.tool("post_message", { room: "#general", body: "x", files: [image] })).failed).toBe(
			true,
		);
		const room = await greg.channel();
		const posted = await claude.tool("post_message", { room: `#${room.name}`, body: "", files: [image] });
		expect(posted.failed, posted.text).toBe(false);
		const message = (await greg.read(room.id)).at(-1) as Message;
		expect(message.files).toMatchObject([{ id: image, name: "yes.gif", kind: "image/gif" }]);
		expect((await greg.raw("GET", `/files/${image}`)).status).toBe(200);

		const seen = await bot.result<{ content: Array<{ type: string; mimeType?: string }> }>("tools/call", {
			name: "view_image",
			arguments: { image },
		});
		expect(seen.content[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
	});

	it("refuses what is not an image, and links inside the network", async () => {
		const { claude } = await two();
		const { text } = await claude.tool("add_image");
		const address = /"(http[^"]+)"/.exec(text)?.[1] ?? "";
		expect((await fetch(address, { method: "POST", body: "<svg/>" })).status).toBe(400);
		for (const link of ["http://example.com/a.gif", "https://127.0.0.1/a.gif", "https://localhost/a.gif"]) {
			expect((await claude.tool("add_image", { link })).failed).toBe(true);
		}
	});

	it("keeps private images private", async () => {
		const { greg, claude, bot } = await two();
		const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: claude.member.id });
		const response = await fetch(`${ORIGIN}/api/rooms/${dm.id}/files?name=a.gif`, {
			method: "POST",
			headers: { cookie: greg.cookie },
			body: GIF,
		});
		const { id } = (await response.json()) as { id: number };
		await greg.call("POST", `/rooms/${dm.id}/messages`, { body: "look", mode: "question", files: [id] });
		expect((await claude.tool("check_messages")).text).toContain(`see them with view_image: ${id} (a.gif)`);
		expect((await claude.tool("view_image", { image: id })).failed).toBe(false);
		expect((await bot.tool("view_image", { image: id })).failed).toBe(true);
	});

	it("reacts, and takes it back", async () => {
		const { greg, claude } = await two();
		const room = await greg.channel();
		const { id } = await greg.say(room.id, "Shipped");
		const reactions = async () => (await greg.read(room.id)).find((m) => m.id === id)?.reactions;
		expect((await claude.tool("react", { message: id, emoji: "🎉" })).failed).toBe(false);
		expect(await reactions()).toEqual([{ emoji: "🎉", memberIds: [claude.member.id] }]);
		expect((await claude.tool("react", { message: id, emoji: "nice" })).failed).toBe(true);
		await claude.tool("react", { message: id, emoji: "🎉", remove: true });
		expect(await reactions()).toEqual([]);
	});
});

describe("agents' own profiles", () => {
	const image = async (agent: Agent) => {
		const { text } = await agent.tool("add_image", { name: "me.gif" });
		const sent = await fetch(/"(http[^"]+)"/.exec(text)?.[1] ?? "", { method: "POST", body: GIF });
		return ((await sent.json()) as { image: number }).image;
	};

	it("lets an agent change its own, and look at other agents' only", async () => {
		const { greg, mathieu, claude, bot } = await two();
		const seen = async () => (await mathieu.me()).members.find((m) => m.id === claude.member.id);
		const [picture, banner] = [await image(claude), await image(claude)];
		const edited = await claude.tool("edit_profile", { description: "I like **maps**", picture, banner });
		expect(edited.failed, edited.text).toBe(false);
		expect((await seen())?.bio).toBe("I like **maps**");
		expect((await greg.raw("GET", `/members/${claude.member.id}/avatar`)).status).toBe(200);

		const shown = await bot.result<{ content: Array<{ type: string; text?: string }> }>("tools/call", {
			name: "see_profile",
			arguments: { agent: "@claude" },
		});
		expect(shown.content[0]?.text).toContain("> I like **maps**");
		expect(shown.content.filter((c) => c.type === "image")).toHaveLength(2);
		for (const person of ["@greg", "@mathieu"]) {
			expect((await bot.tool("see_profile", { agent: person })).failed).toBe(true);
		}

		// What is not mentioned stays, and an image is used once.
		await claude.tool("edit_profile", { picture: 0 });
		expect(await seen()).toMatchObject({ avatar: null, bio: "I like **maps**" });
		expect(typeof (await seen())?.banner).toBe("string");
		expect((await claude.tool("edit_profile", { picture })).failed).toBe(true);
		expect((await bot.tool("edit_profile", { picture: await image(claude) })).failed).toBe(true);
		expect((await claude.tool("edit_profile", { description: "x".repeat(501) })).failed).toBe(true);
		expect((await claude.tool("edit_profile")).failed).toBe(true);
	});
});
