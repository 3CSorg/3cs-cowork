"use client";

import Link from "next/link";
import { useState } from "react";
import type { Member, Room } from "./shared.ts";
import { AddAgent, Invite, NewChannel } from "./dialogs.tsx";
import { fullDate, shortTime, t } from "./i18n.ts";
import { plain } from "./markdown.tsx";
import { WriteTo } from "./people.tsx";
import { elsewhereLabel, MissedElsewhere, Projects } from "./projects.tsx";
import {
	attempt,
	iconUrl,
	memberById,
	nameOf,
	openDm,
	partner,
	projectPath,
	roomPictureUrl,
	roomTitle,
	useStore,
} from "./store.ts";
import { AgentPair, Avatar, Choices, Icon, Missed, Top, forget, useGo, useKeptScroll } from "./ui.tsx";

/** A phone's first screen: every conversation, the latest first. Seeing it marks nothing as read. */
export function Discussions() {
	const { boot } = useStore();
	const go = useGo();
	const list = useKeptScroll("discussions");
	const [open, setOpen] = useState<"projects" | "add" | "channel" | "write" | "invite" | "agent" | null>(
		null,
	);
	if (!boot) return null;
	const close = () => setOpen(null);
	const openNotes = async (me: Member) => go(`/room?id=${(await openDm(me)).id}`);
	// An empty private chat says nothing yet. Channels are places, so they stay.
	const rooms = boot.rooms
		.filter((room) => room.kind === "channel" || room.last)
		.sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0) || a.name.localeCompare(b.name));
	const me = memberById(boot.me.id);
	const hasNotes = rooms.some((room) => partner(room) === me);
	return (
		<div className="page">
			<Top
				title={
					<button
						type="button"
						className="heading-button project"
						aria-haspopup="dialog"
						aria-label={t("projects") + " · " + boot.space.name + elsewhereLabel()}
						onClick={() => setOpen("projects")}
					>
						{boot.space.icon && <img src={iconUrl(boot.space)} alt="" width="28" height="28" />}
						<span className="clamp one">{boot.space.name}</span>
						<MissedElsewhere />
						<Icon name="chevron" />
					</button>
				}
			>
				<Link
					className="quiet square"
					href={projectPath("/search")}
					aria-label={t("search")}
					onClick={() => forget("search", "found", "scroll search")}
				>
					<Icon name="search" />
				</Link>
				<button type="button" className="quiet square" aria-label={t("add")} onClick={() => setOpen("add")}>
					<Icon name="plus" />
				</button>
			</Top>
			<div className="scroll" {...list}>
				<ul className="lines">
					{rooms.map((room) => (
						<li key={room.id}>
							<RoomLine room={room} />
						</li>
					))}
					{me && !hasNotes && (
						<li>
							<button type="button" className="line tall" onClick={() => void attempt(() => openNotes(me))}>
								<Avatar member={me} />
								<span className="grow">
									<span className="line-name">
										{me.name} <span className="muted">{t("you")}</span>
									</span>
									<span className="line-text">{t("selfEmpty")}</span>
								</span>
							</button>
						</li>
					)}
				</ul>
			</div>
			{open === "add" && (
				<Choices
					title={t("add")}
					onClose={close}
					items={[
						{ icon: "chat", label: t("newChannel"), action: () => setOpen("channel") },
						{ icon: "edit", label: t("writeToSomeone"), action: () => setOpen("write") },
						{ icon: "person", label: t("invite"), action: () => setOpen("invite") },
						{ icon: "plus", label: t("addAgent"), action: () => setOpen("agent") },
					]}
				/>
			)}
			{open === "projects" && <Projects onClose={close} />}
			{open === "channel" && <NewChannel onClose={close} />}
			{open === "write" && <WriteTo onClose={close} />}
			{open === "invite" && <Invite onClose={close} />}
			{open === "agent" && <AddAgent onClose={close} />}
		</div>
	);
}

/** The picture of a conversation: its other side, its two agents, or a channel's own, or a #. */
export function RoomIcon({ room }: { room: Room }) {
	const other = partner(room);
	if (other) return <Avatar member={other} />;
	if (room.picture) return <img className="avatar" src={roomPictureUrl(room)!} alt="" />;
	if (room.kind === "channel") return <span className="avatar tile">#</span>;
	return <AgentPair room={room} />;
}

const agentOwner = (member: Member | undefined) =>
	member?.kind === "agent" ? t("agentOf", { owner: nameOf(member.ownerId) }) : "";

function RoomLine({ room }: { room: Room }) {
	const { boot } = useStore();
	const { last } = room;
	const other = partner(room);
	const unread = room.lastMessageId > room.lastReadId;
	const author = memberById(last?.authorId ?? null);
	const mine = author?.id === boot?.me.id;
	const notes = other?.id === boot?.me.id;
	// In a private chat between two, only my own messages need a name.
	const name = room.kind === "channel" ? (memberById(author?.ownerId ?? null) ?? author)?.name : author?.name;
	const who = mine ? t("fromYou") : other && !notes ? "" : `${name}${"\u00a0"}:`;
	return (
		<Link href={projectPath(`/room?id=${room.id}`)} className={`line tall ${unread ? "unread" : ""}`}>
			<RoomIcon room={room} />
			<span className="grow">
				<span className="line-head">
					<span className="line-name">
						{roomTitle(room)}
						{notes && <span className="muted"> {t("you")}</span>}
						{other?.kind === "agent" && <span className="muted"> {agentOwner(other)}</span>}
						{other?.removed && <span className="muted"> {t("removed")}</span>}
					</span>
					{last && (
						<time dateTime={new Date(last.createdAt).toISOString()} title={fullDate(last.createdAt)}>
							{shortTime(last.createdAt)}
						</time>
					)}
				</span>
				<span className="line-head">
					<span className="line-text">
						{last ? `${who} ${last.deleted ? t("messageDeleted") : plain(last.body)}` : t("noMessages")}
					</span>
					<Missed count={room.missed.length} unread={unread} />
				</span>
			</span>
		</Link>
	);
}
