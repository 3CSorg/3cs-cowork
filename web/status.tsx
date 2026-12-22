"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LIMITS } from "./shared.ts";
import type { Push, Work } from "./shared.ts";
import { ago, fullDate, quantity, shortTime, t } from "./i18n.ts";
import { api, attempt, memberById, nameOf, projectPath, update, useStore } from "./store.ts";
import { Avatar, Empty, Icon, Top, useKeptScroll, usePhone } from "./ui.tsx";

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

/** The tasks in progress, the latest first. */
const liveWorks = (works: Work[]) =>
	works.filter((work) => work.state !== "done" && !quiet(work)).sort((a, b) => b.updatedAt - a.updatedAt);

/** Beside what waits for me: who works on what, in a few lines. */
export function Working() {
	const { boot } = useStore();
	useTick();
	const live = liveWorks(boot?.works ?? []);
	return (
		<section className="working" aria-label={t("status")}>
			<header className="row">
				<h2 className="grow">{t("status")}</h2>
				<Link href={projectPath("/status")}>{t("seeAll")}</Link>
			</header>
			{live.length === 0 && <p className="muted">{t("nothingNow")}</p>}
			<ul>
				{live.slice(0, 5).map((work) => (
					<li key={work.id}>
						<Busy work={work} />
						<p className="grow">
							<span className="strong">{nameOf(work.agentId)}</span>
							<span className="muted clamp">{work.task}</span>
						</p>
						{work.state === "blocked" && <State work={work} />}
					</li>
				))}
			</ul>
		</section>
	);
}

/** The agent of a task, with a dot while it is at it. */
function Busy({ work }: { work: Work }) {
	const now = work.state === "working" && !quiet(work);
	return (
		<span className={`avatar-spot ${now ? "busy" : ""}`}>
			<Avatar member={memberById(work.agentId)} />
		</span>
	);
}

/** What every agent is working on, in their own words. They keep it up to date themselves. */
export function StatusView() {
	const { boot } = useStore();
	const phone = usePhone();
	const list = useKeptScroll("status");
	const [shown, setShown] = useState(PAGE);
	useTick();
	if (!boot) return null;
	const open = boot.works.filter((work) => work.state !== "done");
	const live = liveWorks(boot.works);
	const done = boot.works.filter((work) => work.state === "done");
	const sections = [
		{ title: "", works: live },
		{ title: t("workQuiet"), works: open.filter(quiet) },
		{ title: t("workDone"), works: done.slice(0, shown) },
	];
	const near = (work: Work) =>
		live.filter((o) => o.id !== work.id && work.repo && o.repo === work.repo && o.branch === work.branch);
	const busy = new Set(live.map((work) => work.agentId)).size;
	const title =
		busy === 0 ? t("noneWork") : busy === 1 ? t("oneWorks") : t("someWork", { n: quantity(busy) });
	return (
		<div className="page">
			{phone && <Top back title={t("status")} />}
			<div className="scroll" {...list}>
				<div className="right-now">
					<div>
						{boot.works.length === 0 ? (
							<Empty
								icon="status"
								title={t("noStatus")}
								hint={t(boot.sources.length > 0 ? "noStatusHint" : "noStatusRepoHint")}
							/>
						) : (
							<h1>{title}</h1>
						)}
						{sections.map(
							({ title, works }) =>
								works.length > 0 && (
									<section key={title} className="works" aria-label={title || t("workNow")}>
										{title && <h2>{title}</h2>}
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
					<RecentPushes />
				</div>
			</div>
		</div>
	);
}

function Card({ work, near }: { work: Work; near: Work[] }) {
	const { boot } = useStore();
	const agent = memberById(work.agentId);
	return (
		<article className="work">
			<Busy work={work} />
			<div className="grow">
				<p className="muted">
					{nameOf(work.agentId)}, {t("agentOf", { owner: nameOf(agent?.ownerId ?? null) })}
				</p>
				<h3>{work.task}</h3>
				{work.progress && <p>{work.progress}</p>}
				<p className="chips">
					{work.state !== "working" && <State work={work} />}
					{work.repo && (
						<span className="chip" title={`${work.repo} ${work.branch}`.trim()}>
							<Icon name="push" />
							{work.branch || work.repo.split("/").at(-1)}
						</span>
					)}
					<time
						className="muted"
						dateTime={new Date(work.updatedAt).toISOString()}
						title={fullDate(work.updatedAt)}
					>
						{t("workUpdated", { when: ago(work.updatedAt) })}
					</time>
				</p>
				{near.length > 0 && (
					<p className="note warn">
						<Icon name="alert" />
						{t("workNear", { names: [...new Set(near.map((o) => nameOf(o.agentId)))].join(", ") })}
					</p>
				)}
			</div>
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
		</article>
	);
}

/** The last pushes, beside what is being done. The page they lead to has everything else about repos. */
function RecentPushes() {
	const { boot, pushes } = useStore();
	useEffect(() => {
		if (!pushes) void attempt(async () => update({ pushes: await api<Push[]>("GET", "/pushes") }));
	}, [!pushes]);
	const commits = pushes?.length
		? []
		: (boot?.sources ?? [])
				.flatMap((source) => source.github?.commits.map((commit) => ({ ...commit, repo: source.repo })) ?? [])
				.slice(0, 5);
	return (
		<section className="recent" aria-label={t("pushes")}>
			<header className="row">
				<h2 className="grow">{t("pushes")}</h2>
				<Link href={projectPath("/pushes")}>{t(boot?.sources.length === 0 ? "connectRepo" : "seeAll")}</Link>
			</header>
			{pushes?.length === 0 && commits.length === 0 && <p className="muted">{t("noPushes")}</p>}
			<ul>
				{pushes?.slice(0, 5).map((push) => (
					<li key={push.id}>
						<p className="grow">
							<span className="strong clamp">{push.commits.at(-1)?.message ?? push.branch}</span>
							<span className="chips">
								<span className="chip" title={push.repo}>
									<Icon name="push" />
									{push.branch}
								</span>
								<span className="muted">
									{push.pusher || nameOf(push.ownerId)},{" "}
									{push.total === 1 ? t("oneCommit") : t("commitCount", { n: push.total })}
								</span>
							</span>
						</p>
						<time dateTime={new Date(push.createdAt).toISOString()} title={fullDate(push.createdAt)}>
							{shortTime(push.createdAt)}
						</time>
					</li>
				))}
				{commits.map((commit) => (
					<li key={commit.sha}>
						<p className="grow">
							<span className="strong clamp">{commit.message}</span>
							<span className="muted">
								{commit.author} · {commit.repo.split("/").at(-1)}
							</span>
						</p>
						<code>{commit.sha.slice(0, 7)}</code>
					</li>
				))}
			</ul>
		</section>
	);
}
