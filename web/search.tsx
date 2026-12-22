"use client";

import { useEffect } from "react";
import Link from "next/link";
import type { SearchResults } from "./shared.ts";
import { ago, fullDate, t } from "./i18n.ts";
import { plain } from "./markdown.tsx";
import { matches } from "./people.tsx";
import { RoomIcon } from "./discussions.tsx";
import { api, attempt, excerpt, nameOf, openDm, projectPath, roomLabel, useStore } from "./store.ts";
import { Empty, Icon, MemberLine, Top, useGo, useKept, useKeptScroll, usePhone } from "./ui.tsx";

export function SearchView() {
	useStore();
	const phone = usePhone();
	const [query, setQuery] = useKept("search", "");
	const [results, setResults] = useKept<SearchResults | null>("found", null);
	const list = useKeptScroll("search");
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

	if (phone)
		return (
			<div className="page">
				<Top
					back
					field={
						<div className="search">
							<Icon name="search" />
							<input
								type="search"
								// Coming back to the results, the keyboard would hide them.
								autoFocus={!query}
								value={query}
								maxLength={200}
								placeholder={t("searchShort")}
								aria-label={t("searchShort")}
								enterKeyHint="search"
								onChange={(event) => setQuery(event.currentTarget.value)}
								onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
							/>
						</div>
					}
				/>
				<div className="scroll" {...list}>
					{wanted ? (
						<Found query={wanted} results={results} />
					) : (
						<Empty icon="search" title={t("searchPhoneHint")} />
					)}
				</div>
			</div>
		);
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
					{!results && <Empty icon="search" title={t("searchHint")} />}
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
											<span className="clamp">{excerpt(message)}</span>
											<span className="muted" title={fullDate(message.createdAt)}>
												{nameOf(message.authorId)} · {roomLabel(message.roomId)} · {ago(message.createdAt)}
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

/** A phone's results. Names come first, as they are known without asking the server. */
function Found({ query, results }: { query: string; results: SearchResults | null }) {
	const { boot } = useStore();
	const go = useGo();
	const channels = (boot?.rooms ?? []).filter(
		(room) => room.kind === "channel" && matches({ name: room.name, handle: "" }, query),
	);
	const members = (boot?.members ?? []).filter((member) => !member.removed && matches(member, query));
	const { docs = [], messages = [] } = results ?? {};
	if (results && channels.length + members.length + docs.length + messages.length === 0)
		return <Empty title={t("noResults")} />;
	return (
		<>
			{channels.length + members.length > 0 && (
				<section aria-label={t("chatsTab")}>
					<h2>{t("chatsTab")}</h2>
					<ul className="lines">
						{channels.map((room) => (
							<li key={room.id}>
								<Link className="line tall" href={projectPath(`/room?id=${room.id}`)}>
									<RoomIcon room={room} />
									<span className="grow">
										<span className="line-name wrap">{room.name}</span>
										{room.topic && <span className="line-text">{room.topic}</span>}
									</span>
								</Link>
							</li>
						))}
						{members.map((member) => (
							<li key={member.id}>
								<MemberLine
									member={member}
									onPick={() => void attempt(async () => go(`/room?id=${(await openDm(member)).id}`))}
								/>
							</li>
						))}
					</ul>
				</section>
			)}
			{docs.length > 0 && (
				<section aria-label={t("docs")}>
					<h2>{t("docs")}</h2>
					<ul className="lines">
						{docs.map((doc) => (
							<li key={doc.id}>
								<Link className="line" href={projectPath(`/docs?id=${doc.id}`)}>
									<Icon name="doc" />
									<span className="grow">
										<span className="line-name wrap">{doc.title}</span>
										<span className="line-text">
											{[doc.folder, ago(doc.updatedAt)].filter(Boolean).join(" · ")}
										</span>
									</span>
								</Link>
							</li>
						))}
					</ul>
				</section>
			)}
			{messages.length > 0 && (
				<section aria-label={t("messages")}>
					<h2>{t("messages")}</h2>
					<ul className="lines ruled">
						{messages.map((message) => (
							<li key={message.id}>
								<Link className="line" href={projectPath(`/room?id=${message.roomId}&m=${message.id}`)}>
									<span className="grow">
										<span className="line-text">
											{nameOf(message.authorId)} · {roomLabel(message.roomId)} · {ago(message.createdAt)}
										</span>
										<span className="clamp">{plain(excerpt(message))}</span>
									</span>
								</Link>
							</li>
						))}
					</ul>
				</section>
			)}
		</>
	);
}
