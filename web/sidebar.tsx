"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Member, Room } from "./shared.ts";
import { Projects } from "./projects.tsx";
import { AddAgent, Invite, NewChannel, Profile, Settings } from "./dialogs.tsx";
import { BarEdge, FoldNav } from "./bars.tsx";
import { t } from "./i18n.ts";
import { projectPath, attempt, openDm, partner, roomTitle, useStore, waitingCount } from "./store.ts";
import { usePlace } from "./place.ts";
import { Avatar, Icon } from "./ui.tsx";

const unread = (room: Room | undefined) => room !== undefined && room.lastMessageId > room.lastReadId;

export function Sidebar({ onNavigate }: { onNavigate: () => void }) {
	const { boot } = useStore();
	const router = useRouter();
	const path = usePlace();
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
			router.push(projectPath(`/room?id=${room.id}`));
			onNavigate();
		});

	return (
		<nav className="sidebar">
			<BarEdge name="nav" />
			<button
				type="button"
				className="space-name row"
				title={boot.space.name}
				aria-label={t("projects") + " · " + boot.space.name}
				aria-haspopup="dialog"
				onClick={() => setDialog("projects")}
			>
				<img src="/icon.svg" alt="" width="28" height="28" />
				<span className="grow">
					{boot.space.name}
					<small>{people.length === 1 ? t("onePerson") : t("projectCount", { n: people.length })}</small>
				</span>
				<Icon name="chevron" />
			</button>
			{dialog === "projects" && <Projects onClose={close} />}
			<div className="nav-scroll">
				<div className="nav-group">
					<Item current={path} onVisit={onNavigate} to="/waiting" title={t("forYou")}>
						<Icon name="inbox" />
						<span className="grow">{t("forYou")}</span>
						{forMe > 0 && <span className="count">{forMe}</span>}
					</Item>
					<Item current={path} onVisit={onNavigate} to="/search" title={t("search")}>
						<Icon name="search" />
						<span className="grow">{t("search")}</span>
					</Item>
					<Item current={path} onVisit={onNavigate} to="/docs" title={t("docs")}>
						<Icon name="doc" />
						<span className="grow">{t("docs")}</span>
					</Item>
					<Item current={path} onVisit={onNavigate} to="/mockups" title={t("mockups")}>
						<Icon name="mockup" />
						<span className="grow">{t("mockups")}</span>
					</Item>
					<Item current={path} onVisit={onNavigate} to="/pushes" title={t("pushes")}>
						<Icon name="push" />
						<span className="grow">{t("pushes")}</span>
					</Item>
				</div>
				<div className="nav-group">
					<GroupTitle text={t("channels")} action={t("newChannel")} onAction={() => setDialog("channel")} />
					{channels.map((room) => (
						<Item
							current={path}
							onVisit={onNavigate}
							key={room.id}
							to={`/room?id=${room.id}`}
							new={unread(room)}
							title={roomTitle(room)}
						>
							<span className="hash" aria-hidden="true">
								#<span className="only-compact">{Array.from(room.name)[0]}</span>
							</span>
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
									{agent.ownerId === boot.me.id && (
										<button
											type="button"
											className="quiet square"
											aria-label={t("manageAgent", { name: agent.name })}
											title={t("manageAgent", { name: agent.name })}
											onClick={() => setManaged(agent.id)}
										>
											<Icon name="gear" />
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
								onVisit={onNavigate}
								key={room.id}
								to={`/room?id=${room.id}`}
								new={unread(room)}
								title={roomTitle(room)}
							>
								<span className="hash only-compact" aria-hidden="true">
									↔
								</span>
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
	onVisit: () => void;
	children: ReactNode;
}

function Item(props: ItemProps) {
	return (
		<Link
			href={projectPath(props.to)}
			title={props.title}
			className={`nav-item ${props.new ? "unread" : ""}`}
			aria-current={props.current === props.to ? "page" : undefined}
			onNavigate={props.onVisit}
		>
			{props.children}
			{props.new && <span className="dot" role="img" aria-label={t("newMessages")} />}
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
	return (
		<button
			type="button"
			className={`nav-item ${member.kind === "agent" ? "nested" : ""} ${isNew ? "unread" : ""}`}
			aria-current={room && props.current === `/room?id=${room.id}` ? "page" : undefined}
			title={member.name}
			onClick={() => props.onOpen(member)}
		>
			<Avatar member={member} size="small" />
			<span className="grow">
				{member.name}
				{member.ownerId && " · " + boot?.members.find((m) => m.id === member.ownerId)?.name}
			</span>
			{isMe && <span className="muted">{t("you")}</span>}
			{member.waiting > 0 && (isMe || member.ownerId === boot?.me.id) && (
				<span className="count" title={t("waitingCount", { n: member.waiting })}>
					{member.waiting}
					<span className="sr-only"> {t("waitingCount", { n: member.waiting })}</span>
				</span>
			)}
			{isNew && <span className="dot" role="img" aria-label={t("newMessages")} />}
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
