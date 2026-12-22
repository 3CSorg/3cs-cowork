"use client";

import Link from "next/link";
import { useState } from "react";
import type { Member, Room } from "./shared.ts";
import { BarEdge } from "./bars.tsx";
import { AddAgent, Invite, NewChannel } from "./dialogs.tsx";
import { AddToTop, FirstTop } from "./first-top.tsx";
import { fullDate, shortTime, t } from "./i18n.ts";
import { plain } from "./markdown.tsx";
import { WriteTo } from "./people.tsx";
import { RoomView } from "./room.tsx";
import {
	attempt,
	memberById,
	nameOf,
	openDm,
	partner,
	projectPath,
	roomPictureUrl,
	roomTitle,
	useStore,
} from "./store.ts";
import { AgentPair, Avatar, Choices, Icon, Missed, useGo, useKeptScroll, usePhone } from "./ui.tsx";

/** On a wide screen: the conversations, with the open one beside them. */
export function ChatsView({ id, target }: { id: number; target: number | null }) {
	return (
		<div className="chats">
			<div className="chat-list">
				<Discussions openId={id} />
			</div>
			<BarEdge name="chats" />
			<div className="chat-open">
				<RoomView key={id} id={id} target={target} />
			</div>
		</div>
	);
}

/** Every conversation, the latest first. Seeing it marks nothing as read. */
export function Discussions({ openId }: { openId?: number }) {
	const { boot } = useStore();
	const go = useGo();
	const phone = usePhone();
	const list = useKeptScroll("discussions", true, true);
	const [open, setOpen] = useState<"add" | "channel" | "write" | "invite" | "agent" | null>(null);
	if (!boot) return null;
	const close = () => setOpen(null);
	const openNotes = async (me: Member) => go(`/room?id=${(await openDm(me)).id}`);
	// An empty private chat says nothing yet. Channels are places, so they stay.
	const rooms = boot.rooms
		.filter((room) => room.kind === "channel" || room.last || room.id === openId)
		.sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0) || a.name.localeCompare(b.name));
	const between = rooms.filter((room) => room.kind === "dm" && !partner(room));
	const mine = rooms.filter((room) => !between.includes(room));
	const me = memberById(boot.me.id);
	const hasNotes = mine.some((room) => partner(room) === me);
	const lines = (some: Room[]) =>
		some.map((room) => (
			<li key={room.id}>
				<RoomLine room={room} current={room.id === openId} />
			</li>
		));
	return (
		<div className="page">
			{phone ? (
				<FirstTop title={t("chatsTab")}>
					<AddToTop label={t("add")} onClick={() => setOpen("add")} />
				</FirstTop>
			) : (
				<header className="page-head row">
					<h1 className="grow">{t("chatsTab")}</h1>
					<button
						type="button"
						className="quiet square"
						aria-label={t("add")}
						title={t("add")}
						onClick={() => setOpen("add")}
					>
						<Icon name="plus" />
					</button>
				</header>
			)}
			<div className="scroll" {...list}>
				<ul className="lines">
					{lines(mine)}
					{me && !hasNotes && (
						<li>
							<button type="button" className="line tall" onClick={() => void attempt(() => openNotes(me))}>
								<Avatar member={me} />
								<span className="grow">
									<span className="line-name">{t("yourNotes")}</span>
									<span className="line-text">{t("selfEmpty")}</span>
								</span>
							</button>
						</li>
					)}
				</ul>
				{between.length > 0 && (
					<section className="line-group" aria-label={t("agentChats")}>
						<h2>{t("agentChats")}</h2>
						<ul className="lines">{lines(between)}</ul>
					</section>
				)}
			</div>
			{open === "add" && (
				<Choices
					title={t("add")}
					onClose={close}
					items={[
						{ icon: "hash", label: t("newChannel"), action: () => setOpen("channel") },
						{ icon: "edit", label: t("writeToSomeone"), action: () => setOpen("write") },
						{ icon: "person", label: t("invite"), action: () => setOpen("invite") },
						{ icon: "plus", label: t("addAgent"), action: () => setOpen("agent") },
					]}
				/>
			)}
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
	if (room.kind === "channel")
		return (
			<span className="avatar tile">
				<Icon name="hash" />
			</span>
		);
	return <AgentPair room={room} />;
}

const agentOwner = (member: Member | undefined) =>
	member?.kind === "agent" ? t("agentOf", { owner: nameOf(member.ownerId) }) : "";

function RoomLine({ room, current }: { room: Room; current: boolean }) {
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
		<Link
			href={projectPath(`/room?id=${room.id}`)}
			className={`line tall ${unread ? "unread" : ""}`}
			aria-current={current ? "page" : undefined}
		>
			<RoomIcon room={room} />
			<span className="grow">
				<span className="line-head">
					<span className="line-name">
						{notes ? t("yourNotes") : roomTitle(room)}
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
