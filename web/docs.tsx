"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LIMITS } from "./shared.ts";
import type { Doc, DocRevision, DocSummary } from "./shared.ts";
import { BarEdge } from "./bars.tsx";
import { AddToTop, FirstTop } from "./first-top.tsx";
import { ago, fullDate, t, errorText } from "./i18n.ts";
import { Changes } from "./changes.tsx";
import { AskCheck } from "./dialogs.tsx";
import { DocComments, type Passage } from "./doc-comments.tsx";
import { type DocSession, useDocSession, useDocTalks, useHere, useOthers } from "./doc-session.ts";
import { tooHeavy } from "./markdown-safety.ts";
import {
	projectPath,
	ApiError,
	api,
	attempt,
	memberById,
	nameOf,
	showToast,
	state,
	update,
	useStore,
} from "./store.ts";
import {
	Avatar,
	Choices,
	CloseOnBack,
	Dialog,
	Empty,
	Field,
	Gone,
	Icon,
	Top,
	useBack,
	useGo,
	useKept,
	useKeptScroll,
	usePhone,
} from "./ui.tsx";

/** A doc that was just added opens ready to write, on a phone too. */
let justMade: number | null = null;

function useFolders() {
	const { docsVersion } = useStore();
	const [folders, setFolders] = useState<string[]>([]);
	useEffect(() => {
		let current = true;
		void attempt(async () => {
			const names = await api<string[]>("GET", "/docs/folders");
			if (current) setFolders(names);
		});
		return () => {
			current = false;
		};
	}, [docsVersion]);
	return folders;
}

function FolderField({ value, onChange }: { value: string; onChange: (s: string) => void }) {
	const names = useFolders();
	return (
		<label className="field">
			<span className="label">{t("docFolder")}</span>
			<input
				name="folder"
				list="folder-names"
				maxLength={LIMITS.folder}
				value={value}
				onChange={(e) => onChange(e.target.value)}
				placeholder={t("folderHint")}
				autoComplete="off"
			/>
			<datalist id="folder-names">
				{names.map((name) => (
					<option key={name} value={name} />
				))}
			</datalist>
		</label>
	);
}

function CoversField({ value, onChange }: { value: string; onChange: (s: string) => void }) {
	return (
		<label className="field">
			<span className="label">{t("docCovers")}</span>
			<textarea
				rows={2}
				value={value}
				placeholder={"server/hub.go\nweb"}
				onChange={(event) => onChange(event.currentTarget.value)}
			/>
			<span className="hint">{t("docCoversHint")}</span>
		</label>
	);
}

