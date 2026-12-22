"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import type { Member, Room } from "./shared.ts";
import { elsewhereLabel, MissedElsewhere, Projects } from "./projects.tsx";
import { AddAgent, Invite, NewChannel, Profile, Settings } from "./dialogs.tsx";
import { BarEdge, FoldNav } from "./bars.tsx";
import { t } from "./i18n.ts";
import {
	projectPath,
	roomPictureUrl,
	attempt,
	iconUrl,
	memberById,
	nameOf,
	openDm,
	partner,
	roomTitle,
	useStore,
	waitingCount,
} from "./store.ts";
import { usePlace } from "./place.ts";
import { AgentPair, Avatar, Icon, Missed, useGo } from "./ui.tsx";

const unread = (room: Room | undefined) => room !== undefined && room.lastMessageId > room.lastReadId;

/** Slides the blue of the current item over from the item that had it before. */
function useSlide() {
	const list = useRef<HTMLDivElement>(null);
	const last = useRef<Element | null>(null);
	// After every render, as a new private chat can get its item later than its address.
	useLayoutEffect(() => {
		const from = last.current;
		const to = list.current?.querySelector('.nav-item[aria-current="page"]') ?? null;
		last.current = to;
		if (!from || !to || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const a = from.getBoundingClientRect();
		const b = to.getBoundingClientRect();
		// Gone, or inside the closed list of agents.
		if (!a.width || !b.width) return;
		const start = [a.top - b.top, b.right - a.right, b.bottom - a.bottom, a.left - b.left];
		to.animate(
			{ inset: [start.map((side) => `${side}px`).join(" "), "0px"] },
			{ duration: 100, easing: "ease-out", pseudoElement: "::before" },
		);
	});
	return list;
}

/** The navigation of a wide screen. A phone has lists instead. */
export function Sidebar() {
	const { boot } = useStore();
	const go = useGo();
	const path = usePlace();
	const list = useSlide();
	const [dialog, setDialog] = useState<"projects" | "channel" | "agent" | "invite" | "settings" | null>(null);
	const [managed, setManaged] = useState<number | null>(null);
	if (!boot) {
		return null;
	}
	const close = () => setDialog(null);
	const forMe = waitingCount();

	const channels = boot.rooms.filter((r) => r.kind === "channel");
	const between = boot.rooms.filter((r) => r.kind === "dm" && !partner(r));
	const active = boot.members.filter((m) => !m.removed);
	const people = active
		.filter((m) => m.kind === "human")
		.sort((a, b) => Number(b.id === boot.me.id) - Number(a.id === boot.me.id));
	const agents = active.filter((m) => m.kind === "agent");

	const open = (member: Member) =>
		void attempt(async () => {
			const room = await openDm(member);
			await go(`/room?id=${room.id}`);
		});

	return (
		<nav className="sidebar">
			<BarEdge name="nav" />
			<button
				type="button"
				className="space-name row"
				title={boot.space.name + elsewhereLabel()}
				aria-label={t("projects") + " · " + boot.space.name + elsewhereLabel()}
				aria-haspopup="dialog"
				onClick={() => setDialog("projects")}
			>
				<img src={iconUrl(boot.space)} alt="" width="28" height="28" />
				<span className="grow">
					{boot.space.name}
					<small>{people.length === 1 ? t("onePerson") : t("projectCount", { n: people.length })}</small>
				</span>
				<MissedElsewhere />
				<Icon name="chevron" />
			</button>
			{dialog === "projects" && <Projects onClose={close} />}
			<div className="nav-scroll" ref={list}>
				<div className="nav-group">
					<Item current={path} to="/waiting" title={t("forYou")}>
						<Icon name="inbox" />
						<span className="grow">{t("forYou")}</span>
						{forMe > 0 && <span className="count">{forMe}</span>}
					</Item>
					<Item current={path} to="/status" title={t("status")}>
						<Icon name="status" />
						<span className="grow">{t("status")}</span>
					</Item>
					<Item current={path} to="/search" title={t("search")}>
						<Icon name="search" />
						<span className="grow">{t("search")}</span>
					</Item>
					<Item current={path} to="/docs" title={t("docs")}>
						<Icon name="doc" />
						<span className="grow">{t("docs")}</span>
					</Item>
					<Item current={path} to="/mockups" title={t("mockups")}>
						<Icon name="mockup" />
						<span className="grow">{t("mockups")}</span>
					</Item>
					<Item current={path} to="/pushes" title={t("pushes")}>
						<Icon name="push" />
						<span className="grow">{t("pushes")}</span>
					</Item>
				</div>
				<div className="nav-group">
					<GroupTitle text={t("channels")} action={t("newChannel")} onAction={() => setDialog("channel")} />
					{channels.map((room) => (
						<Item
							current={path}
							key={room.id}
							to={`/room?id=${room.id}`}
							new={unread(room)}
							missed={room.missed.length}
							title={roomTitle(room)}
						>
							{room.picture ? (
								<img className="avatar small" src={roomPictureUrl(room)!} alt="" />
							) : (
								<>
									<span className="hash" aria-hidden="true">
										#
									</span>
									<span className="channel-tile only-compact" aria-hidden="true">
										{Array.from(room.name)[0]}
									</span>
								</>
							)}
							<span className="grow">{room.name}</span>
						</Item>
					))}
				</div>
				<div className="nav-group">
					<GroupTitle text={t("people")} action={t("invite")} onAction={() => setDialog("invite")} />
					{people.map((person) => (
						<Person key={person.id} member={person} current={path} onOpen={open} />
					))}
					{agents.length > 0 && (
						<details>
							<summary className="agent-toggle" title={t("directAgents")}>
								<span>{t("directAgents")}</span>
							</summary>
							{agents.map((agent) => (
								<div key={agent.id} className="nav-agent">
									<Person member={agent} current={path} onOpen={open} />
									{agent.ownerId === boot.me.id ? (
										<button
											type="button"
											className="quiet square"
											aria-label={t("manageAgent", { name: agent.name })}
											title={t("manageAgent", { name: agent.name })}
											onClick={() => setManaged(agent.id)}
										>
											<Icon name="gear" />
										</button>
									) : (
										// Someone else's: their picture instead, which opens the agent's profile.
										<button
											type="button"
											className="quiet square"
											aria-label={`${agent.name} · ${t("agentOf", { owner: nameOf(agent.ownerId) })}`}
											title={t("agentOf", { owner: nameOf(agent.ownerId) })}
											onClick={() => setManaged(agent.id)}
										>
											<Avatar member={memberById(agent.ownerId)} size="small" />
										</button>
									)}
								</div>
							))}
						</details>
					)}
					<button
						type="button"
						className="nav-item nested muted"
						title={t("addAgent")}
						onClick={() => setDialog("agent")}
					>
						<Icon name="plus" />
						<span className="grow">{t("addAgent")}</span>
					</button>
				</div>
				{between.length > 0 && (
					<div className="nav-group">
						<GroupTitle text={t("agentChats")} />
						{between.map((room) => (
							<Item
								current={path}
								key={room.id}
								to={`/room?id=${room.id}`}
								new={unread(room)}
								missed={room.missed.length}
								title={roomTitle(room)}
							>
								<AgentPair room={room} />
								<span className="grow">{roomTitle(room)}</span>
							</Item>
						))}
					</div>
				)}
			</div>
			<div className="nav-foot">
				<button
					type="button"
					className="nav-item settings"
					title={t("settings")}
					onClick={() => setDialog("settings")}
				>
					<Icon name="gear" />
					<span className="grow">{t("settings")}</span>
				</button>
				<FoldNav />
			</div>
			{dialog === "channel" && <NewChannel onClose={close} />}
			{dialog === "agent" && <AddAgent onClose={close} />}
			{dialog === "invite" && <Invite onClose={close} />}
			{dialog === "settings" && <Settings onClose={close} />}
			{managed !== null && <Profile key={managed} id={managed} onClose={() => setManaged(null)} />}
		</nav>
	);
}

interface ItemProps {
	to: string;
	title: string;
	current: string;
	new?: boolean;
	missed?: number;
	children: ReactNode;
}

function Item(props: ItemProps) {
	return (
		<Link
			href={projectPath(props.to)}
			title={props.title}
			className={`nav-item ${props.new ? "unread" : ""}`}
			aria-current={props.current === props.to ? "page" : undefined}
		>
			{props.children}
			<Missed count={props.missed ?? 0} unread={props.new ?? false} />
		</Link>
	);
}

/** A person or agent. Opens the private chat with them. Yours is shared with your agents. */
function Person(props: { member: Member; current: string; onOpen: (member: Member) => void }) {
	const { boot } = useStore();
	const { member } = props;
	const isMe = member.id === boot?.me.id;
	const room = boot?.rooms.find((r) => partner(r)?.id === member.id);
	const isNew = unread(room);
	const waits = member.waiting > 0 && (isMe || member.ownerId === boot?.me.id);
	return (
		<button
			type="button"
			className={`nav-item ${member.kind === "agent" ? "nested" : ""} ${isNew ? "unread" : ""}`}
			aria-current={room && props.current === `/room?id=${room.id}` ? "page" : undefined}
			title={
				member.ownerId ? `${member.name} · ${t("agentOf", { owner: nameOf(member.ownerId) })}` : member.name
			}
			onClick={() => props.onOpen(member)}
		>
			<Avatar member={member} size="small" />
			<span className="grow">
				{member.name}
				{member.ownerId && " · " + boot?.members.find((m) => m.id === member.ownerId)?.name}
			</span>
			{isMe && <span className="muted">{t("you")}</span>}
			{waits && (
				<span className="count" title={t("waitingCount", { n: member.waiting })}>
					{member.waiting}
					<span className="sr-only"> {t("waitingCount", { n: member.waiting })}</span>
				</span>
			)}
			{/* One number at most: what waits for them comes first. */}
			<Missed count={waits ? 0 : (room?.missed.length ?? 0)} unread={isNew} />
		</button>
	);
}

function GroupTitle(props: { text: string; action?: string; onAction?: () => void }) {
	return (
		<div className="nav-title">
			<h2>{props.text}</h2>
			{props.action && (
				<button
					type="button"
					className="quiet square"
					aria-label={props.action}
					title={props.action}
					onClick={props.onAction}
				>
					<Icon name="plus" />
				</button>
			)}
		</div>
	);
}
