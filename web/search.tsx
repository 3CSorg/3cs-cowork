"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { SearchResults } from "./shared.ts";
import { ago, fullDate, t } from "./i18n.ts";
import { api, attempt, nameOf, projectPath, roomTitle, state, useStore } from "./store.ts";
import { Empty, Icon } from "./ui.tsx";

export function SearchView() {
	useStore();
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<SearchResults | null>(null);
	const wanted = query.trim();

	useEffect(() => {
		if (!wanted) return setResults(null);
		let stale = false;
		const timer = setTimeout(
			() =>
				void attempt(async () => {
					const found = await api<SearchResults>("GET", `/search?q=${encodeURIComponent(wanted)}`);
					if (!stale) setResults(found);
				}),
			200,
		);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [wanted]);

	return (
		<div className="page">
			<header className="page-head">
				<h1>{t("search")}</h1>
			</header>
			<div className="scroll">
				<div className="column">
					<div className="doc-tools">
						<div className="search">
							<Icon name="search" />
							<input
								type="search"
								autoFocus
								value={query}
								maxLength={200}
								placeholder={t("searchAll")}
								aria-label={t("searchAll")}
								onChange={(event) => setQuery(event.currentTarget.value)}
							/>
						</div>
					</div>
					{!results && <Empty title={t("searchHint")} />}
					{results && results.messages.length + results.docs.length === 0 && <Empty title={t("noResults")} />}
					{results && results.docs.length > 0 && (
						<section aria-label={t("docs")}>
							<h2>{t("docs")}</h2>
							<ul className="doc-list">
								{results.docs.map((doc) => (
									<li key={doc.id}>
										<Link href={projectPath(`/docs?id=${doc.id}`)}>
											<span className="row">
												<Icon name="doc" />
												<span className="strong">{doc.title}</span>
											</span>
											<span className="muted">
												{t("editedBy", { name: nameOf(doc.updatedBy), time: ago(doc.updatedAt) })}
											</span>
										</Link>
									</li>
								))}
							</ul>
						</section>
					)}
					{results && results.messages.length > 0 && (
						<section aria-label={t("messages")}>
							<h2>{t("messages")}</h2>
							<ul className="doc-list found">
								{results.messages.map((message) => (
									<li key={message.id}>
										<Link href={projectPath(`/room?id=${message.roomId}&m=${message.id}`)}>
											<span className="clamp">{message.body}</span>
											<span className="muted" title={fullDate(message.createdAt)}>
												{nameOf(message.authorId)} · {where(message.roomId)} · {ago(message.createdAt)}
											</span>
										</Link>
									</li>
								))}
							</ul>
						</section>
					)}
				</div>
			</div>
		</div>
	);
}

function where(roomId: number): string {
	const room = state.boot?.rooms.find((r) => r.id === roomId);
	if (!room) return "?";
	return room.kind === "channel" ? `#${room.name}` : roomTitle(room);
}
