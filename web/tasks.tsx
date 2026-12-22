"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, type DragEvent, useEffect, useState } from "react";
import { AddToTop, FirstTop } from "./first-top.tsx";
import { shortDay, t } from "./i18n.ts";
import { useId } from "./place.ts";
import { Markdown } from "./markdown.tsx";
import { LIMITS } from "./shared.ts";
import type { DocSummary, Member, Mockup, Task } from "./shared.ts";
import { api, attempt, memberById, projectPath, saveTask, update, useStore } from "./store.ts";
import { draftOfTask, taskChanges } from "./task-changes.ts";
import { Avatar, Dialog, Empty, Field, Form, Icon, sure, useKept, useKeptScroll, usePhone } from "./ui.tsx";

const STATES = [
	["todo", "todo"],
	["doing", "doing"],
	["review", "review"],
	["done", "taskDone"],
] as const;

// ---------- days ----------

/** Days are text such as 2026-12-31, so that they compare as they are. */
const dayOf = (date: Date) =>
	[date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
const dateOf = (day: string) => new Date(`${day}T12:00`);
const addDays = (day: string, n: number) => {
	const date = dateOf(day);
	date.setDate(date.getDate() + n);
	return dayOf(date);
};
/** Rounded, as a day can last 23 or 25 hours. */
const daysBetween = (from: string, to: string) =>
	Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000);
const today = () => dayOf(new Date());
/** 0 for Monday. */
const weekday = (day: string) => (dateOf(day).getDay() + 6) % 7;

const isLate = (task: Task) =>
	(task.state === "todo" || task.state === "doing") && task.due !== "" && task.due < today();

const byDue = (a: Task, b: Task) =>
	(a.due || "9999").localeCompare(b.due || "9999") || a.createdAt - b.createdAt || a.id - b.id;

// ---------- the tasks ----------

/** All tasks, asked for once. After that the server tells what changes. */
function useTasks(): Task[] | null {
	const { tasks } = useStore();
	useEffect(() => {
		if (!tasks) void attempt(async () => update({ tasks: await api<Task[]>("GET", "/tasks") }));
	}, [!tasks]);
	return tasks;
}

/** The docs and canvases that tasks can be about, to show their names. */
interface Links {
	docs: DocSummary[];
	mockups: Mockup[];
}

function useLinks(): Links {
	const { docsVersion, mockupsVersion } = useStore();
	const [links, setLinks] = useState<Links>({ docs: [], mockups: [] });
	useEffect(() => {
		let current = true;
		void attempt(async () => {
			const [docs, mockups] = await Promise.all([
				api<DocSummary[]>("GET", "/docs"),
				api<Mockup[]>("GET", "/mockups"),
			]);
			if (current) setLinks({ docs, mockups });
		});
		return () => {
			current = false;
		};
	}, [docsVersion, mockupsVersion]);
	return links;
}

const setState = (task: Task, state: Task["state"]) =>
	void (task.state !== state && attempt(() => saveTask({ state }, task.id)));

