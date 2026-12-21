"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LIMITS } from "../hub/src/shared.ts";
import type { Doc, DocRevision, DocSummary } from "../hub/src/shared.ts";
import { ago, fullDate, t } from "./i18n.ts";
import { Markdown } from "./markdown.tsx";
import { ApiError, type DocDraft, api, attempt, nameOf, state, update, useStore } from "./store.ts";
import { Empty, Icon } from "./ui.tsx";

export function DocsView() {
	const router = useRouter();
	const createDoc = () =>
		void attempt(async () => {
			const doc = await api<Doc>("POST", "/docs", { title: t("untitled"), body: "" });
			state.docDrafts.set(doc.id, { title: doc.title, body: "", rev: doc.rev });
			router.push(`/docs?id=${doc.id}`);
		});
	const { docsVersion } = useStore();
	const [query, setQuery] = useState("");
	const [archived, setArchived] = useState(false);
	const [docs, setDocs] = useState<Array<DocSummary> | null>(null);

	useEffect(() => {
		let current = true;
		const timer = setTimeout(
			() =>
				void attempt(async () => {
					const params = new URLSearchParams({ q: query });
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
	}, [query, archived, docsVersion]);

	return (
		<div className="page">
			<header className="page-head row">
				<h1 className="grow">{t("docs")}</h1>
				<button type="button" className="primary" onClick={createDoc}>
					{t("newDoc")}
				</button>
			</header>
			<div className="scroll">
				<div className="column">
					<div className="doc-tools">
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
						(query || archived ? (
							<Empty title={t("noResults")} />
						) : (
							<Empty title={t("noDocs")} hint={t("noDocsHint")} />
						))}
					<ul className="doc-list">
						{docs?.map((doc) => (
							<li key={doc.id}>
								<Link href={`/docs?id=${doc.id}`}>
									<span className="strong">{doc.title}</span>
									<span className="muted">
										{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
									</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
			</div>
		</div>
	);
}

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
	const [old, setOld] = useState<{ rev: number; title: string; body: string } | null>(null);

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

	const changed = draft !== null && doc !== null && (draft.title !== doc.title || draft.body !== doc.body);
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
					onClick={() => router.push("/docs")}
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
										router.push("/docs");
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
								setDraft({ title: doc.title, body: doc.body, rev: doc.rev });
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
								<button
									type="button"
									onClick={() => setDraft({ title: doc.title, body: doc.body, rev: doc.rev })}
								>
									{t("loadLatest")}
								</button>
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
								<h1 className="doc-title">{shown.title}</h1>
								{shown.body ? <Markdown source={shown.body} /> : <p className="muted">{t("emptyDoc")}</p>}
							</>
						)}
					</div>
				</div>
				{history && !draft && (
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
												const found = await api<{ title: string; body: string }>(
													"GET",
													`/docs/${id}/history/${revision.rev}`,
												);
												setOld({ rev: revision.rev, ...found });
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
				)}
			</div>
		</div>
	);
}
