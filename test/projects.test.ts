import { it } from "node:test";
import assert from "node:assert/strict";
import { newSpace, invite, Person, request } from "./helpers.ts";
import type { Doc, Project } from "../hub/src/shared.ts";

class InProject extends Person {
	project: string;
	constructor(owner: Person, project: string) {
		super(owner.cookie, owner.key);
		this.project = project;
	}
	override raw(method: string, path: string, body?: unknown) {
		return request("/api" + path, {
			method,
			headers: { cookie: this.cookie, "x-project": this.project, "content-type": "application/json" },
			body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
		});
	}
}
const create = async (owner: Person, spaceName: string) =>
	new InProject(owner, (await owner.call<{ id: string }>("POST", "/projects", { spaceName })).id);
const list = (owner: Person) => owner.call<Project[]>("GET", "/projects");
async function join(owner: Person, project: InProject) {
	const { code } = await project.call<{ code: string }>("POST", "/invites");
	const data = { space: project.project, code };
	await owner.call("POST", "/projects/join", data);
	return new InProject(owner, project.project);
}
it("keeps projects of 3, 2 and 6 people separate across sign-ins, documents, agents, Git and chat", async () => {
	const greg = await newSpace(),
		adam = await invite(greg, "Adam"),
		mathieu = await invite(greg, "Mathieu");
	const duo = await create(greg, "Duo"),
		team = await create(greg, "Team");
	const adamDuo = await join(adam, duo);
	for (const name of ["A", "B", "C", "D", "E"]) await invite(team, name);
	assert.deepEqual(
		(await list(greg)).map((p) => p.people.length),
		[3, 2, 6],
	);
	assert.deepEqual(
		(await list(adam)).map((p) => p.name),
		["Test", "Duo"],
	);
	assert.equal((await list(mathieu)).length, 1);
	assert.equal((await adamDuo.me()).me.isAdmin, false);
	const outsider = new InProject(mathieu, duo.project);
	assert.equal((await outsider.raw("GET", "/me")).status, 403);
	assert.equal((await outsider.raw("POST", "/docs", { title: "no" })).status, 403);
	assert.equal((await request("/api/me", { headers: { "x-cowork-account": "spoof" } })).status, 401);
	const original = await greg.agent("Bot");
	const bot = await duo.agent("Bot");
	await duo.call("POST", "/sources", { repo: "org/duo" });
	await duo.say(1, "private");
	assert.equal((await adamDuo.read(1))[0]?.body, "private");
	assert.deepEqual(await greg.read(1), []);
	const question = await adamDuo.say(1, "@Greg, project update?");
	assert.match((await bot.tool("check_messages", { from: "Adam" })).text, /project update/);
	assert.equal((await original.tool("check_messages")).text, "Nothing is waiting for you.");
	const answer = { question_id: question.asks[0].id, body: "Duo only." };
	assert.equal((await original.tool("answer", answer)).failed, true);
	assert.equal((await bot.tool("answer", answer)).failed, false);
	assert.deepEqual(await greg.read(1), []);
	assert.deepEqual((await greg.me()).sources, []);
	await duo.call("POST", "/docs", { title: "Duo only", body: "x" });
	assert.match((await bot.tool("list_docs")).text, /Duo only/);
	assert.doesNotMatch((await original.tool("list_docs")).text, /Duo only/);
	const login = await request("/api/login", { method: "POST", body: JSON.stringify({ key: greg.key }) });
	const again = new Person(login.headers.get("set-cookie")!.split(";")[0]!, greg.key);
	assert.equal((await list(again)).length, 3);
	assert.equal((await new InProject(again, team.project).me()).space.name, "Team");
	await new InProject(again, duo.project).call("POST", "/logout");
	assert.equal((await again.raw("GET", "/me")).status, 401);
});
it("revokes membership locally, even when the account started in the removed project", async () => {
	const owner = await newSpace(),
		student = await invite(owner, "Adam");
	const other = await create(student, "Homework");
	const group = await create(owner, "Group");
	const joined = await join(student, group);
	const bot = await joined.agent("Assistant");
	await group.call("POST", "/members/" + (await joined.me()).me.id + "/remove");
	assert.equal((await joined.raw("GET", "/docs")).status, 403);
	assert.equal((await bot.rpc("tools/list", {})).status, 401);
	await owner.call("POST", "/members/" + (await student.me()).me.id + "/remove");
	assert.equal((await student.raw("GET", "/me")).status, 403);
	assert.equal((await other.me()).me.name, "Adam");
	assert.deepEqual(
		(await list(other)).map((p) => p.name),
		["Homework"],
	);
});
it("keeps Markdown intact, checks duplicate titles per folder, and versions folder moves via MCP", async () => {
	const greg = await newSpace(),
		bot = await greg.agent("Codex");
	const data = { title: "Plan", body: "  Indent\r\n\r\n", folder: "Oral" };
	const doc = await greg.call<Doc>("POST", "/docs", data);
	assert.equal(doc.body, data.body);
	assert.equal((await greg.raw("POST", "/docs", { ...data, title: "plan" })).status, 409);
	await greg.call("POST", "/docs", { ...data, folder: "Other" });
	assert.deepEqual(await greg.call("GET", "/docs/folders"), ["Oral", "Other"]);
	assert.match((await bot.tool("list_docs", { folder: "Oral" })).text, /\[Oral\]/);
	const edit = await bot.tool("edit_doc", {
		doc_id: doc.id,
		version: 1,
		folder: "Done",
		old_text: "",
		new_text: "Fin",
	});
	assert.equal(edit.failed, false, edit.text);
	assert.deepEqual(await greg.call("GET", "/docs?folder=Oral"), []);
	assert.deepEqual(await greg.call("GET", "/docs/" + doc.id + "/history/1"), data);
});

it("requires a fresh invite to add a project to an existing account", async () => {
	const owner = await newSpace(),
		adam = await newSpace("Adam"),
		mathieu = await newSpace("Mathieu");
	const other = await create(owner, "Duo");
	const { code } = await other.call<{ code: string }>("POST", "/invites");
	const invite = { space: other.project, code };
	assert.equal((await adam.raw("POST", "/projects/join", { ...invite, code: "invalid" })).status, 403);
	assert.equal((await adam.raw("POST", "/projects/join", { ...invite, name: "Greg" })).status, 409);
	await adam.call("POST", "/projects/join", invite);
	assert.equal((await mathieu.raw("POST", "/projects/join", invite)).status, 403);
	assert.equal((await list(mathieu)).length, 1);
	const { space, me } = await owner.me();
	const forged = await request("/api/me", {
		headers: {
			cookie: mathieu.cookie,
			"x-project": other.project,
			"x-cowork-account": space.id + ":" + me.id,
		},
	});
	assert.equal(forged.status, 403);
	const guest = new InProject(adam, other.project);
	assert.equal((await guest.raw("POST", "/members/1/remove")).status, 403);
	const { key } = await guest.call<{ key: string }>("POST", "/key");
	const login = (key: string) => request("/api/login", { method: "POST", body: JSON.stringify({ key }) });
	assert.equal((await login(adam.key)).status, 401);
	const session = await login(key);
	const renewed = new Person(session.headers.get("set-cookie")!.split(";")[0]!, key);
	assert.deepEqual(
		(await list(renewed)).map((p) => p.name),
		["Test", "Duo"],
	);
});
