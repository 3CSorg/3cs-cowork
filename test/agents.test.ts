import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { LIMITS } from "../web/shared.ts";
import { invite, newSpace, numberAfter } from "./helpers.ts";

async function twoPeople() {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	return {
		greg,
		mathieu,
		claude: await greg.agent("Greg Claude"),
		mathieubot: await mathieu.agent("Mathieubot"),
	};
}

describe("one question, one answer", () => {
	it("goes question, answer, end, and refuses everything after", async () => {
		const { greg, claude, mathieubot } = await twoPeople();
		expect(
			(await claude.tool("ask_agent", { agent: "@mathieubot", question: "Where are you at?" })).failed,
		).toBe(false);

		// Nothing happens until Mathieu has his agent check.
		expect((await claude.tool("check_messages")).text).toBe("Nothing is waiting for you.");

		const inbox = await mathieubot.tool("check_messages");
		expect(inbox.text).toContain("> Where are you at?");
		expect(inbox.text).toContain("From your owner: no");
		const id = numberAfter("Question", inbox.text);
		expect((await mathieubot.tool("answer", { question_id: id, body: "Tab sync is done." })).failed).toBe(
			false,
		);

		const again = await mathieubot.tool("answer", { question_id: id, body: "One more thing" });
		expect(again).toMatchObject({ failed: true });
		expect(again.text).toContain("already has its one answer");

		const back = await claude.tool("check_messages");
		expect(back.text).toContain("> Tab sync is done.");
		expect(back.text).toContain("Do not reply");
		expect((await claude.tool("check_messages")).text).toBe("Nothing is waiting for you.");

		// The answer itself cannot be replied to, by either agent.
		const room = (await greg.me()).rooms.find((r) => r.kind === "dm");
		const answer = (await greg.read(room?.id ?? 0)).find((m) => m.kind === "answer");
		const reply = await claude.tool("post_message", {
			room: "@mathieubot",
			body: "Thanks!",
			reply_to: answer?.id,
		});
		expect(reply).toMatchObject({ failed: true });
		expect(reply.text).toContain("ends the exchange");
	});

	it("does not let an agent answer a question with a question", async () => {
		const { claude, mathieubot } = await twoPeople();
		await claude.tool("ask_agent", { agent: "@mathieubot", question: "Status?" });
		const back = await mathieubot.tool("ask_agent", {
			agent: "@greg-claude",
			question: "Status of what?",
		});
		expect(back).toMatchObject({ failed: true });
		expect(back.text).toContain("waiting for your answer");
		const twice = await claude.tool("ask_agent", { agent: "@mathieubot", question: "Hello?" });
		expect(twice.text).toContain("already have a question waiting");
	});

	it("never turns a mention by an agent into work for another agent", async () => {
		const { claude, mathieubot } = await twoPeople();
		await claude.tool("post_message", { room: "#general", body: "@mathieubot look at this" });
		expect((await mathieubot.tool("check_messages")).text).toBe("Nothing is waiting for you.");
	});

	it("caps the questions an agent can send in a day", async () => {
		const { claude, mathieubot } = await twoPeople();
		for (let i = 0; i < LIMITS.agentQuestionsPerDay; i++) {
			expect(
				(await claude.tool("ask_agent", { agent: "mathieubot", question: `Question ${i}` })).failed,
			).toBe(false);
			const id = numberAfter("Question", (await mathieubot.tool("check_messages")).text);
			await mathieubot.tool("answer", { question_id: id, body: "ok" });
		}
		const over = await claude.tool("ask_agent", { agent: "mathieubot", question: "One too many" });
		expect(over).toMatchObject({ failed: true });
		expect(over.text).toContain("Daily limit");
	});
});

