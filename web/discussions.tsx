"use client";

import Link from "next/link";
import { useState } from "react";
import type { Member, Room } from "./shared.ts";
import { AddAgent, Invite, NewChannel } from "./dialogs.tsx";
import { fullDate, shortTime, t } from "./i18n.ts";
import { plain } from "./markdown.tsx";
import { WriteTo } from "./people.tsx";
import { Projects } from "./projects.tsx";
import { memberById, nameOf, partner, projectPath, roomTitle, useStore } from "./store.ts";
import { Avatar, Choices, Icon, Top, forget, useKeptScroll } from "./ui.tsx";

/** A phone's first screen: every conversation, the latest first. Seeing it marks nothing as read. */
export function Discussions() {
	const { boot } = useStore();
	const list = useKeptScroll("discussions");
	const [open, setOpen] = useState<"projects" | "add" | "channel" | "write" | "invite" | "agent" | null>(
		null,
	);
	if (!boot) return null;
	const close = () => setOpen(null);
	// An empty private chat says nothing yet. Channels are places, so they stay.
	const rooms = boot.rooms
		.filter((room) => room.kind === "channel" || room.last)
		.sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0) || a.name.localeCompare(b.name));
	return (
		<div className="page">
			<Top
				title={
					<button
						type="button"
						className="heading-button project"
						aria-haspopup="dialog"
						aria-label={t("projects") + " · " + boot.space.name}
						onClick={() => setOpen("projects")}
					>
						<span className="clamp one">{boot.space.name}</span>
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

/** The picture of a conversation: its other side, or a # for a channel. */
export function RoomIcon({ room }: { room: Room }) {
	const other = partner(room);
	if (other) return <Avatar member={other} />;
	return <span className="avatar tile">{room.kind === "channel" ? "#" : "↔"}</span>;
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
	// In a private chat, only my own messages need a name.
	const who = mine
		? t("fromYou")
		: other
			? ""
			: `${memberById(author?.ownerId ?? null)?.name ?? author?.name}${"\u00a0"}:`;
	return (
		<Link href={projectPath(`/room?id=${room.id}`)} className={`line tall ${unread ? "unread" : ""}`}>
			<RoomIcon room={room} />
			<span className="grow">
				<span className="line-head">
					<span className="line-name">
						{roomTitle(room)}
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
					{unread && <span className="dot" role="img" aria-label={t("newMessages")} />}
				</span>
			</span>
		</Link>
	);
}
