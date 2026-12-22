"use client";

import { useEffect, useState } from "react";
import { LIMITS } from "./shared.ts";
import type { Commit, Push, PushSource } from "./shared.ts";
import { ago, errorText, fullDate, t } from "./i18n.ts";
import { api, attempt, isLocal, nameOf, projectPath, showToast, update, useStore } from "./store.ts";
import { PickAgent } from "./dialogs.tsx";
import {
	BackTo,
	CopyBlock,
	Dialog,
	Empty,
	Field,
	Form,
	Icon,
	Top,
	useKeptScroll,
	usePhone,
	sure,
} from "./ui.tsx";

const PAGE = LIMITS.pushPage;
/** Commits shown at first. The others are one click away. */
const FIRST = 5;

export function PushesView() {
	const { boot, pushes } = useStore();
	const list = useKeptScroll("pushes", pushes !== null);
	const [connecting, setConnecting] = useState(false);
	const [asking, setAsking] = useState<Push | null>(null);
	// Another screen may have loaded the first page already.
	const [more, setMore] = useState((pushes?.length ?? 0) >= PAGE);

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

	useEffect(() => {
		// Back from GitHub.
		const result = new URLSearchParams(location.search).get("github");
		if (!result) return;
		history.replaceState(null, "", projectPath("/pushes"));
		if (result === "repos") setConnecting(true);
		else showToast(errorText("github_failed"));
	}, []);

	const disconnect = async (source: PushSource) => {
		if (!(await sure(t("disconnectConfirm", { repo: source.repo }), t("disconnect")))) {
			return;
		}
		void attempt(() => api("POST", `/sources/${source.id}/remove`));
	};
	const me = boot?.me;

	return (
		<div className="page">
			{usePhone() ? (
				<Top back title={t("pushes")}>
					{/* With no repo yet, the empty page has the button. */}
					{boot && boot.sources.length > 0 && (
						<button
							type="button"
							className="quiet square"
							aria-label={t("connectRepo")}
							onClick={() => setConnecting(true)}
						>
							<Icon name="plus" />
						</button>
					)}
				</Top>
			) : (
				<header className="page-head row">
					<BackTo to="/status" title={t("status")} />
					<h1 className="grow">{t("pushes")}</h1>
					<button type="button" className="primary" onClick={() => setConnecting(true)}>
						{t("connectRepo")}
					</button>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className="column">
					{boot && boot.sources.length > 0 && (
						<section className="repos" aria-label={t("connectedRepos")}>
							{boot.sources.map((source) => (
								<span key={source.id} className="repo">
									{source.repo} <span className="muted">{nameOf(source.ownerId)}</span>{" "}
									{(source.ownerId === me?.id || me?.isAdmin) && (
										<button type="button" className="link muted" onClick={() => void disconnect(source)}>
											{t("disconnect")}
										</button>
									)}
								</span>
							))}
						</section>
					)}
					{boot?.sources.map((source) => source.github && <GitHubSummary key={source.id} source={source} />)}
					{pushes?.length === 0 && !boot?.sources.some((source) => source.github) && (
						<Empty icon="push" title={t("noPushes")} hint={t("noPushesHint")}>
							{boot?.sources.length === 0 && (
								<button type="button" className="primary" onClick={() => setConnecting(true)}>
									{t("connectRepo")}
								</button>
							)}
						</Empty>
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
							<Commits
								commits={push.commits}
								older={push.total - push.commits.length}
								base={
									push.url?.startsWith("https://github.com/") ? `https://github.com/${push.repo}` : undefined
								}
								by={push.pusher}
							/>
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
							{t("earlierPushes")}
						</button>
					)}
				</div>
			</div>
			{connecting && <ConnectRepo onClose={() => setConnecting(false)} />}
			{asking && <AskSummary push={asking} onClose={() => setAsking(null)} />}
		</div>
	);
}

/** Commits as a timeline, newest first. */
function Commits(props: {
	commits: Commit[];
	/** How many more the push had than were kept. */
	older?: number;
	/** The repo's page on GitHub, if it has one. */
	base?: string;
	/** Already named above the list, so not repeated on each commit. */
	by?: string;
}) {
	const [all, setAll] = useState(false);
	const { commits, older = 0, base, by } = props;
	const shown = all ? commits : commits.slice(0, FIRST);
	const hidden = commits.length - shown.length;
	return (
		<>
			<ul className="commits">
				{shown.map((commit) => {
					const sha = <code>{commit.sha.slice(0, 7)}</code>;
					return (
						<li key={commit.sha}>
							<span className="grow">
								{commit.message}
								{commit.author && commit.author !== by && <small className="muted">{commit.author}</small>}
							</span>
							{base ? (
								<a href={`${base}/commit/${commit.sha}`} target="_blank" rel="noopener noreferrer">
									{sha}
								</a>
							) : (
								sha
							)}
						</li>
					);
				})}
			</ul>
			{hidden > 0 && (
				<button type="button" className="link more-commits" onClick={() => setAll(true)}>
					{t("showMore")} ({hidden})
				</button>
			)}
			{hidden === 0 && older > 0 && <p className="muted more-commits">{t("moreCommits", { n: older })}</p>}
		</>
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
				<span className="muted">
					<time dateTime={new Date(data.syncedAt).toISOString()} title={fullDate(data.syncedAt)}>
						{t("ghSync", { when: ago(data.syncedAt) })}
					</time>
					{/* GitHub cannot tell an app on this computer that something changed. */}
					{source.linked && isLocal() && (
						<>
							{" · "}
							<button
								type="button"
								className="link"
								onClick={() => void attempt(() => api("POST", `/sources/${source.id}/refresh`))}
							>
								{t("refresh")}
							</button>
						</>
					)}
				</span>
			</header>
			{data.commits.length > 0 && <Commits commits={data.commits} base={base} />}
			{data.threads.length > 0 && (
				<>
					<h3>{t("ghThreads")}</h3>
					<ul className="threads">
						{data.threads.map((item) => (
							<li key={item.number}>
								<a
									className="grow"
									href={`${base}/${item.kind}/${item.number}`}
									target="_blank"
									rel="noopener noreferrer"
								>
									{item.title}
								</a>
								<span className="muted">
									{item.kind === "pull" ? "PR" : "Issue"} #{item.number}
								</span>
							</li>
						))}
					</ul>
				</>
			)}
			{!data.commits.length && !data.threads.length && <p>{t("ghEmpty")}</p>}
		</article>
	);
}

interface GitHubState {
	/** Whether this server has its GitHub App, which has to be created once. */
	ready: boolean;
	/** Null until I sign in on GitHub. */
	repos: { id: number; name: string; private: boolean }[] | null;
}

function ConnectRepo({ onClose }: { onClose: () => void }) {
	const [github, setGitHub] = useState<GitHubState | null>(null);
	const [byHand, setByHand] = useState(false);
	useEffect(() => {
		void attempt(async () => setGitHub(await api("GET", "/github"))).then((worked) => worked || onClose());
	}, []);
	if (byHand) return <ConnectByHand onClose={onClose} />;
	return (
		<Dialog key={github ? "ready" : "loading"} title={t("connectRepo")} onClose={onClose}>
			{!github && <p className="muted">{t("loading")}</p>}
			{github && !github.ready && <SetUpGitHub />}
			{github?.ready && !github.repos && (
				<>
					<p>{t("githubIntro")}</p>
					<a className="button primary big" href={projectPath("/api/github/start")}>
						<GitHubMark />
						{t("continueGitHub")}
					</a>
				</>
			)}
			{github?.repos && <PickRepo repos={github.repos} />}
			{github && (
				<p className="by-hand">
					<button type="button" className="link muted" onClick={() => setByHand(true)}>
						{t("withoutGitHub")}
					</button>
				</p>
			)}
		</Dialog>
	);
}

/** GitHub creates the app from a description the server writes. It only takes a form sent from the browser. */
function SetUpGitHub() {
	const { boot } = useStore();
	const [busy, setBusy] = useState(false);
	const submit = async () => {
		const { url, manifest } = await api<{ url: string; manifest: string }>("POST", "/github/setup");
		const form = Object.assign(document.createElement("form"), { method: "post", action: url });
		form.append(
			Object.assign(document.createElement("input"), { type: "hidden", name: "manifest", value: manifest }),
		);
		document.body.append(form);
		form.submit();
	};
	if (!boot?.me.isAdmin) {
		const admin = boot?.members.find((member) => member.isAdmin && !member.removed);
		return <p>{t("githubAskAdmin", { name: admin?.name ?? "?" })}</p>;
	}
	return (
		<>
			<p>{t("githubIntro")}</p>
			<button
				type="button"
				className="button primary big wide"
				disabled={busy}
				onClick={() => {
					setBusy(true);
					void attempt(submit).then((worked) => worked || setBusy(false));
				}}
			>
				<GitHubMark />
				{t("continueGitHub")}
			</button>
			<p className="hint after">{t("githubFirst")}</p>
		</>
	);
}

function PickRepo({ repos }: { repos: NonNullable<GitHubState["repos"]> }) {
	const { boot } = useStore();
	const [query, setQuery] = useState("");
	const [busy, setBusy] = useState<number | null>(null);
	const isConnected = (name: string) =>
		boot?.sources.some((source) => source.linked && source.repo.toLowerCase() === name.toLowerCase());
	const shown = repos.filter((repo) => repo.name.toLowerCase().includes(query.trim().toLowerCase()));
	const connect = async (repo: number) => {
		setBusy(repo);
		await attempt(() => api("POST", "/github/connect", { repo }));
		setBusy(null);
	};
	return (
		<>
			<p className="muted">{t(repos.length > 0 ? "pickRepoHint" : "noReposShared")}</p>
			{repos.length > 6 && (
				<div className="search pick">
					<Icon name="search" />
					<input
						type="search"
						value={query}
						placeholder={t("findRepo")}
						aria-label={t("findRepo")}
						onChange={(event) => setQuery(event.currentTarget.value)}
					/>
				</div>
			)}
			{repos.length > 0 && (
				<ul className="repo-list">
					{shown.map((repo) => (
						<li key={repo.id}>
							<span className="grow">
								{repo.name} {repo.private && <span className="muted">{t("privateRepo")}</span>}
							</span>
							{isConnected(repo.name) ? (
								<span className="muted">{t("repoConnected")}</span>
							) : (
								<button
									type="button"
									className="small"
									disabled={busy !== null}
									aria-label={`${t("connect")} ${repo.name}`}
									onClick={() => void connect(repo.id)}
								>
									{t(busy === repo.id ? "connecting" : "connect")}
								</button>
							)}
						</li>
					))}
					{shown.length === 0 && <li className="muted">{t("noResults")}</li>}
				</ul>
			)}
			<a
				className={repos.length > 0 ? "" : "button primary big"}
				href={projectPath("/api/github/start?share=1")}
			>
				{t(repos.length > 0 ? "missingRepo" : "chooseRepos")}
			</a>
		</>
	);
}

function GitHubMark() {
	return (
		<svg className="github-mark" viewBox="0 0 16 16" aria-hidden="true">
			<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
		</svg>
	);
}

/** For repos that are not on GitHub: a Git hook or a signed webhook. */
function ConnectByHand({ onClose }: { onClose: () => void }) {
	const { boot } = useStore();
	const [repo, setRepo] = useState("");
	const [made, setMade] = useState<{ source: PushSource; secret: string } | null>(null);
	if (!made) {
		return (
			<Dialog title={t("withoutGitHub")} onClose={onClose}>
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
		<Dialog title={t("repoReady", { repo: made.source.repo })} onClose={onClose} keep>
			<p className="note">{t("repoSecretHint")}</p>
			<h3>{t("thisComputer")} · Git Bash</h3>
			<p>{t("thisComputerHint")}</p>
			<CopyBlock value={commands.join("\n")} />
			{!isLocal() && (
				<>
					<h3>{t("webhook")}</h3>
					<p>{t("webhookHint")}</p>
					<CopyBlock label="Payload URL" value={url} />
					<CopyBlock label="Secret" value={made.secret} />
				</>
			)}
		</Dialog>
	);
}

function AskSummary({ push, onClose }: { push: Push; onClose: () => void }) {
	return (
		<Dialog title={t("askSummary")} onClose={onClose}>
			<PickAgent hint="askSummaryHint" draft={t("summaryDraft", { id: push.id })} onClose={onClose} />
		</Dialog>
	);
}
