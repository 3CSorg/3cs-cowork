"use client";

import { useEffect, useState } from "react";
import { LIMITS } from "./shared.ts";
import type { Work } from "./shared.ts";
import { ago, fullDate, t } from "./i18n.ts";
import { api, attempt, memberById, nameOf, useStore } from "./store.ts";
import { Avatar, Empty, Icon, Top, toneOf, useKeptScroll, usePhone } from "./ui.tsx";

/** Agents seldom say that they were closed, so a task nobody updates stops counting as in progress. */
export const quiet = (work: Work) => Date.now() - work.updatedAt > LIMITS.workQuietMs;

const PAGE = 10;

const STATES = {
	now: ["status", "workNow"],
	blocked: ["blocked", "workBlocked"],
	quiet: ["moon", "workQuiet"],
	done: ["check", "workFinished"],
} as const;

/** The state of a task, in its color. `small` leaves out the words, except for what needs someone. */
export function State({ work, small = false }: { work: Work; small?: boolean }) {
	const state =
		work.state === "done" ? "done" : work.state === "blocked" ? "blocked" : quiet(work) ? "quiet" : "now";
	const [icon, label] = STATES[state];
	const bare = small && state !== "blocked";
	return (
		<span className={`work-state ${state} ${bare ? "bare" : ""}`} title={bare ? t(label) : undefined}>
			<Icon name={icon} />
			<span className={bare ? "sr-only" : ""}>{t(label)}</span>
		</span>
	);
}

/** Draws again now and then, for tasks to go quiet and times to move on with no event. */
export function useTick(): void {
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => tick((n) => n + 1), 30_000);
		return () => clearInterval(timer);
	}, []);
}

/** What every agent is working on, in their own words. They keep it up to date themselves. */
export function StatusView() {
	const { boot } = useStore();
	const list = useKeptScroll("status");
	const [shown, setShown] = useState(PAGE);
	useTick();
	if (!boot) return null;
	const open = boot.works.filter((work) => work.state !== "done");
	const live = open.filter((work) => !quiet(work));
	const done = boot.works.filter((work) => work.state === "done");
	const sections = [
		{ title: t("workNow"), works: live },
		{ title: t("workQuiet"), works: open.filter(quiet) },
		{ title: t("workDone"), works: done.slice(0, shown) },
	];
	const near = (work: Work) =>
		live.filter((o) => o.id !== work.id && work.repo && o.repo === work.repo && o.branch === work.branch);
	return (
		<div className="page">
			{usePhone() ? (
				<Top back title={t("status")} />
			) : (
				<header className="page-head">
					<h1>{t("status")}</h1>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className="column waiting">
					{boot.works.length === 0 && (
						<Empty
							icon="status"
							title={t("noStatus")}
							hint={t(boot.sources.length > 0 ? "noStatusHint" : "noStatusRepoHint")}
						/>
					)}
					{sections.map(
						({ title, works }) =>
							works.length > 0 && (
								<section key={title} aria-label={title}>
									<h2>{title}</h2>
									{works.map((work) => (
										<Card key={work.id} work={work} near={live.includes(work) ? near(work) : []} />
									))}
								</section>
							),
					)}
					{done.length > shown && (
						<button type="button" className="quiet earlier" onClick={() => setShown(shown + PAGE)}>
							{t("showMore")}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

function Card({ work, near }: { work: Work; near: Work[] }) {
	const { boot } = useStore();
	const agent = memberById(work.agentId);
	return (
		<article className="card work">
			<header className="row">
				<Avatar member={agent} size="small" />
				<p className="grow">
					<span className={`strong ${toneOf(agent)}`}>{nameOf(work.agentId)}</span>{" "}
					<span className="muted">{t("agentOf", { owner: nameOf(agent?.ownerId ?? null) })}</span>
				</p>
				<State work={work} />
				{agent?.ownerId === boot?.me.id && (
					<button
						type="button"
						className="quiet square"
						aria-label={t("removeStatus")}
						title={t("removeStatus")}
						onClick={() => void attempt(() => api("DELETE", `/works/${work.id}`))}
					>
						<Icon name="close" />
					</button>
				)}
			</header>
			<p className="work-task">{work.task}</p>
			{work.progress && <p>{work.progress}</p>}
			<p className="muted">
				{work.repo && (
					<>
						{work.repo} {work.branch && <span className="branch">{work.branch}</span>}
						{" · "}
					</>
				)}
				<time dateTime={new Date(work.updatedAt).toISOString()} title={fullDate(work.updatedAt)}>
					{t("workUpdated", { when: ago(work.updatedAt) })}
				</time>
			</p>
			{near.length > 0 && (
				<p className="hint">
					{t("workNear", { names: [...new Set(near.map((o) => nameOf(o.agentId)))].join(", ") })}
				</p>
			)}
		</article>
	);
}