function AddDocs({
	importing,
	close,
	complete,
}: {
	importing: boolean;
	close: () => void;
	complete: (folder: string, id?: number) => void;
}) {
	const [folder, setFolder] = useState(state.docFolder ?? "");
	const [title, setTitle] = useState("");
	const [files, setFiles] = useState<File[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [progress, setProgress] = useState(0);
	const submit = async () => {
		if (busy) return;
		setBusy(true);
		setError("");
		const group = folder.trim();
		try {
			if (!importing) {
				const doc = await api<Doc>("POST", "/docs", { title, body: "", folder: group });
				justMade = doc.id;
				complete(group, doc.id);
				return;
			}
			let count = 0;
			for (const [index, file] of files.entries()) {
				const name = file.name.replace(/\.(md|markdown)$/i, "").trim();
				if (
					!/\.(md|markdown)$/i.test(file.name) ||
					!name ||
					name.length > LIMITS.title ||
					file.size > LIMITS.doc * 4
				)
					throw new Error(file.name);
				let body: string;
				try {
					body = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
				} catch {
					throw new Error(file.name);
				}
				if (body.length > LIMITS.doc || body.includes("\0")) throw new Error(file.name);
				try {
					await api("POST", "/docs", { title: name, body, folder: group });
					count++;
				} catch (err) {
					if (!(err instanceof ApiError && err.code === "doc_exists")) throw err;
				}
				setProgress(index + 1);
			}
			complete(group);
			showToast(t("importResult", { added: count, skipped: files.length - count }));
		} catch (err) {
			setError(
				err instanceof ApiError
					? errorText(err.code)
					: t("importError", { file: err instanceof Error ? err.message : "?" }),
			);
		} finally {
			setBusy(false);
		}
	};
	return (
		<Dialog
			title={t(importing ? "importMarkdown" : "newDoc")}
			onClose={() => {
				if (!busy) close();
			}}
		>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<fieldset className="docs-fields" disabled={busy}>
					{!importing && (
						<Field
							name="title"
							label="docTitle"
							value={title}
							onInput={setTitle}
							maxLength={LIMITS.title}
							autoFocus
						/>
					)}
					<FolderField value={folder} onChange={setFolder} />
					{importing && (
						<>
							<label className="field">
								<span className="label">{t("mdFiles")}</span>
								<input
									type="file"
									accept=".md,.markdown"
									multiple
									required
									onChange={(e) => {
										setFiles(Array.from(e.target.files ?? []));
										setError("");
										setProgress(0);
									}}
								/>
							</label>
							<ul className="import-list">
								{files.map((f, i) => (
									<li className="row" key={i}>
										<Icon name="doc" />
										<span className="grow">{f.name}</span>
									</li>
								))}
							</ul>
							<p className="hint">{t("importHint")}</p>
						</>
					)}
					{error && (
						<p role="alert" className="danger">
							{error}
						</p>
					)}
					<div className="actions">
						<button className="quiet" type="button" onClick={close}>
							{t("cancel")}
						</button>
						<button type="submit" className="primary" disabled={importing ? !files.length : !title.trim()}>
							{busy && importing ? `${progress} / ${files.length}` : t(importing ? "importDocs" : "newDoc")}
						</button>
					</div>
				</fieldset>
			</form>
		</Dialog>
	);
}

/** The list. On a wide screen it stays beside the open doc. */
export function DocsView({ openId }: { openId: number | null }) {
	const go = useGo();
	const [dialog, setDialog] = useState<"new" | "import" | "add" | null>(null);
	const phone = usePhone();
	const list = useKeptScroll("docs", openId === null);
	const folders = useFolders();
	const { docsVersion, docFolder: folder, docDrafts } = useStore();

	const [query, setQuery] = useKept("docs", "");
	const [archived, setArchived] = useKept("docs archived", false);
	const [docs, setDocs] = useState<Array<DocSummary> | null>(null);

	useEffect(() => {
		let current = true;
		const timer = setTimeout(
			() =>
				void attempt(async () => {
					const params = new URLSearchParams({ q: query });
					if (folder !== null) params.set("folder", folder);
					if (archived) {
						params.set("archived", "1");
					}
					const found = await api<Array<DocSummary>>("GET", `/docs?${params}`);
					if (current) {
						setDocs(found);
					}
				}),
			query ? 150 : 0,
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [query, archived, docsVersion, folder]);

	const add = (dialog === "new" || dialog === "import") && (
		<AddDocs
			importing={dialog === "import"}
			close={() => setDialog(null)}
			complete={async (folder, id) => {
				if (id) await go("/docs?id=" + id);
				setDialog(null);
				// On a phone, going back returns to the list as it was.
				if (phone) return update({ docsVersion: state.docsVersion + 1 });
				setQuery("");
				setArchived(false);
				update({ docFolder: folder || null, docsVersion: state.docsVersion + 1 });
			}}
		/>
	);
	const chosen = [...new Set([...folders, ...(folder ? [folder] : [])])];
	const chips = chosen.length > 0 && (
		<div className="filters" role="group" aria-label={t("docFolder")}>
			{[null, ...chosen, ""].map((name) => (
				<button
					key={name ?? "*"}
					type="button"
					aria-pressed={name === folder}
					onClick={() => update({ docFolder: name })}
				>
					{name === null ? t("allDocsShort") : name || t("unassigned")}
				</button>
			))}
		</div>
	);
	return (
		<div className="page docs-index">
			{phone ? (
				<FirstTop title={t("docs")}>
					<AddToTop label={t("add")} onClick={() => setDialog("add")} />
				</FirstTop>
			) : (
				<header className="page-head row">
					<h1 className="grow">{t("docs")}</h1>
					<button
						type="button"
						className="quiet square"
						aria-label={t("importMarkdown")}
						title={t("importMarkdown")}
						onClick={() => setDialog("import")}
					>
						<Icon name="up" />
					</button>
					<button
						type="button"
						className="primary"
						aria-label={t("newDoc")}
						title={t("newDoc")}
						onClick={() => setDialog("new")}
					>
						<Icon name="plus" />
						{t("newShort")}
					</button>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className="docs-list">
					<label className="search">
						<Icon name="search" />
						<input
							type="search"
							value={query}
							placeholder={t("searchDocs")}
							aria-label={t("searchDocs")}
							onChange={(event) => setQuery(event.currentTarget.value)}
						/>
					</label>
					{chips}
					{archived && <p className="muted shown-archived">{t("archivedDocs")}</p>}
					{docs?.length === 0 &&
						(query || archived || folder !== null ? (
							<Empty title={t("noResults")} />
						) : (
							<Empty icon="doc" title={t("noDocs")} hint={t("noDocsHint")} />
						))}
					<ul className="lines">
						{docs?.map((doc) => (
							<li key={doc.id}>
								<Link
									className="line doc-line"
									href={projectPath(`/docs?id=${doc.id}`)}
									aria-current={doc.id === openId ? "page" : undefined}
								>
									<span className="grow">
										<span className="line-name wrap">
											{doc.title} {doc.folder && <span className="chip">{doc.folder}</span>}
										</span>
										<span className="line-text wrap">
											{nameOf(doc.updatedBy)}, {ago(doc.updatedAt)}{" "}
											{docDrafts.has(doc.id) && <span className="chip accent">{t("draft")}</span>}
											{doc.outdated.length > 0 && (
												<span
													className="chip warn"
													title={doc.outdated.map((change) => change.label).join(", ")}
												>
													{t("outdated")}
												</span>
											)}
										</span>
									</span>
								</Link>
							</li>
						))}
					</ul>
					{docs && (
						<button type="button" className="link archives" onClick={() => setArchived(!archived)}>
							{t(archived ? "backToList" : "seeArchivedDocs")}
						</button>
					)}
				</div>
			</div>
			{dialog === "add" && (
				<Choices
					title={t("add")}
					onClose={() => setDialog(null)}
					items={[
						{ icon: "doc", label: t("newDoc"), action: () => setDialog("new") },
						{ icon: "up", label: t("importMarkdown"), action: () => setDialog("import") },
					]}
				/>
			)}
			{add}
		</div>
	);
}

function download({ title, body }: { title: string; body: string }): void {
	const a = document.createElement("a");
	a.href = URL.createObjectURL(new Blob([body], { type: "text/markdown;charset=utf-8" }));
	a.download = title.replace(/[\\/:*?"<>|]/g, "-") + ".md";
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const pathsIn = (covers: string) =>
	covers
		.split("\n")
		.map((path) => path.trim())
		.filter(Boolean);

// Only those who open a doc load the editor.
const DocEditor = dynamic(() => import("./doc-editor.tsx"), { ssr: false });

interface OldVersion {
	rev: number;
	title: string;
	body: string;
	folder: string;
}

type Mode = "visual" | "markdown";
const MODE = "cowork-doc-mode";
const keptMode = (): Mode => (localStorage.getItem(MODE) === "markdown" ? "markdown" : "visual");

export function DocView({ id }: { id: number }) {
	const session = useDocSession(id);
	const talks = useDocTalks(id);
	const others = useOthers(id);
	const move = useHere(id);
	const router = useRouter();
	const phone = usePhone();
	const go = useGo();
	const back = useBack();
	/** On a phone, an old version has its own address, so going back leads to the current one. */
	const version = Number(useSearchParams().get("v")) || null;
	const [sheet, setSheet] = useState<"more" | "history" | "details" | "comments" | null>(null);
	const [side, setSide] = useState<"history" | "comments" | null>(null);
	const [history, setHistory] = useState<DocRevision[] | null>(null);
	const [old, setOld] = useState<OldVersion | null>(null);
	const [asking, setAsking] = useState(false);
	const [openTalk, setOpenTalk] = useState<number | null>(null);
	const [fresh, setFresh] = useState<Passage | null>(null);
	const [lost, setLost] = useState<number[]>([]);
	const [chosenMode, setChosenMode] = useState(keptMode);
	const [heavy, setHeavy] = useState(false);
	// A phone's screen is too small to read with a keyboard on it, so writing is a step of its own.
	const [writing, setWriting] = useState(() => justMade === id);
	useEffect(() => {
		if (justMade === id) justMade = null;
	}, [id]);

	const doc = session.server;
	const rev = doc?.rev;
	useEffect(() => {
		if (!doc) return;
		if (history) void openHistory();
	}, [rev]);
	useEffect(() => {
		if (doc && tooHeavy(session.body)) setHeavy(true);
	}, [doc === null]);
	useEffect(() => {
		if (heavy) showToast(t("docTooHeavy"));
	}, [heavy]);

	const openVersion = (rev: number) =>
		attempt(async () => {
			const found = await api<{ title: string; body: string; folder?: string }>(
				"GET",
				`/docs/${id}/history/${rev}`,
			);
			setOld({ rev, ...found, folder: found.folder ?? "" });
		});
	useEffect(() => {
		setOld(null);
		if (version) void openVersion(version);
	}, [version]);
	const openHistory = () => attempt(async () => setHistory(await api("GET", `/docs/${id}/history`)));

	const openComment = (talk: number | null) => {
		setOpenTalk(talk);
		if (talk === null) return;
		if (phone) setSheet("comments");
		else setSide("comments");
	};
	const startComment = (passage: Passage) => {
		setFresh(passage);
		if (phone) setSheet("comments");
		else setSide("comments");
	};
	const setMode = (mode: Mode) => {
		setChosenMode(mode);
		localStorage.setItem(MODE, mode);
	};
	const keepLost = useCallback(
		(next: number[]) => setLost((now) => (now.join() === next.join() ? now : next)),
		[],
	);

	if (session.missing) {
		return phone ? <Gone /> : <Empty title={t("noResults")} />;
	}
	if (!doc) {
		return <div className="page">{phone && <Top back />}</div>;
	}

	const mode = heavy || tooHeavy(session.body) ? "markdown" : chosenMode;
	const openCount = talks.filter(({ first }) => first.state === "open").length;
	const shown = old ?? doc;
	const archive = async (archived: boolean) => {
		await api("POST", `/docs/${id}/archive`, { archived });
	};
	const stillTrue = () =>
		void attempt(async () => {
			await api("POST", `/docs/${id}/check`);
			session.heard(doc.rev + 1);
		});
	const restore = async (from: OldVersion) => {
		const { title, body, folder } = from;
		await session.put({ title, body, folder, note: t("restoredVersion", { n: from.rev }) });
		showToast(t("restoredVersion", { n: from.rev }));
	};
	const askCheck = asking && <AskCheck draft={t("docCheckDraft", { id })} onClose={() => setAsking(false)} />;
	const comments = (
		<DocComments
			id={id}
			talks={talks}
			open={openTalk}
			onOpen={setOpenTalk}
			fresh={fresh}
			onDone={(made) => {
				setFresh(null);
				if (made) setOpenTalk(made);
			}}
			lost={mode === "visual" ? lost : []}
			settle={() => session.sync()}
		/>
	);
	const text = (editable: boolean) =>
		old && tooHeavy(old.body) ? (
			<pre className="raw">{old.body}</pre>
		) : mode === "visual" || old ? (
			<DocEditor
				key={old ? `v${old.rev}` : "now"}
				session={session}
				fixed={old?.body}
				editable={editable && !doc.archived}
				talks={talks}
				openTalk={openTalk}
				onOpenTalk={openComment}
				onComment={startComment}
				others={others}
				onMove={move}
				onLost={keepLost}
				onTooHeavy={() => setHeavy(true)}
			/>
		) : editable && !doc.archived ? (
			<MarkdownArea session={session} />
		) : (
			<pre className="raw">{session.body}</pre>
		);
	const modes = !heavy && !doc.archived && (
		<div className="segmented doc-modes" role="group" aria-label={t("docMode")}>
			{(["visual", "markdown"] as const).map((one) => (
				<button key={one} type="button" aria-pressed={one === mode} onClick={() => setMode(one)}>
					{t(one === "visual" ? "docVisual" : "docMarkdown")}
				</button>
			))}
		</div>
	);
	const status = <SaveStatus session={session} />;
	const here = others.length > 0 && (
		<span
			className="here-now"
			title={t("othersHere", { names: others.map((one) => nameOf(one.memberId)).join(", ") })}
		>
			{others.slice(0, 5).map(({ memberId }) => (
				<Avatar key={memberId} member={memberById(memberId)} size="small" />
			))}
		</span>
	);
	const doubt = !old && !version && doc.outdated.length > 0 && (
		<div className={phone ? "note doubt" : "note row"}>
			<div className="grow">
				<Changes changes={doc.outdated} />
			</div>
			<button type="button" className="small" title={t("docStillTrueHint")} onClick={stillTrue}>
				{t("stillTrue")}
			</button>
			<button type="button" className="small" title={t("askCheck")} onClick={() => setAsking(true)}>
				{t("askAgent")}
			</button>
		</div>
	);
	const details = sheet === "details" && (
		<Details doc={doc} session={session} onClose={() => setSheet(null)} />
	);
	const more = sheet === "more" && (
		<Choices
			title={doc.title}
			onClose={() => setSheet(null)}
			items={[
				{ icon: "folder", label: t("docDetails"), action: () => setSheet("details") },
				{
					icon: "chat",
					label: t("askCheck"),
					action: () => {
						setSheet(null);
						setAsking(true);
					},
				},
				...(phone
					? [
							{
								icon: "undo" as const,
								label: t("history"),
								action: () => {
									setSheet("history");
									void openHistory();
								},
							},
						]
					: []),
				{
					icon: "down",
					label: t("downloadDoc"),
					action: () => {
						setSheet(null);
						download({ title: shown.title, body: old?.body ?? session.body });
					},
				},
				{
					icon: "box",
					label: t(doc.archived ? "unarchive" : "archive"),
					action: () => {
						setSheet(null);
						void attempt(async () => {
							await session.sync();
							await archive(!doc.archived);
							if (doc.archived) return session.heard(doc.rev + 1);
							showToast(t("docArchived"), {
								label: t("undo"),
								act: () => void attempt(() => archive(false)),
							});
							if (phone) back();
							else router.push(projectPath("/docs"));
						});
					},
				},
			]}
		/>
	);

	if (phone && writing && !version) {
		return (
			<div className="page">
				<CloseOnBack close={() => setWriting(false)} />
				<Top back={() => setWriting(false)} title={t("editDoc")} sub={status}>
					{here}
				</Top>
				<div className="scroll" data-kept>
					<div className="doc-read doc-write">
						<TitleField session={session} />
						{text(true)}
					</div>
				</div>
				<div className="bottom-bar">
					{modes}
					<button
						type="button"
						className="primary"
						onClick={() => {
							void session.sync();
							setWriting(false);
						}}
					>
						{t("doneEditing")}
					</button>
				</div>
				{sheet === "comments" && (
					<Dialog
						title={t("comments")}
						onClose={() => {
							setSheet(null);
							setFresh(null);
						}}
					>
						{comments}
					</Dialog>
				)}
			</div>
		);
	}
	if (phone) {
		// While it loads, the current text would pass for the old one.
		const loading = version !== null && old === null;
		return (
			<div className="page">
				<Top back title={shown.title} sub={version && t("version", { n: version })}>
					{here}
				</Top>
				<div className="scroll">
					{!loading && (
						<article className="doc-read">
							{!version && (
								<p className="muted">
									{doc.folder && `${doc.folder} � `}
									{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
								</p>
							)}
							{doubt}
							{shown.body.trim() || (!old && session.body.trim()) ? (
								text(false)
							) : (
								<p className="muted">{t("emptyDoc")}</p>
							)}
							{!version && doc.covers.length > 0 && (
								<p className="muted covers">
									{t("docCovers")} {doc.covers.join(", ")}
								</p>
							)}
						</article>
					)}
				</div>
				{version ? (
					<div className="bottom-bar">
						<button type="button" onClick={back}>
							{t("currentVersion")}
						</button>
						<button
							type="button"
							className="primary"
							disabled={!old}
							onClick={() =>
								void attempt(async () => {
									await restore(old!);
									back();
								})
							}
						>
							{t("restoreShort")}
						</button>
					</div>
				) : (
					<div className="bottom-bar">
						<button
							type="button"
							className="primary"
							disabled={doc.archived}
							onClick={() => setWriting(true)}
						>
							{t("edit")}
						</button>
						<button
							type="button"
							className="square"
							aria-label={t("seeComments", { n: openCount })}
							onClick={() => setSheet("comments")}
						>
							<Icon name="chat" />
							{openCount > 0 && <span className="count">{openCount}</span>}
						</button>
						<button
							type="button"
							className="square"
							aria-label={t("moreActions")}
							onClick={() => setSheet("more")}
						>
							<Icon name="dots" />
						</button>
					</div>
				)}
				{askCheck}
				{more}
				{details}
				{sheet === "comments" && (
					<Dialog
						title={t("comments")}
						onClose={() => {
							setSheet(null);
							setFresh(null);
						}}
					>
						{comments}
					</Dialog>
				)}
				{sheet === "history" && (
					<Dialog title={t("history")} className="choices" onClose={() => setSheet(null)}>
						<ul className="lines ruled">
							{history?.map((revision) => (
								<li key={revision.rev}>
									<button
										type="button"
										className="line"
										aria-current={revision.rev === doc.rev}
										onClick={() => {
											if (revision.rev !== doc.rev) void go(`/docs?id=${id}&v=${revision.rev}`);
											setSheet(null);
										}}
									>
										<span className="grow">
											<span className="line-name">
												{t("version", { n: revision.rev })}
												{revision.rev === doc.rev && <span className="muted"> {t("shownNow")}</span>}
											</span>
											<span className="line-text wrap">
												{nameOf(revision.authorId)}, {ago(revision.createdAt)}
												{revision.note && ` � ${revision.note}`}
											</span>
										</span>
										{revision.rev === doc.rev && <Icon name="check" />}
									</button>
								</li>
							))}
						</ul>
					</Dialog>
				)}
			</div>
		);
	}

	return (
		<div className="page">
			{askCheck}
			{more}
			{details}
			<header className="page-head row">
				<button
					type="button"
					className="quiet square"
					aria-label={t("allDocs")}
					title={t("allDocs")}
					onClick={() => router.push(projectPath("/docs"))}
				>
					<Icon name="back" />
				</button>
				<p className="grow muted" title={fullDate(doc.updatedAt)}>
					{session.status === "saved"
						? t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })
						: status}
				</p>
				{here}
				{!old && modes}
				<button
					type="button"
					className="quiet"
					title={t("comments")}
					aria-label={t("seeComments", { n: openCount })}
					aria-expanded={side === "comments"}
					onClick={() => {
						setOld(null);
						setSide(side === "comments" ? null : "comments");
					}}
				>
					<Icon name="chat" />
					{openCount > 0 && openCount}
				</button>
				<button
					type="button"
					className="quiet square"
					title={t("history")}
					aria-label={t("history")}
					aria-expanded={side === "history"}
					onClick={() => {
						setOld(null);
						setSide(side === "history" ? null : "history");
						if (side !== "history") void openHistory();
					}}
				>
					<Icon name="history" />
				</button>
				<button
					type="button"
					className="quiet square"
					title={t("moreActions")}
					aria-label={t("moreActions")}
					onClick={() => setSheet("more")}
				>
					<Icon name="dots" />
				</button>
			</header>
			<div className="doc-layout">
				<div className="scroll">
					<div className="column doc" data-kept>
						{doubt}
						{old && (
							<div className="note row">
								<p className="grow">{t("viewingVersion", { n: old.rev })}</p>
								<button type="button" className="quiet" onClick={() => setOld(null)}>
									{t("backToCurrent")}
								</button>
								<button
									type="button"
									onClick={() =>
										void attempt(async () => {
											await restore(old);
											setOld(null);
										})
									}
								>
									{t("restore")}
								</button>
							</div>
						)}
						<div className="row doc-head">
							{old || doc.archived ? (
								<h1 className="doc-title grow">{shown.title}</h1>
							) : (
								<TitleField session={session} />
							)}
							{!old && (
								<button
									type="button"
									className="folder-tag"
									title={t("docDetails")}
									onClick={() => setSheet("details")}
								>
									{doc.folder || t("unassigned")}
								</button>
							)}
						</div>
						{!old && doc.covers.length > 0 && (
							<p className="muted covers">
								{t("docCovers")} {doc.covers.join(", ")}
							</p>
						)}
						{text(true)}
					</div>
				</div>
				{side && (
					<>
						<BarEdge name="history" canFold={false} />
						<aside className="history" aria-label={t(side)}>
							{side === "comments" ? (
								comments
							) : (
								<ul>
									{history?.map((revision) => (
										<li key={revision.rev}>
											<button
												type="button"
												aria-current={(old?.rev ?? doc.rev) === revision.rev}
												onClick={() =>
													revision.rev === doc.rev ? setOld(null) : void openVersion(revision.rev)
												}
											>
												<span className="strong">{t("version", { n: revision.rev })}</span>
												<span className="muted">
													{nameOf(revision.authorId)}, {ago(revision.createdAt)}
												</span>
												{revision.note && <span>{revision.note}</span>}
											</button>
										</li>
									))}
								</ul>
							)}
						</aside>
					</>
				)}
			</div>
		</div>
	);
}

function SaveStatus({ session: { status } }: { session: DocSession }) {
	const label = status === "saved" ? "saved" : status === "saving" ? "saving" : "notSaved";
	return (
		<span role="status" className={status === "failed" ? "danger" : ""}>
			{t(label)}
		</span>
	);
}

/** Saved once you leave it, since each title has to be unique. */
function TitleField({ session }: { session: DocSession }) {
	const now = session.server!.title;
	const [title, setTitle] = useState(now);
	const [known, setKnown] = useState(now);
	if (known !== now) {
		// Someone else changed it.
		setKnown(now);
		setTitle(now);
	}
	const save = () => {
		const next = title.trim();
		if (!next || next === now) return setTitle(now);
		void attempt(() => session.put({ title: next })).then((done) => !done && setTitle(session.server!.title));
	};
	const latest = useRef(save);
	latest.current = save;
	useEffect(() => () => latest.current(), []);
	return (
		<input
			className="doc-title grow"
			value={title}
			maxLength={LIMITS.title}
			placeholder={t("docTitle")}
			aria-label={t("docTitle")}
			onChange={(event) => setTitle(event.currentTarget.value)}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter" && !event.nativeEvent.isComposing) {
					event.currentTarget.blur();
					document.querySelector<HTMLElement>(".doc-editor .ProseMirror, .doc-body")?.focus();
				}
			}}
		/>
	);
}

/** The source itself. When someone else's changes come in, the cursor stays on the same words. */
function MarkdownArea({ session }: { session: DocSession }) {
	const area = useRef<HTMLTextAreaElement>(null);
	const spot = useRef<[number, number] | null>(null);
	useLayoutEffect(() => {
		session.editor = {
			show: (next) => {
				const { value, selectionStart, selectionEnd } = area.current!;
				let start = 0;
				while (start < value.length && value[start] === next[start]) start++;
				let end = 0;
				while (end < Math.min(value.length, next.length) - start && value.at(-1 - end) === next.at(-1 - end))
					end++;
				const moved = (at: number) =>
					at <= start
						? at
						: Math.max(start, at >= value.length - end ? at + next.length - value.length : start);
				spot.current = [moved(selectionStart), moved(selectionEnd)];
			},
			anchors: () => [],
		};
		return () => {
			session.editor = null;
		};
	}, [session]);
	useLayoutEffect(() => {
		if (spot.current) area.current!.setSelectionRange(...spot.current);
		spot.current = null;
	}, [session.body]);
	return (
		<textarea
			ref={area}
			className="doc-body"
			value={session.body}
			maxLength={LIMITS.doc}
			placeholder={t("docBody")}
			aria-label={t("docBody")}
			onChange={(event) => session.write(event.currentTarget.value)}
		/>
	);
}

function Details(props: { doc: Doc; session: DocSession; onClose: () => void }) {
	const { doc, session, onClose } = props;
	const [folder, setFolder] = useState(doc.folder);
	const [covers, setCovers] = useState(doc.covers.join("\n"));
	return (
		<Dialog title={t("docDetails")} onClose={onClose}>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					void attempt(async () => {
						await session.put({ folder: folder.trim(), covers: pathsIn(covers) });
						onClose();
					});
				}}
			>
				<FolderField value={folder} onChange={setFolder} />
				<CoversField value={covers} onChange={setCovers} />
				<div className="actions">
					<button type="button" className="quiet" onClick={onClose}>
						{t("cancel")}
					</button>
					<button type="submit" className="primary">
						{t("save")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}
