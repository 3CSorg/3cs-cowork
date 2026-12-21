"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LIMITS } from "./shared.ts";
import type { Doc, DocRevision, DocSummary } from "./shared.ts";
import { BarEdge } from "./bars.tsx";
import { ago, fullDate, t, errorText } from "./i18n.ts";
import { Changes } from "./changes.tsx";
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
import { Empty, Icon, Dialog, Field, leaveOverlay } from "./ui.tsx";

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
	const router = useRouter();
	const [dialog, setDialog] = useState<"new" | "import" | null>(null);
	const folders = useFolders();
	const { docsVersion, docFolder: folder } = useStore();

	const [query, setQuery] = useState("");
	const [archived, setArchived] = useState(false);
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

	return (
		<div className="page docs-index">
			<header className="page-head row">
				<h1 className="grow">{t("docs")}</h1>
				<button
					type="button"
					className="import"
					title={t("importMarkdown")}
					onClick={() => setDialog("import")}
				>
					<Icon name="push" />
					<span>{t("importMarkdown")}</span>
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
			{dialog && (
				<AddDocs
					importing={dialog === "import"}
					close={() => setDialog(null)}
					complete={(folder, id) => {
						if (id) leaveOverlay();
						setDialog(null);
						setQuery("");
						setArchived(false);
						update({ docFolder: folder || null, docsVersion: state.docsVersion + 1 });
						if (id) router.push(projectPath("/docs?id=" + id));
					}}
				/>
			)}
		</div>
	);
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

	const changed =
		draft !== null &&
		doc !== null &&
		(draft.title !== doc.title ||
			draft.body !== doc.body ||
			draft.folder !== doc.folder ||
			(draft.covers !== undefined && draft.covers !== doc.covers.join("\n")));
	if (missing) {
		return <Empty title={t("noResults")} />;
	}
	if (!doc) {
		return <div className="page" />;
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

	return (
		<div className="page">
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
						<button
							type="button"
							className="quiet"
							onClick={() =>
								void attempt(async () => {
									await api("POST", `/docs/${id}/archive`, { archived: !doc.archived });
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
									void attempt(async () => setHistory(await api("GET", `/docs/${id}/history`)));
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
					<div className="column doc">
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
									<button
										type="button"
										title={t("docStillTrueHint")}
										onClick={() =>
											void attempt(async () => setDoc(await api<Doc>("POST", `/docs/${id}/check`)))
										}
									>
										{t("stillTrue")}
									</button>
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
								<label className="field">
									<span className="label">{t("docCovers")}</span>
									<textarea
										rows={2}
										value={draft.covers ?? ""}
										placeholder={"server/hub.go\nweb"}
										onChange={(event) => setDraft({ ...draft, covers: event.currentTarget.value })}
									/>
									<span className="hint">{t("docCoversHint")}</span>
								</label>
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
									<button
										className="quiet doc-export"
										type="button"
										onClick={() => {
											const a = document.createElement("a");
											a.href = URL.createObjectURL(
												new Blob([shown.body], { type: "text/markdown;charset=utf-8" }),
											);
											a.download = shown.title.replace(/[\\/:*?"<>|]/g, "-") + ".md";
											a.click();
											setTimeout(() => URL.revokeObjectURL(a.href), 1000);
										}}
									>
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
												void attempt(async () => {
													if (revision.rev === doc.rev) {
														return setOld(null);
													}
													const found = await api<{ title: string; body: string; folder?: string }>(
														"GET",
														`/docs/${id}/history/${revision.rev}`,
													);
													setOld({ rev: revision.rev, ...found, folder: found.folder ?? "" });
												})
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
