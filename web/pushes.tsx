"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LIMITS } from "../hub/src/shared.ts";
import type { Member, Push, PushSource, Room } from "../hub/src/shared.ts";
import { ago, fullDate, t } from "./i18n.ts";
import { projectPath, api, attempt, isLocal, nameOf, openDm, update, useStore } from "./store.ts";
import { Avatar, CopyBlock, Dialog, Empty, Field, Form } from "./ui.tsx";

const PAGE = 50;

export function PushesView() {
	const { boot, pushes } = useStore();
	const [connecting, setConnecting] = useState(false);
	const [asking, setAsking] = useState<Push | null>(null);
	const [more, setMore] = useState(false);

	const load = async (before?: number) => {
		const found = await api<Array<Push>>("GET", `/pushes${before ? `?before=${before}` : ""}`);
		setMore(found.length === PAGE);
		update({ pushes: before ? [...(pushes ?? []), ...found] : found });
	};
	useEffect(() => {
		if (!pushes) {
			void attempt(load);
		}
	}, [!pushes]);

	const disconnect = (source: PushSource) => {
		if (!confirm(t("disconnectConfirm", { repo: source.repo }))) {
			return;
		}
		void attempt(() => api("POST", `/sources/${source.id}/remove`));
	};
	const me = boot?.me;

	return (
		<div className="page">
			<header className="page-head row">
				<h1 className="grow">{t("pushes")}</h1>
				<button type="button" className="primary" onClick={() => setConnecting(true)}>
					{t("connectRepo")}
				</button>
			</header>
			<div className="scroll">
				<div className="column">
					{boot && boot.sources.length > 0 && (
						<section className="repos" aria-label={t("connectedRepos")}>
							{boot.sources.map((source) => (
								<span key={source.id} className="repo">
									{source.repo} <span className="muted">{nameOf(source.ownerId)}</span>{" "}
									{(source.ownerId === me?.id || me?.isAdmin) && (
										<button type="button" className="link muted" onClick={() => disconnect(source)}>
											{t("disconnect")}
										</button>
									)}
								</span>
							))}
						</section>
					)}
					{boot?.sources.map((source) => source.github && <GitHubSummary key={source.id} source={source} />)}
					{pushes?.length === 0 && !boot?.sources.some((source) => source.github) && (
						<Empty title={t("noPushes")} hint={t("noPushesHint")} />
					)}
					{pushes?.map((push) => (
						<article key={push.id} className="push">
							<header>
								<h2>
									{push.repo} <span className="branch">{push.branch}</span>
								</h2>
								<p className="muted">
									{push.pusher || nameOf(push.ownerId)},{" "}
									<time dateTime={new Date(push.createdAt).toISOString()} title={fullDate(push.createdAt)}>
										{ago(push.createdAt)}
									</time>
								</p>
							</header>
							<ul>
								{push.commits.map((commit) => (
									<li key={commit.sha}>
										<code>{commit.sha.slice(0, 7)}</code> {commit.message}
									</li>
								))}
							</ul>
							{push.total > push.commits.length && (
								<p className="muted">{t("moreCommits", { n: push.total - push.commits.length })}</p>
							)}
							<p className="push-actions">
								<button type="button" className="link" onClick={() => setAsking(push)}>
									{t("askSummary")}
								</button>
								{push.url && (
									<a href={push.url} target="_blank" rel="noopener noreferrer">
										{t("openCompare")}
									</a>
								)}
							</p>
						</article>
					))}
					{more && (
						<button
							type="button"
							className="quiet earlier"
							onClick={() => void attempt(() => load(pushes?.at(-1)?.id))}
						>
							{t("earlier")}
						</button>
					)}
				</div>
			</div>
			{connecting && <ConnectRepo onClose={() => setConnecting(false)} />}
			{asking && <AskSummary push={asking} onClose={() => setAsking(null)} />}
		</div>
	);
}

