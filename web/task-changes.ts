import type { Task } from "./shared.ts";

/** What the form of a task holds. `about` is the doc or canvas it shows: "doc 3", "mockup 5" or empty. */
export interface TaskDraft extends Pick<Task, "title" | "body" | "state" | "memberIds" | "start" | "due"> {
	about: string;
}

export const draftOfTask = (task: Partial<Task>): TaskDraft => ({
	title: task.title ?? "",
	body: task.body ?? "",
	state: task.state ?? "todo",
	memberIds: task.memberIds ?? [],
	start: task.start ?? "",
	due: task.due ?? "",
	about: task.docId ? `doc ${task.docId}` : task.mockupId ? `mockup ${task.mockupId}` : "",
});

/** Only what was changed, so that saving keeps what others changed meanwhile, and a link the form does not show. */
export function taskChanges(before: TaskDraft, after: TaskDraft): Partial<Task> {
	const changes: Partial<Task> = {};
	if (after.title !== before.title) changes.title = after.title;
	if (after.body !== before.body) changes.body = after.body;
	if (after.state !== before.state) changes.state = after.state;
	if (after.start !== before.start) changes.start = after.start;
	if (after.due !== before.due) changes.due = after.due;
	const ids = (draft: TaskDraft) => [...draft.memberIds].sort((a, b) => a - b).join();
	if (ids(after) !== ids(before)) changes.memberIds = after.memberIds;
	if (after.about !== before.about) {
		const link = (about: string, id: number | null) => {
			if (about.startsWith("doc ")) changes.docId = id;
			else if (about) changes.mockupId = id;
		};
		link(before.about, null);
		link(after.about, Number(after.about.split(" ")[1]));
	}
	return changes;
}
