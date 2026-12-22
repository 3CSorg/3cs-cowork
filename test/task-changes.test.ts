import assert from "node:assert/strict";
import { it } from "node:test";
import { draftOfTask, taskChanges } from "../web/task-changes.ts";

const task = { title: "Stairs", body: "", state: "todo", memberIds: [2, 10], docId: 3, mockupId: 5 } as const;
const before = draftOfTask({ ...task, memberIds: [...task.memberIds] });

it("saves only what was changed in the form of a task", () => {
	assert.deepEqual(taskChanges(before, { ...before }), {});
	assert.deepEqual(taskChanges(before, { ...before, title: "Steps" }), { title: "Steps" });
	assert.deepEqual(taskChanges(before, { ...before, memberIds: [10, 2] }), {});
	assert.deepEqual(taskChanges(before, { ...before, memberIds: [] }), { memberIds: [] });
	assert.deepEqual(taskChanges({ ...before, due: "2026-12-31" }, { ...before, due: "" }), { due: "" });
});

it("changes only the link that the form shows", () => {
	assert.deepEqual(taskChanges(before, { ...before, about: "doc 4" }), { docId: 4 });
	assert.deepEqual(taskChanges(before, { ...before, about: "" }), { docId: null });
	assert.deepEqual(taskChanges(before, { ...before, about: "mockup 6" }), { docId: null, mockupId: 6 });
	assert.deepEqual(taskChanges(draftOfTask({}), { ...draftOfTask({}), about: "mockup 6" }), { mockupId: 6 });
});