function GitHubSummary({ source }: { source: PushSource }) {
	const data = source.github!;
	const base = "https://github.com/" + source.repo;
	return (
		<article className="push">
			<header>
				<h2>
					{t("ghActivity")} ·{" "}
					<a href={base} target="_blank" rel="noopener noreferrer">
						{source.repo}
					</a>
				</h2>
				<time
					className="muted"
					dateTime={new Date(data.syncedAt).toISOString()}
					title={fullDate(data.syncedAt)}
				>
					{t("ghSync", { when: ago(data.syncedAt) })}
				</time>
			</header>
			{data.commits.length > 0 && (
				<ul>
					{data.commits.map((c) => (
						<li key={c.sha}>
							<a href={`${base}/commit/${c.sha}`} target="_blank" rel="noopener noreferrer">
								<code>{c.sha.slice(0, 7)}</code>
							</a>{" "}
							{c.message} <span className="muted">{c.author}</span>
						</li>
					))}
				</ul>
			)}
			{data.threads.length > 0 && (
				<>
					<h3>{t("ghThreads")}</h3>
					<ul>
						{data.threads.map((item) => (
							<li key={item.number}>
								<a href={`${base}/${item.kind}/${item.number}`} target="_blank" rel="noopener noreferrer">
									{item.kind === "pull" ? "PR" : "Issue"} #{item.number} · {item.title}
								</a>
							</li>
						))}
					</ul>
				</>
			)}
			{!data.commits.length && !data.threads.length && <p>{t("ghEmpty")}</p>}
		</article>
	);
}

function ConnectRepo({ onClose }: { onClose: () => void }) {
	const { boot } = useStore();
	const [repo, setRepo] = useState("");
	const [made, setMade] = useState<{ source: PushSource; secret: string } | null>(null);
	if (!made) {
		return (
			<Dialog title={t("connectRepo")} onClose={onClose}>
				<Form
					submit="connect"
					onCancel={onClose}
					action={async () => setMade(await api("POST", "/sources", { repo }))}
				>
					<Field
						label="repoName"
						hint="repoHint"
						name="repo"
						value={repo}
						onInput={setRepo}
						maxLength={LIMITS.title}
						autoFocus
					/>
				</Form>
			</Dialog>
		);
	}
	const url = `${location.origin}/hooks/${boot?.space.id}/${made.source.id}`;
	const commands = [
		`git config cowork.url ${url}`,
		`git config cowork.secret ${made.secret}`,
		'hook="$(git rev-parse --git-path hooks)/pre-push"',
		`[ -e "$hook" ] && echo "This repo already has a pre-push hook: $hook" || { curl -fsS ${location.origin}/push-hook.sh -o "$hook" && chmod +x "$hook"; }`,
	];
	return (
		<Dialog title={t("repoReady", { repo: made.source.repo })} onClose={onClose}>
			<p className="note">{t("repoSecretHint")}</p>
			<h3>GitHub CLI</h3>
			<p>{t("ghHint")}</p>
			<CopyBlock value={commands.slice(0, 2).join("\n")} />
			<CopyBlock value={'npm run github -- --sync --dir "path/to/repo"'} />
			<h3>{t("thisComputer")} · Git Bash</h3>
			<p>{t("thisComputerHint")}</p>
			<CopyBlock value={commands.join("\n")} />
			<h3>{t("github")}</h3>
			<p>{isLocal() ? t("githubLocal") : t("githubHint")}</p>
			{!isLocal() && (
				<>
					<CopyBlock label="Payload URL" value={url} />
					<CopyBlock label="Secret" value={made.secret} />
				</>
			)}
		</Dialog>
	);
}

/** Opens a chat with the chosen agent and the question ready to send. */
function AskSummary({ push, onClose }: { push: Push; onClose: () => void }) {
	const router = useRouter();
	const { boot, drafts } = useStore();
	const agents = boot?.members.filter((m) => m.kind === "agent" && !m.removed) ?? [];
	const choose = async (agent: Member) => {
		const room = await openDm(agent);
		drafts.set(room.id, t("summaryDraft", { id: push.id, repo: push.repo, branch: push.branch }));
		onClose();
		router.push(projectPath(`/room?id=${room.id}`));
	};
	return (
		<Dialog title={t("askSummary")} onClose={onClose}>
			<p>{agents.length > 0 ? t("askSummaryHint") : t("noAgents")}</p>
			<ul className="pick">
				{agents.map((agent) => (
					<li key={agent.id}>
						<button type="button" className="nav-item" onClick={() => void attempt(() => choose(agent))}>
							<Avatar member={agent} small />
							<span className="grow">{agent.name}</span>
							<span className="muted">
								{agent.ownerId === boot?.me.id
									? t("yourAgent")
									: t("agentOf", { owner: nameOf(agent.ownerId) })}
							</span>
						</button>
					</li>
				))}
			</ul>
		</Dialog>
	);
}