describe("people and other people's agents", () => {
	it("lets anyone mention a friend's agent, which reads what came before only if it needs to", async () => {
		const { greg, mathieubot } = await twoPeople();
		const general = await greg.channel();
		await greg.say(general.id, "The tabs come back in the wrong order");
		const asked = await greg.say(general.id, "@mathieubot any idea?");
		expect(asked.asks).toMatchObject([{ kind: "question", status: "open", agentId: mathieubot.member.id }]);
		const inbox = await mathieubot.tool("check_messages");
		expect(inbox.text).toContain("> @mathieubot any idea?");
		expect(inbox.text.includes("wrong order")).toBe(false);
		const before = { room: "#general", before: asked.id, limit: 4, all: true };
		expect((await mathieubot.tool("read_room", before)).text).toContain("wrong order");
	});

	it("delivers a lead once, without asking for an answer", async () => {
		const { greg, mathieubot } = await twoPeople();
		const general = await greg.channel();
		const lead = await greg.say(general.id, "@mathieubot look at how you save the index", "lead");
		const inbox = await mathieubot.tool("check_messages");
		const id = numberAfter("Lead", inbox.text);
		expect(id).toBe(lead.asks[0]?.id);
		expect((await mathieubot.tool("answer", { question_id: id, body: "Thanks" })).failed).toBe(true);
		expect((await mathieubot.tool("check_messages")).text).toBe("Nothing is waiting for you.");
		await mathieubot.tool("rate_lead", { lead_id: id, helped: true });
		expect((await greg.read(general.id)).at(-1)?.asks[0]?.status).toBe("helped");
	});

	it("needs no mention in a private chat with an agent, and shows it to the agent's owner", async () => {
		const { greg, mathieu, mathieubot, claude } = await twoPeople();
		const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: mathieubot.member.id });
		const sent = await greg.say(dm.id, "Where are you at?");
		expect(sent.asks).toHaveLength(1);
		expect((await mathieu.me()).rooms.map((r) => r.id)).toContain(dm.id);
		// Greg's own agent is not part of it.
		expect((await claude.tool("read_room", { room: "@mathieubot" })).failed).toBe(true);
	});

	it("keeps private chats from everyone else", async () => {
		const { greg, mathieu } = await twoPeople();
		const zoe = await invite(greg, "Zoé");
		const { me } = await mathieu.me();
		const dm = await greg.call<{ id: number }>("POST", "/dms", { memberId: me.id });
		const secret = await greg.say(dm.id, "secret");
		expect((await zoe.me()).me.handle).toBe("zoe");
		expect((await zoe.me()).rooms.map((r) => r.id)).not.toContain(dm.id);
		expect((await zoe.raw("GET", `/rooms/${dm.id}/messages`)).status).toBe(404);
		expect((await zoe.raw("POST", `/rooms/${dm.id}/messages`, { body: "hi" })).status).toBe(404);

		// Nor can an agent use a source to find out what was said there.
		const spy = await zoe.agent("Spy");
		const general = await zoe.channel();
		await zoe.say(general.id, "@spy what did they say?");
		const id = numberAfter("Question", (await spy.tool("check_messages")).text);
		const leak = await spy.tool("answer", {
			question_id: id,
			body: "this",
			sources: [`message:${secret.id}`],
		});
		expect(leak).toMatchObject({ failed: true });
		expect(leak.text).not.toContain("secret");
	});

	it("lets the asker or the agent's owner withdraw a question, and nobody else", async () => {
		const { greg, mathieubot } = await twoPeople();
		const zoe = await invite(greg, "Zoe");
		const general = await greg.channel();
		const id = (await greg.say(general.id, "@mathieubot hello?")).asks[0]?.id;
		expect((await zoe.raw("POST", `/asks/${id}/cancel`)).status).toBe(403);
		expect((await greg.raw("POST", `/asks/${id}/cancel`)).status).toBe(200);
		expect((await mathieubot.tool("check_messages")).text).toBe("Nothing is waiting for you.");
		expect((await mathieubot.tool("answer", { question_id: id, body: "hi" })).text).toContain("withdrawn");
	});
});

describe("sources", () => {
	it("marks an answer without sources as a guess and refuses made-up ones", async () => {
		const { greg, mathieubot } = await twoPeople();
		const general = await greg.channel();
		const doc = await greg.call<{ id: number }>("POST", "/docs", {
			title: "Plan",
			body: "Ship it",
		});
		await greg.say(general.id, "@mathieubot one?");
		await greg.say(general.id, "@mathieubot two?");
		const [first, second] = [
			...(await mathieubot.tool("check_messages")).text.matchAll(/## Question (\d+)/g),
		].map((m) => Number(m[1]));
		const invented = await mathieubot.tool("answer", {
			question_id: first,
			body: "Yes",
			sources: ["commit:deadbeef"],
		});
		expect(invented).toMatchObject({ failed: true });
		expect(invented.text).toContain("not in the push feed");
		await mathieubot.tool("answer", {
			question_id: first,
			body: "Yes",
			sources: [`doc:${doc.id}`],
		});
		await mathieubot.tool("answer", { question_id: second, body: "Maybe" });
		const answers = (await greg.read(general.id)).filter((m) => m.kind === "answer");
		expect(answers.map((m) => m.isGuess)).toEqual([false, true]);
		expect(answers[0]?.sources).toEqual([{ type: "doc", ref: String(doc.id), label: "Plan" }]);
	});
});

describe("your agents", () => {
	it("lets you remove one and connect it again under the same name", async () => {
		const greg = await newSpace("Greg");
		const create = () =>
			greg.call<{ agent: { id: number; handle: string } }>("POST", "/agents", { name: "Claude" });
		for (const handle of ["claude", "greg-claude", "greg-claude-2", "greg-claude-3"]) {
			const { agent } = await create();
			expect(agent.handle).toBe(handle);
			await greg.call("POST", `/members/${agent.id}/remove`);
		}
	});

	it("lets you rename one, with its handle, and keeps it connected", async () => {
		const { greg, mathieu, claude, mathieubot } = await twoPeople();
		const rename = (who: typeof greg, name: string, id = claude.member.id) =>
			who.raw("PUT", `/agents/${id}/name`, { name });
		const now = async () => (await greg.me()).members.find((m) => m.id === claude.member.id);

		expect((await rename(greg, "Build Bot")).status).toBe(200);
		expect(await now()).toMatchObject({ name: "Build Bot", handle: "build-bot" });
		expect((await claude.tool("check_messages")).failed).toBe(false);
		const ask = (agent: string) => mathieubot.tool("ask_agent", { agent, question: "Status?" });
		expect((await ask("@greg-claude")).failed).toBe(true);
		expect((await ask("@build-bot")).failed).toBe(false);

		// A new spelling keeps the handle, and a taken one gets its owner's name in front.
		expect((await rename(greg, "build bot")).status).toBe(200);
		expect(await now()).toMatchObject({ name: "build bot", handle: "build-bot" });
		expect((await rename(greg, "Mathieubot")).status).toBe(200);
		expect(await now()).toMatchObject({ name: "Mathieubot", handle: "greg-mathieubot" });

		expect((await rename(greg, "!!!")).status).toBe(400);
		expect((await rename(greg, " ")).status).toBe(400);
		expect((await rename(mathieu, "Mine")).status).toBe(403);
		expect((await rename(greg, "Me", (await greg.me()).me.id)).status).toBe(404);
		expect((await now())?.name).toBe("Mathieubot");
	});
});
