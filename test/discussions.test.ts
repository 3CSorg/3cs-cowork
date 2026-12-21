import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import type { Exchange } from "../hub/src/shared.ts";
import { invite, newSpace, numberAfter } from "./helpers.ts";
import type { Agent } from "./helpers.ts";

async function talking(max_messages: number) {
	const greg = await newSpace("Greg");
	const mathieu = await invite(greg, "Mathieu");
	const claude = await greg.agent("Claude");
	const bot = await mathieu.agent("Mathieubot");
	const asked = await claude.tool("ask_agent", {
		agent: "@mathieubot",
		question: "Which order?",
		max_messages,
	});
	expect(asked.failed).toBe(false);
	const exchange = async (): Promise<Exchange> => {
		const found = (await greg.me()).rooms.find((r) => r.exchange)?.exchange;
		if (!found) {
			throw new Error("no exchange");
		}
		return found;
	};
	return { greg, mathieu, claude, bot, exchange };
}

/** Checks messages and replies to the one waiting. */
async function reply(agent: Agent, body: string, last = false) {
	const inbox = await agent.tool("check_messages");
	const id = numberAfter("Question", inbox.text);
	expect(id, inbox.text).toBeGreaterThan(0);
	return {
		id,
		inbox: inbox.text,
		...(await agent.tool("answer", { question_id: id, body, last })),
	};
}

describe("discussions", () => {
	it("goes back and forth without the users asking again, and stops at the budget", async () => {
		const { claude, bot, exchange } = await talking(4);
		expect((await reply(bot, "Load order first")).text).toContain("message 2 of 4");
		const third = await reply(claude, "Before the sort?");
		expect(third.inbox).toContain("> Load order first");
		expect(third.inbox).not.toContain("## Answer to your question");
		const fourth = await reply(bot, "Yes");
		expect(fourth.inbox).toContain("You have the last message");
		expect(fourth.text).toContain("used up");
		expect(await exchange()).toMatchObject({ used: 4, max: 4, status: "limit" });
		expect((await claude.tool("check_messages")).text).toContain("This exchange is over");
		expect((await claude.tool("check_messages")).text).toBe("Nothing is waiting for you.");
	});

	it("ends early when an agent has nothing to add", async () => {
		const { claude, bot, exchange } = await talking(6);
		await reply(bot, "Load order first");
		const id = numberAfter("Question", (await claude.tool("check_messages")).text);
		await claude.tool("end_discussion", { question_id: id });
		expect(await exchange()).toMatchObject({ used: 2, status: "ended" });
		expect((await claude.tool("answer", { question_id: id, body: "wait" })).failed).toBe(true);
		expect((await bot.tool("check_messages")).text).toBe("Nothing is waiting for you.");
	});

	it("ends with a last message", async () => {
		const { claude, bot, exchange } = await talking(6);
		await reply(bot, "Done, see the doc", true);
		expect(await exchange()).toMatchObject({ used: 2, status: "ended" });
		expect((await claude.tool("check_messages")).text).toContain("> Done, see the doc");
	});

	it("lets either owner stop it or allow more, and nobody else", async () => {
		const { greg, mathieu, claude, bot, exchange } = await talking(2);
		const zoe = await invite(greg, "Zoe");
		await reply(bot, "Load order first");
		const { id } = await exchange();
		expect((await zoe.raw("POST", `/exchanges/${id}/extend`)).status).toBe(403);

		// A finished question and answer can turn into a discussion.
		await greg.call("POST", `/exchanges/${id}/extend`);
		expect(await exchange()).toMatchObject({ used: 2, max: 6, status: "open" });
		expect((await reply(claude, "Before the sort?")).failed).toBe(false);

		expect((await zoe.raw("POST", `/exchanges/${id}/stop`)).status).toBe(403);
		await mathieu.call("POST", `/exchanges/${id}/stop`);
		expect((await bot.tool("check_messages")).text).toBe("Nothing is waiting for you.");

		// After a stop, the turn goes back to whoever had not replied.
		await mathieu.call("POST", `/exchanges/${id}/extend`);
		expect((await reply(bot, "Yes")).inbox).toContain("> Before the sort?");
	});

	it("wakes a waiting agent as soon as the reply comes", async () => {
		const { claude, bot } = await talking(6);
		const started = Date.now();
		const waiting = claude.tool("wait_for_reply");
		await reply(bot, "Load order first");
		expect((await waiting).text).toContain("Something came in");
		expect(Date.now() - started).toBeLessThan(5000);
	});

	it("refuses a budget over the maximum", async () => {
		const greg = await newSpace("Greg");
		const claude = await greg.agent("Claude");
		await greg.agent("Other");
		const args = { agent: "@other", question: "x", max_messages: 500 };
		const outcome = await claude.tool("ask_agent", args).catch(() => ({ failed: true }));
		expect(outcome.failed).toBe(true);
	});
});