/** My open tasks, beside what waits for me. */
export function MyTasks() {
	const { boot } = useStore();
	const mine = (useTasks() ?? [])
		.filter((task) => {
			// What my AIs finished is mine to check.
			const ofMine = task.state === "review";
			return (
				task.state !== "done" &&
				task.memberIds.some((id) => id === boot?.me.id || (ofMine && memberById(id)?.ownerId === boot?.me.id))
			);
		})
		.sort(byDue);
	if (mine.length === 0) return null;
	return (
		<section className="working" aria-label={t("yourTasks")}>
			<header className="row">
				<h2 className="grow">{t("yourTasks")}</h2>
				<Link href={projectPath("/tasks")}>{t("seeAll")}</Link>
			</header>
			<ul>
				{mine.slice(0, 5).map((task) => (
					<li key={task.id}>
						<Check task={task} />
						<Link className="grow my-task" href={projectPath(`/tasks?id=${task.id}`)}>
							<span className="strong clamp">{task.title}</span>
							{task.due && <Due task={task} />}
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}

/** The circle in front of a task: empty, half full or checked. Pressing it marks the task as done, or not. */
function Check({ task }: { task: Task }) {
	const done = task.state === "done";
	const label = t(done ? "markTodo" : "markDone");
	return (
		<button
			type="button"
			className={`square check-task ${task.state}`}
			aria-label={`${label} · ${task.title}`}
			title={label}
			onClick={() => setState(task, done ? "todo" : "done")}
		>
			{done && <Icon name="check" />}
			{task.state === "review" && <Icon name="eye" />}
		</button>
	);
}

function Due({ task }: { task: Task }) {
	const text = task.due === today() ? t("today") : shortDay(task.due);
	return (
		<span className={`due ${isLate(task) ? "late" : ""}`}>
			<Icon name="calendar" />
			<time dateTime={task.due}>{text}</time>
		</span>
	);
}

function Who({ task }: { task: Task }) {
	const members = task.memberIds.map((id) => memberById(id)).filter((m) => m !== undefined);
	return (
		<span className="who" title={members.map((m) => m.name).join(", ")}>
			{members.slice(0, 3).map((member) => (
				<Avatar key={member.id} member={member} size="small" />
			))}
			{members.length > 3 && <span className="muted">+{members.length - 3}</span>}
			<span className="sr-only">{members.map((m) => m.name).join(", ")}</span>
		</span>
	);
}

type View = "list" | "board" | "plan";
type Only = "all" | "mine" | "agents" | "dated";
const VIEWS = [
	["list", "list", "asList"],
	["board", "board", "asBoard"],
	["plan", "timeline", "asPlan"],
] as const;

export function TasksView() {
	const { boot } = useStore();
	const tasks = useTasks();
	const phone = usePhone();
	const router = useRouter();
	const id = useId();
	const list = useKeptScroll("tasks", tasks !== null);
	const [view, setView] = useKept<View>("tasks view", "list");
	const [only, setOnly] = useKept<Only>("tasks only", "all");
	const [editing, setEditing] = useState<Partial<Task> | null>(null);
	const links = useLinks();
	const me = boot?.me.id;

	const mine = (task: Task, wanted: Only) =>
		wanted === "all" ||
		(wanted === "dated" && Boolean(task.start || task.due)) ||
		task.memberIds.some((one) =>
			wanted === "mine" ? one === me : wanted === "agents" && memberById(one)?.ownerId === me,
		);
	const shown = tasks?.filter((task) => mine(task, only)) ?? [];
	const open = shown.filter((task) => task.state !== "done").sort(byDue);
	const done = shown.filter((task) => task.state === "done").sort((a, b) => b.updatedAt - a.updatedAt);
	// A link to a task opens it over the list.
	const shownTask = editing ?? tasks?.find((task) => task.id === id);
	const add = () => setEditing(only === "mine" && me ? { memberIds: [me] } : {});
	const close = () => {
		setEditing(null);
		if (id) router.replace(projectPath("/tasks"), { scroll: false });
	};
	const views = (
		<div className="segmented views" role="group" aria-label={t("taskView")}>
			{VIEWS.map(([name, icon, text]) => (
				<button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}>
					<Icon name={icon} />
					{t(text)}
				</button>
			))}
		</div>
	);

	return (
		<div className="page">
			{phone ? (
				<FirstTop title={t("tasks")}>
					<AddToTop label={t("newTask")} onClick={add} />
				</FirstTop>
			) : (
				<header className="page-head tasks-head">
					<h1>{t("tasks")}</h1>
					<div className="grow">{views}</div>
					<button type="button" className="primary" onClick={add}>
						<Icon name="plus" />
						{t("newTask")}
					</button>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className={`tasks as-${view}`}>
					{phone && views}
					{(tasks?.length ?? 0) > 0 && (
						<div className="filters" role="group" aria-label={t("filter")}>
							{(
								[
									["all", "allTasks"],
									["mine", "myTasks"],
									["agents", "aiTasks"],
									["dated", "withDate"],
								] as const
							).map(([name, text]) => (
								<button key={name} type="button" aria-pressed={only === name} onClick={() => setOnly(name)}>
									{t(text)}
								</button>
							))}
						</div>
					)}
					{tasks?.length === 0 && (
						<Empty icon="task" title={t("noTasks")} hint={t("noTasksHint")}>
							<button type="button" className="primary" onClick={add}>
								{t("newTask")}
							</button>
						</Empty>
					)}
					{(tasks?.length ?? 0) > 0 && shown.length === 0 && view === "list" && (
						<Empty title={t("noTasksHere")} />
					)}
					{(tasks?.length ?? 0) > 0 && view === "list" && (
						<List tasks={[...open, ...done]} links={links} onPick={setEditing} />
					)}
					{(tasks?.length ?? 0) > 0 && view === "board" && (
						<Board tasks={[...open, ...done]} links={links} onPick={setEditing} />
					)}
					{(tasks?.length ?? 0) > 0 && view === "plan" && (
						<Plan tasks={[...open, ...done]} links={links} onPick={setEditing} />
					)}
				</div>
			</div>
			{shownTask && <TaskForm key={shownTask.id} task={shownTask} links={links} onClose={close} />}
		</div>
	);
}

// ---------- the list ----------

interface ViewProps {
	/** What is left to do, the most urgent first, then what is done, the latest first. */
	tasks: Task[];
	links: Links;
	onPick: (task: Task) => void;
}

function List({ tasks, links, onPick }: ViewProps) {
	const lines = (some: Task[]) => (
		<ul>
			{some.map((task) => (
				<li key={task.id} className={`task-line ${task.state}`}>
					<Check task={task} />
					<button type="button" className="line" onClick={() => onPick(task)}>
						<span className="grow">
							<span className="line-name wrap">{task.title}</span>
							<Facts task={task} links={links} />
						</span>
						<Who task={task} />
					</button>
				</li>
			))}
		</ul>
	);
	const done = tasks.filter((task) => task.state === "done");
	return (
		<>
			{(["review", "doing", "todo"] as const).map((state) => {
				const here = tasks.filter((task) => task.state === state);
				return (
					here.length > 0 && (
						<section key={state} aria-label={t(state)}>
							<h2>{t(state)}</h2>
							{lines(here)}
						</section>
					)
				);
			})}
			{done.length > 0 && (
				<details>
					<summary>
						{t("finished")} <span className="muted">{done.length}</span>
						<Icon name="chevron" />
					</summary>
					{lines(done)}
				</details>
			)}
		</>
	);
}

/** When a task is due and what it is about, if anything. */
function Facts({ task, links }: { task: Task; links: Links }) {
	const doc = task.docId && links.docs.find(({ id }) => id === task.docId);
	const mockup = task.mockupId && links.mockups.find(({ id }) => id === task.mockupId);
	if (!task.due && !doc && !mockup) return null;
	return (
		<span className="facts">
			{doc && (
				<span>
					<Icon name="doc" />
					<span>{doc.title}</span>
				</span>
			)}
			{mockup && (
				<span>
					<Icon name="mockup" />
					<span>{mockup.title}</span>
				</span>
			)}
			{task.due && <Due task={task} />}
		</span>
	);
}

// ---------- the columns ----------

function Board({ tasks, links, onPick }: ViewProps) {
	const [over, setOver] = useState<Task["state"] | null>(null);
	const drop = (state: Task["state"]) => (event: DragEvent) => {
		event.preventDefault();
		setOver(null);
		const task = tasks.find((one) => String(one.id) === event.dataTransfer.getData("text/task"));
		if (task) setState(task, state);
	};
	return (
		<div className="board">
			{STATES.map(([state, text]) => {
				const here = tasks.filter((task) => task.state === state);
				return (
					<section
						key={state}
						aria-label={t(text)}
						className={over === state ? "over" : ""}
						onDragOver={(event) => {
							if (!event.dataTransfer.types.includes("text/task")) return;
							event.preventDefault();
							setOver(state);
						}}
						onDragLeave={(event) =>
							!event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(null)
						}
						onDrop={drop(state)}
					>
						<h2>
							{t(text)} <span className="muted">{here.length}</span>
						</h2>
						<ul>
							{here.map((task) => (
								<li key={task.id}>
									<button
										type="button"
										className="task-card"
										draggable
										onDragStart={(event) => {
											event.dataTransfer.setData("text/task", String(task.id));
											event.dataTransfer.effectAllowed = "move";
										}}
										onDragEnd={() => setOver(null)}
										onClick={() => onPick(task)}
									>
										<span className="strong">{task.title}</span>
										<span className="task-foot">
											<span className="grow">
												<Facts task={task} links={links} />
											</span>
											<Who task={task} />
										</span>
									</button>
								</li>
							))}
						</ul>
					</section>
				);
			})}
		</div>
	);
}

// ---------- the planning ----------

/** A week on a phone and two on a wide screen, with a line for each task. */
function Plan({ tasks, onPick }: ViewProps) {
	const phone = usePhone();
	const [away, setAway] = useState(0);
	const now = today();
	const count = phone ? 7 : 14;
	const start = addDays(now, away * 7 - weekday(now));
	const end = addDays(start, count - 1);
	const days = Array.from({ length: count }, (_, i) => addDays(start, i));
	const dated = tasks
		.map((task) => ({ task, from: task.start || task.due, to: task.due || task.start }))
		.filter(({ from, to }) => from && from <= end && to >= start)
		.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
	const undated = tasks.filter((task) => task.state !== "done" && !task.start && !task.due);
	const part = (options: Intl.DateTimeFormatOptions, day: string) =>
		new Intl.DateTimeFormat(document.documentElement.lang, options).format(dateOf(day));

	return (
		<>
			<div className="plan-top">
				<h2 className="grow">
					{t("twoWeeks", {
						from: part({ day: "numeric", month: "long" }, start),
						to: part({ day: "numeric", month: "long" }, end),
					})}
				</h2>
				{away !== 0 && (
					<button type="button" className="quiet" onClick={() => setAway(0)}>
						{t("backToToday")}
					</button>
				)}
				<button
					type="button"
					className="quiet square"
					aria-label={t("before")}
					onClick={() => setAway(away - 1)}
				>
					<Icon name="back" />
				</button>
				<button
					type="button"
					className="quiet square"
					aria-label={t("after")}
					onClick={() => setAway(away + 1)}
				>
					<Icon name="next" />
				</button>
			</div>
			<div className="plan" style={{ "--days": count } as CSSProperties}>
				<div className="plan-days" aria-hidden="true">
					{days.map((day) => (
						<span key={day} className={`${day === now ? "now" : ""} ${weekday(day) > 4 ? "weekend" : ""}`}>
							{part({ weekday: "short" }, day)}
							<strong>{part({ day: "numeric" }, day)}</strong>
						</span>
					))}
				</div>
				{dated.length === 0 && <p className="hint plan-empty">{t("planEmpty")}</p>}
				<ul>
					{dated.map(({ task, from, to }) => {
						const first = Math.max(0, daysBetween(start, from));
						const last = Math.min(count - 1, daysBetween(start, to));
						const when = from === to ? shortDay(to) : `${shortDay(from)} - ${shortDay(to)}`;
						return (
							<li
								key={task.id}
								// On a phone the name is over the bar, on the side where it has room.
								className={first > count / 2 ? "at-end" : ""}
								style={{ "--from": first, "--to": count - 1 - last } as CSSProperties}
							>
								{!phone && <Check task={task} />}
								<button
									type="button"
									className="plan-task"
									title={when}
									aria-label={`${task.title}, ${when}`}
									onClick={() => onPick(task)}
								>
									<span className="plan-name">
										<span className="clamp one">{task.title}</span>
										<Who task={task} />
									</span>
									<span className="plan-row">
										<span
											className={`bar ${task.state} ${isLate(task) ? "late" : ""} ${from < start ? "began" : ""} ${to > end ? "goes-on" : ""}`}
										/>
									</span>
								</button>
							</li>
						);
					})}
				</ul>
				{now >= start && now <= end && (
					<span className="plan-now" style={{ "--from": daysBetween(start, now) } as CSSProperties} />
				)}
			</div>
			{undated.length > 0 && (
				<section aria-label={t("noDate")}>
					<h2>{t("noDate")}</h2>
					<ul className="undated">
						{undated.map((task) => (
							<li key={task.id} className="task-line">
								<Check task={task} />
								<button type="button" className="line" onClick={() => onPick(task)}>
									<span className="grow line-name wrap">{task.title}</span>
									<Who task={task} />
								</button>
							</li>
						))}
					</ul>
				</section>
			)}
		</>
	);
}

// ---------- one task ----------

/** Adds a task, or changes the one that has an ID. */
function TaskForm(props: { task: Partial<Task>; links: Links; onClose: () => void }) {
	const { task, onClose } = props;
	const { docs, mockups } = props.links;
	const { boot } = useStore();
	// As it was when the form opened: someone else can change the task meanwhile.
	const [before] = useState(() => draftOfTask(task));
	const [draft, setDraft] = useState(before);
	const { title, body, state, memberIds, start, due, about } = draft;
	const set = (change: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...change }));
	const [writing, setWriting] = useState(!before.body);
	const me = boot?.me.id;
	const rank = (m: Member) => (m.id === me ? 0 : m.ownerId === me ? 1 : m.kind === "human" ? 2 : 3);
	const members = (boot?.members ?? [])
		.filter((m) => !m.removed || memberIds.includes(m.id))
		.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
	const [kind, linked] = about.split(" ");
	// One that is archived is not in the lists, and must not be lost.
	const isListed =
		!about ||
		(kind === "doc"
			? docs.some((d) => d.id === Number(linked))
			: mockups.some((m) => m.id === Number(linked)));

	const settle = async (state: Task["state"]) => {
		if (await attempt(() => saveTask({ ...taskChanges(before, draft), state }, task.id))) onClose();
	};

	return (
		<Dialog title={t(task.id ? "editTask" : "newTask")} className="task-form" onClose={onClose}>
			{task.state === "review" && task.id && (
				<div className="note review">
					<p className="grow">{t("reviewHint")}</p>
					<button type="button" className="primary" onClick={() => settle("done")}>
						<Icon name="check" />
						{t("approveTask")}
					</button>
					<button type="button" onClick={() => settle("doing")}>
						{t("redoTask")}
					</button>
				</div>
			)}
			<Form
				submit={task.id ? "save" : "add"}
				onCancel={onClose}
				action={async () => {
					// A new task can start with someone on it, which is not a change.
					const changes = taskChanges(task.id ? before : draftOfTask({}), draft);
					if (!task.id || Object.keys(changes).length > 0) await saveTask(changes, task.id);
					onClose();
				}}
			>
				<Field
					label="taskTitle"
					name="title"
					value={title}
					onInput={(title) => set({ title })}
					maxLength={LIMITS.title}
					autoFocus={!task.id}
				/>
				<div className="field">
					<span className="label" id="task-state">
						{t("taskState")}
					</span>
					<div className="segmented states" role="group" aria-labelledby="task-state">
						{STATES.map(([value, text]) => (
							<button
								key={value}
								type="button"
								aria-pressed={state === value}
								onClick={() => set({ state: value })}
							>
								{t(text)}
							</button>
						))}
					</div>
				</div>
				<div className="field">
					<span className="label">{t("taskFor")}</span>
					<div className="people-picker">
						{members.map((member) => (
							<button
								key={member.id}
								type="button"
								aria-pressed={memberIds.includes(member.id)}
								onClick={() =>
									set({
										memberIds: memberIds.includes(member.id)
											? memberIds.filter((one) => one !== member.id)
											: [...memberIds, member.id],
									})
								}
							>
								<Avatar member={member} size="small" />
								{member.name}
							</button>
						))}
					</div>
				</div>
				<div className="two-fields">
					<label className="field">
						<span className="label">{t("taskStart")}</span>
						<input
							type="date"
							value={start}
							max={due || "9999-12-31"}
							onChange={(event) => set({ start: event.currentTarget.value })}
						/>
					</label>
					<label className="field">
						<span className="label">{t("taskDue")}</span>
						<input
							type="date"
							value={due}
							min={start}
							max="9999-12-31"
							onChange={(event) => set({ due: event.currentTarget.value })}
						/>
					</label>
				</div>
				{writing ? (
					<label className="field">
						<span className="label">{t("taskDetails")}</span>
						<textarea
							rows={before.body ? 8 : 3}
							value={body}
							maxLength={LIMITS.message}
							autoFocus={before.body !== ""}
							onChange={(event) => set({ body: event.currentTarget.value })}
						/>
					</label>
				) : (
					<div className="field">
						<span className="label task-details">
							{t("taskDetails")}
							<button type="button" className="link" onClick={() => setWriting(true)}>
								{t("edit")}
							</button>
						</span>
						<Markdown source={body} />
					</div>
				)}
				<div className="field">
					<span className="label" id="task-about">
						{t("taskAbout")}
					</span>
					<div className="row nowrap">
						<select
							className="grow"
							aria-labelledby="task-about"
							value={about}
							onChange={(event) => set({ about: event.currentTarget.value })}
						>
							<option value="">{t("aboutNothing")}</option>
							{!isListed && <option value={about}>{about.replace(" ", ":")}</option>}
							{docs.length > 0 && (
								<optgroup label={t("docs")}>
									{docs.map((doc) => (
										<option key={doc.id} value={`doc ${doc.id}`}>
											{doc.title}
										</option>
									))}
								</optgroup>
							)}
							{mockups.length > 0 && (
								<optgroup label={t("mockups")}>
									{mockups.map((mockup) => (
										<option key={mockup.id} value={`mockup ${mockup.id}`}>
											{mockup.title}
										</option>
									))}
								</optgroup>
							)}
						</select>
						{about && (
							<Link
								className="button"
								href={projectPath(`/${kind === "doc" ? "docs" : "mockups"}?id=${linked}`)}
							>
								{t("see")}
							</Link>
						)}
					</div>
				</div>
			</Form>
			{task.id !== undefined && (
				<button
					type="button"
					className="link danger delete-task"
					onClick={async () => {
						if (!(await sure(t("deleteTaskConfirm"), t("deleteShort")))) return;
						if (await attempt(() => api("DELETE", `/tasks/${task.id}`))) onClose();
					}}
				>
					{t("deleteTask")}
				</button>
			)}
		</Dialog>
	);
}
