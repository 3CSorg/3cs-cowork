"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { DocSummary, Push, Room } from "./shared.ts";
import { BarEdge } from "./bars.tsx";
import { ago, fullDate, t } from "./i18n.ts";
import { ExchangeBar } from "./room.tsx";
import { api, loadMessages, nameOf, projectPath, roomTitle, stuckRooms, update, useStore } from "./store.ts";

const WIDE = "(min-width: 1161px)";

function watchWidth(changed: () => void): () => void {
	const query = matchMedia(WIDE);
	query.addEventListener("change", changed);
	return () => query.removeEventListener("change", changed);
}

/** Beside a channel on a wide screen: what is moving in the rest of the project. */
export function Aside() {
	const wide = useSyncExternalStore(
		watchWidth,
		() => matchMedia(WIDE).matches,
		() => false,
	);
	return wide && <Panel />;
}

function Panel() {
	const { boot, docsVersion, pushes } = useStore();
	const [doubtful, setDoubtful] = useState<DocSummary[]>([]);

	// This panel is an extra, so a failure here is not worth a message.
	useEffect(() => {
		let current = true;
		api<DocSummary[]>("GET", "/docs?q=").then(
			(docs) => current && setDoubtful(docs.filter((doc) => doc.outdated.length > 0)),
			() => {},
		);
		return () => {
			current = false;
		};
	}, [docsVersion]);
	useEffect(() => {
		if (!pushes) {
			api<Push[]>("GET", "/pushes").then(
				(found) => update({ pushes: found }),
				() => {},
			);
		}
	}, [!pushes]);

	const stuck = stuckRooms();
	const talks = (boot?.rooms ?? [])
		.filter((room) => room.exchange?.status === "open" || stuck.includes(room))
		.sort((a, b) => b.lastMessageId - a.lastMessageId)
		.slice(0, 2);
	const push = pushes?.[0];
	const synced = boot?.sources.find((source) => source.github?.commits.length);
	const commit = push?.commits.at(-1) ?? synced?.github?.commits[0];
	if (talks.length + doubtful.length === 0 && !commit) {
		return null;
	}
	return (
		<>
			<BarEdge name="aside" />
			<aside className="aside" aria-label={t("aside")}>
				{talks.length > 0 && (
					<section>
						<h2>{t("agentChats")}</h2>
						{talks.map((room) => (
							<Talk key={room.id} room={room} />
						))}
					</section>
				)}
				{doubtful.length > 0 && (
					<section>
						<h2>{t("docsToCheck")}</h2>
						{doubtful.slice(0, 3).map((doc) => (
							<p key={doc.id}>
								<Link className="strong" href={projectPath(`/docs?id=${doc.id}`)}>
									{doc.title}
								</Link>
								<span className="muted">{doc.outdated.map((change) => change.label).join(", ")}</span>
							</p>
						))}
						{doubtful.length > 3 && (
							<Link className="more" href={projectPath("/docs")}>
								{t("allDocs")}
							</Link>
						)}
					</section>
				)}
				{commit && (
					<section>
						<h2>{t(push ? "lastPush" : "lastCommit")}</h2>
						<p>
							<Link className="strong clamp" href={projectPath("/pushes")}>
								{commit.message}
							</Link>
							<span className="muted">
								{push ? (
									<>
										{push.pusher || nameOf(push.ownerId)},{" "}
										<time dateTime={new Date(push.createdAt).toISOString()} title={fullDate(push.createdAt)}>
											{ago(push.createdAt)}
										</time>
									</>
								) : (
									commit.author
								)}{" "}
								<code>{commit.sha.slice(0, 7)}</code>
							</span>
						</p>
					</section>
				)}
			</aside>
		</>
	);
}

function Talk({ room }: { room: Room }) {
	const { threads } = useStore();
	const thread = threads.get(room.id);
	useEffect(() => {
		if (!thread) {
			loadMessages(room.id).catch(() => {});
		}
	}, [room.id, !thread]);
	const last = thread?.list.at(-1);
	return (
		<div className="talk">
			<Link className="strong" href={projectPath(`/room?id=${room.id}`)}>
				{roomTitle(room)}
			</Link>
			{last && (
				<p className="clamp">
					<span className="muted">{nameOf(last.authorId)}:</span> {last.body}
				</p>
			)}
			<ExchangeBar room={room} />
		</div>
	);
}
