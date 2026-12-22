"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LIMITS } from "./shared.ts";
import type { Doc, DocRevision, DocSummary } from "./shared.ts";
import { BarEdge } from "./bars.tsx";
import { ago, fullDate, t, errorText } from "./i18n.ts";
import { Changes } from "./changes.tsx";
import { AskCheck } from "./dialogs.tsx";
import { Markdown } from "./markdown.tsx";
import {
	projectPath,
	ApiError,
	type DocDraft,
	api,
	attempt,
	nameOf,
	showToast,
	state,
	update,
	useStore,
} from "./store.ts";
import {
	AddButton,
	Choices,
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
				state.docDrafts.set(doc.id, { title: doc.title, body: "", rev: doc.rev, folder: doc.folder });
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
	const [dialog, setDialog] = useState<"new" | "import" | "add" | "filter" | null>(null);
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
	if (phone)
		return (
			<div className="page docs-index">
				<Top title={t("docs")} />
				<div className="scroll with-add" {...list}>
					<div className="finder">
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
						<button
							type="button"
							className="square"
							aria-label={t("filter")}
							aria-pressed={archived || folder !== null}
							onClick={() => setDialog("filter")}
						>
							<Icon name="filter" />
						</button>
					</div>
					{(archived || folder !== null) && (
						<p className="filtered">
							<span className="grow">
								{[folder === null ? "" : folder || t("unassigned"), archived ? t("showArchived") : ""]
									.filter(Boolean)
									.join(" · ")}
							</span>
							<button
								type="button"
								className="link"
								onClick={() => {
									setArchived(false);
									update({ docFolder: null });
								}}
							>
								{t("showAll")}
							</button>
						</p>
					)}
					{docs?.length === 0 &&
						(query || archived || folder !== null ? (
							<Empty title={t("noResults")} />
						) : (
							<Empty icon="doc" title={t("noDocs")} hint={t("noDocsHint")} />
						))}
					<ul className="lines ruled">
						{docs?.map((doc) => (
							<li key={doc.id}>
								<Link className="line" href={projectPath(`/docs?id=${doc.id}`)}>
									<Icon name="doc" />
									<span className="grow">
										<span className="line-name wrap">{doc.title}</span>
										<span className="line-text wrap">
											{doc.folder && `${doc.folder} · `}
											{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
										</span>
										{docDrafts.has(doc.id) && <span className="line-text draft">{t("draft")}</span>}
										{doc.outdated.length > 0 && <span className="line-text doubt">{t("outdated")}</span>}
									</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
				<AddButton label={t("add")} onClick={() => setDialog("add")} />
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
				{dialog === "filter" && (
					<Dialog title={t("filter")} className="choices" onClose={() => setDialog(null)}>
						<ul>
							{[null, ...new Set([...folders, ...(folder ? [folder] : [])]), ""].map((name) => (
								<li key={name ?? "*"}>
									<button
										type="button"
										className="line"
										aria-pressed={name === folder}
										onClick={() => {
											update({ docFolder: name });
											setDialog(null);
										}}
									>
										<span className="grow">{name === null ? t("allFolders") : name || t("unassigned")}</span>
										{name === folder && <Icon name="check" />}
									</button>
								</li>
							))}
							<li className="apart">
								<label className="line">
									<span className="grow">{t("archivedDocs")}</span>
									<input
										type="checkbox"
										className="switch"
										checked={archived}
										onChange={(event) => setArchived(event.currentTarget.checked)}
									/>
								</label>
							</li>
						</ul>
					</Dialog>
				)}
				{add}
			</div>
		);
	return (
		<div className="page docs-index">
			<header className="page-head row">
				<h1 className="grow">{t("docs")}</h1>
				<button type="button" onClick={() => setDialog("import")}>
					{t("importMarkdown")}
				</button>
				<button type="button" className="primary" onClick={() => setDialog("new")}>
					{t("newDoc")}
				</button>
			</header>
			<div className="scroll">
				<div className="column">
					<div className="doc-tools">
						<select
							className="folder-filter"
							aria-label={t("docFolder")}
							value={folder ?? "*"}
							onChange={(e) => update({ docFolder: e.target.value === "*" ? null : e.target.value.slice(1) })}
						>
							<option value="*">{t("allFolders")}</option>
							<option value=":">{t("unassigned")}</option>
							{[...new Set([...folders, ...(folder ? [folder] : [])])].map((p) => (
								<option key={p} value={":" + p}>
									{p}
								</option>
							))}
						</select>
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
						<label className="check">
							<input
								type="checkbox"
								checked={archived}
								onChange={(event) => setArchived(event.currentTarget.checked)}
							/>
							{t("showArchived")}
						</label>
					</div>
					{docs?.length === 0 &&
						(query || archived || folder !== null ? (
							<Empty title={t("noResults")} />
						) : (
							<Empty icon="doc" title={t("noDocs")} hint={t("noDocsHint")} />
						))}
					<ul className="doc-list">
						{docs?.map((doc) => (
							<li key={doc.id}>
								<Link
									href={projectPath(`/docs?id=${doc.id}`)}
									aria-current={doc.id === openId ? "page" : undefined}
								>
									<span className="row">
										<Icon name="doc" />
										<span className="strong grow">{doc.title}</span>
										{doc.outdated.length > 0 && (
											<span
												className="tag doubt"
												title={doc.outdated.map((change) => change.label).join(", ")}
											>
												{t("outdated")}
											</span>
										)}
										{doc.folder && <span className="folder-tag">{doc.folder}</span>}
									</span>
									<span className="muted">
										{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
									</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
			</div>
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

const draftOf = (doc: Doc): DocDraft => ({
	title: doc.title,
	body: doc.body,
	rev: doc.rev,
	folder: doc.folder,
	covers: doc.covers.join("\n"),
});

const pathsIn = (covers: string) =>
	covers
		.split("\n")
		.map((path) => path.trim())
		.filter(Boolean);

export function DocView({ id }: { id: number }) {
	const { docsVersion, docDrafts } = useStore();
	const router = useRouter();
	const phone = usePhone();
	const go = useGo();
	const back = useBack();
	/** On a phone, an old version has its own address, so going back leads to the current one. */
	const version = Number(useSearchParams().get("v")) || null;
	const [sheet, setSheet] = useState<"more" | "history" | null>(null);
	const [doc, setDoc] = useState<Doc | null>(null);
	const [missing, setMissing] = useState(false);
	// Kept in the store, so leaving the page does not lose what you wrote.
	const draft = docDrafts.get(id) ?? null;
	const setDraft = (next: DocDraft | null) => {
		if (next) docDrafts.set(id, next);
		else docDrafts.delete(id);
		update();
	};
	const [history, setHistory] = useState<Array<DocRevision> | null>(null);
	const [old, setOld] = useState<DocDraft | null>(null);
	const [asking, setAsking] = useState(false);

	const load = async () => {
		try {
			const next = await api<Doc>("GET", `/docs/${id}`);
			setDoc(next);
			if (history) {
				setHistory(await api("GET", `/docs/${id}/history`));
			}
		} catch (error) {
			if (error instanceof ApiError && error.code === "not_found") {
				setMissing(true);
			} else {
				throw error;
			}
		}
	};
	useEffect(() => void attempt(load), [id, docsVersion]);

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

	const changed =
		draft !== null &&
		doc !== null &&
		(draft.title !== doc.title ||
			draft.body !== doc.body ||
			draft.folder !== doc.folder ||
			(draft.covers !== undefined && draft.covers !== doc.covers.join("\n")));
	if (missing) {
		return phone ? <Gone /> : <Empty title={t("noResults")} />;
	}
	if (!doc) {
		return <div className="page">{phone && <Top back />}</div>;
	}

	const save = async (next: DocDraft) => {
		setDoc(
			await api<Doc>("PUT", `/docs/${id}`, {
				baseRev: next.rev,
				title: next.title,
				body: next.body,
				folder: next.folder,
				...(next.covers === undefined ? {} : { covers: pathsIn(next.covers) }),
			}),
		);
		setDraft(null);
		setOld(null);
	};
	const conflict = draft !== null && draft.rev !== doc.rev;
	const shown = old ?? doc;
	const archive = async (archived: boolean) => {
		await api("POST", `/docs/${id}/archive`, { archived });
	};
	const askCheck = asking && <AskCheck draft={t("docCheckDraft", { id })} onClose={() => setAsking(false)} />;
	const stillTrue = () => void attempt(async () => setDoc(await api<Doc>("POST", `/docs/${id}/check`)));

	if (phone && draft) {
		const covered = pathsIn(draft.covers ?? "").length;
		const about = [
			draft.folder || t("unassigned"),
			covered > 0 && (covered === 1 ? t("oneCovered") : t("coveredCount", { n: covered })),
		];
		return (
			<div className="page">
				<Top back title={t("editDoc")} />
				<div className="doc-edit" data-kept>
					{conflict && (
						<div className="note">
							<p>{t("docConflict")}</p>
							<div className="actions start">
								<button
									type="button"
									onClick={() =>
										void attempt(async () => {
											await navigator.clipboard.writeText(draft.body);
											showToast(t("copied"));
										})
									}
								>
									{t("copyMine")}
								</button>
								<button type="button" onClick={() => confirm(t("discardEdit")) && setDraft(draftOf(doc))}>
									{t("loadTheirs")}
								</button>
							</div>
						</div>
					)}
					<input
						className="doc-title"
						value={draft.title}
						maxLength={LIMITS.title}
						placeholder={t("docTitle")}
						aria-label={t("docTitle")}
						onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
					/>
					<details>
						<summary>
							<span className="grow">{about.filter(Boolean).join(" · ")}</span>
							<Icon name="chevron" />
						</summary>
						<FolderField value={draft.folder} onChange={(folder) => setDraft({ ...draft, folder })} />
						<CoversField value={draft.covers ?? ""} onChange={(covers) => setDraft({ ...draft, covers })} />
					</details>
					<textarea
						className="doc-text"
						value={draft.body}
						maxLength={LIMITS.doc}
						placeholder={t("docBody")}
						aria-label={t("docBody")}
						onChange={(event) => setDraft({ ...draft, body: event.currentTarget.value })}
					/>
				</div>
				<div className="bottom-bar">
					<button type="button" onClick={() => (!changed || confirm(t("discardEdit"))) && setDraft(null)}>
						{t("cancel")}
					</button>
					<button
						type="button"
						className="primary"
						disabled={conflict || !draft.title.trim()}
						onClick={() => void attempt(() => save(draft))}
					>
						{t("save")}
					</button>
				</div>
			</div>
		);
	}
	if (phone) {
		// While it loads, the current text would pass for the old one.
		const loading = version !== null && old === null;
		return (
			<div className="page">
				<Top back title={shown.title} sub={version && t("version", { n: version })} />
				<div className="scroll">
					{!loading && (
						<article className="doc-read">
							{!version && (
								<p className="muted">
									{doc.folder && `${doc.folder} · `}
									{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
								</p>
							)}
							{!version && doc.outdated.length > 0 && (
								<div className="note doubt">
									<Changes changes={doc.outdated} />
									<button type="button" className="small" onClick={stillTrue}>
										{t("stillTrue")}
									</button>
									<button type="button" className="small" onClick={() => setAsking(true)}>
										{t("askAgent")}
									</button>
								</div>
							)}
							{shown.body ? <Markdown source={shown.body} /> : <p className="muted">{t("emptyDoc")}</p>}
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
									await save({ ...old!, rev: doc.rev });
									showToast(t("restoredVersion", { n: version }));
									back();
								})
							}
						>
							{t("restoreShort")}
						</button>
					</div>
				) : (
					<div className="bottom-bar">
						<button type="button" className="primary" onClick={() => setDraft(draftOf(doc))}>
							{t("edit")}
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
				{sheet === "more" && (
					<Choices
						title={doc.title}
						onClose={() => setSheet(null)}
						items={[
							{
								icon: "chat",
								label: t("askCheck"),
								action: () => {
									setSheet(null);
									setAsking(true);
								},
							},
							{
								icon: "undo",
								label: t("history"),
								action: () => {
									setSheet("history");
									void openHistory();
								},
							},
							{
								icon: "down",
								label: t("downloadDoc"),
								action: () => {
									setSheet(null);
									download(doc);
								},
							},
							{
								icon: "box",
								label: t(doc.archived ? "unarchive" : "archive"),
								action: () => {
									setSheet(null);
									void attempt(async () => {
										await archive(!doc.archived);
										if (doc.archived) return;
										showToast(t("docArchived"), {
											label: t("undo"),
											act: () => void attempt(() => archive(false)),
										});
										back();
									});
								},
							},
						]}
					/>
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
												{revision.note && ` · ${revision.note}`}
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
					{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
				</p>
				{draft ? (
					<>
						<button
							type="button"
							className="quiet"
							onClick={() => (!changed || confirm(t("discardEdit"))) && setDraft(null)}
						>
							{t("cancel")}
						</button>
						<button
							type="button"
							className="primary"
							disabled={conflict || !draft.title.trim()}
							onClick={() => void attempt(() => save(draft))}
						>
							{t("save")}
						</button>
					</>
				) : (
					<>
						{/* When something changed, the button is next to what did. */}
						{doc.outdated.length === 0 && (
							<button type="button" className="quiet" title={t("askCheck")} onClick={() => setAsking(true)}>
								{t("askAgent")}
							</button>
						)}
						<button
							type="button"
							className="quiet"
							onClick={() =>
								void attempt(async () => {
									await archive(!doc.archived);
									if (!doc.archived) {
										router.push(projectPath("/docs"));
									}
								})
							}
						>
							{t(doc.archived ? "unarchive" : "archive")}
						</button>
						<button
							type="button"
							className="quiet"
							aria-expanded={history !== null}
							onClick={() => {
								setOld(null);
								if (history) {
									setHistory(null);
								} else {
									void openHistory();
								}
							}}
						>
							{t("history")}
						</button>
						<button
							type="button"
							className="primary"
							onClick={() => {
								setOld(null);
								setDraft(draftOf(doc));
							}}
						>
							{t("edit")}
						</button>
					</>
				)}
			</header>
			<div className="doc-layout">
				<div className="scroll">
					<div className="column doc" data-kept>
						{conflict && (
							<div className="note row">
								<p className="grow">{t("docConflict")}</p>
								<button type="button" onClick={() => setDraft(draftOf(doc))}>
									{t("loadLatest")}
								</button>
							</div>
						)}
						{!old && doc.outdated.length > 0 && (
							<div className="note row">
								<p className="grow">
									<Changes changes={doc.outdated} />
								</p>
								{!draft && (
									<>
										<button type="button" title={t("docStillTrueHint")} onClick={stillTrue}>
											{t("stillTrue")}
										</button>
										<button type="button" title={t("askCheck")} onClick={() => setAsking(true)}>
											{t("askAgent")}
										</button>
									</>
								)}
							</div>
						)}
						{old && (
							<div className="note row">
								<p className="grow">{t("viewingVersion", { n: old.rev })}</p>
								<button type="button" className="quiet" onClick={() => setOld(null)}>
									{t("backToCurrent")}
								</button>
								<button type="button" onClick={() => void attempt(() => save({ ...old, rev: doc.rev }))}>
									{t("restore")}
								</button>
							</div>
						)}
						{draft ? (
							<>
								<input
									className="doc-title"
									value={draft.title}
									maxLength={LIMITS.title}
									aria-label={t("docTitle")}
									onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
								/>
								<FolderField value={draft.folder} onChange={(folder) => setDraft({ ...draft, folder })} />
								<CoversField
									value={draft.covers ?? ""}
									onChange={(covers) => setDraft({ ...draft, covers })}
								/>
								<textarea
									className="doc-body"
									value={draft.body}
									maxLength={LIMITS.doc}
									placeholder={t("docBody")}
									aria-label={t("docBody")}
									onChange={(event) => setDraft({ ...draft, body: event.currentTarget.value })}
								/>
							</>
						) : (
							<>
								<div className="row">
									<h1 className="doc-title grow">{shown.title}</h1>
									{shown.folder && <span className="folder-tag">{shown.folder}</span>}
									<button className="quiet doc-export" type="button" onClick={() => download(shown)}>
										{t("downloadDoc")}
									</button>
								</div>
								{!old && doc.covers.length > 0 && (
									<p className="muted covers">
										{t("docCovers")} {doc.covers.join(", ")}
									</p>
								)}
								{shown.body ? <Markdown source={shown.body} /> : <p className="muted">{t("emptyDoc")}</p>}
							</>
						)}
					</div>
				</div>
				{history && !draft && (
					<>
						<BarEdge name="history" canFold={false} />
						<aside className="history" aria-label={t("history")}>
							<ul>
								{history.map((revision) => (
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
						</aside>
					</>
				)}
			</div>
		</div>
	);
}
