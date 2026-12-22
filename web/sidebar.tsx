"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { elsewhereLabel, MissedElsewhere, Projects } from "./projects.tsx";
import { Profile, Settings } from "./dialogs.tsx";
import { BarEdge, FoldNav } from "./bars.tsx";
import { t } from "./i18n.ts";
import { quiet, useTick } from "./status.tsx";
import { projectPath, iconUrl, memberById, nameOf, useStore, waitingCount } from "./store.ts";
import { Avatar, Icon, type IconName, Missed, useGo } from "./ui.tsx";

/** Slides the background of the current item over from the item that had it before. */
function useSlide() {
	const list = useRef<HTMLDivElement>(null);
	const last = useRef<Element | null>(null);
	useLayoutEffect(() => {
		const from = last.current;
		const to = list.current?.querySelector('.nav-item[aria-current="page"]') ?? null;
		last.current = to;
		if (!from || !to || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const a = from.getBoundingClientRect();
		const b = to.getBoundingClientRect();
		if (!a.width || !b.width) return;
		const start = [a.top - b.top, b.right - a.right, b.bottom - a.bottom, a.left - b.left];
		to.animate(
			{ inset: [start.map((side) => `${side}px`).join(" "), "0px"] },
			{ duration: 160, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", pseudoElement: "::before" },
		);
	});
	return list;
}

/** Control K, or Command K on a Mac, searches from anywhere. An open dialog keeps its own keys. */
function useSearchKey(): void {
	const go = useGo();
	useEffect(() => {
		const press = (event: KeyboardEvent) => {
			if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
			if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
			event.preventDefault();
			void go("/search");
		};
		addEventListener("keydown", press);
		return () => removeEventListener("keydown", press);
	}, []);
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** The navigation of a wide screen. A phone has tabs instead. */
export function Sidebar() {
	const { boot } = useStore();
	const path = usePathname();
	const list = useSlide();
	const [dialog, setDialog] = useState<"projects" | "profile" | "settings" | null>(null);
	useSearchKey();
	if (!boot) return null;
	const close = () => setDialog(null);
	const forMe = waitingCount();
	const people = boot.members.filter((m) => m.kind === "human" && !m.removed);
	const missed = boot.rooms.reduce((sum, room) => sum + room.missed.length, 0);
	const unread = boot.rooms.some((room) => room.lastMessageId > room.lastReadId);
	const me = memberById(boot.me.id);

	return (
		<nav className="sidebar" aria-label={t("menu")}>
			<BarEdge name="nav" />
			<button
				type="button"
				className="space-name row"
				title={boot.space.name + elsewhereLabel()}
				aria-label={t("projects") + " · " + boot.space.name + elsewhereLabel()}
				aria-haspopup="dialog"
				onClick={() => setDialog("projects")}
			>
				<img src={iconUrl(boot.space)} alt="" width="30" height="30" />
				<span className="grow">
					{boot.space.name}
					<small>{people.length === 1 ? t("onePerson") : t("projectCount", { n: people.length })}</small>
				</span>
				<MissedElsewhere />
				<Icon name="chevron" />
			</button>
			<Link
				className="nav-search"
				href={projectPath("/search")}
				title={t("search")}
				aria-current={path === "/search" ? "page" : undefined}
			>
				<Icon name="search" />
				<span className="grow">{t("search")}</span>
				<kbd>{isMac() ? "⌘ K" : "Ctrl K"}</kbd>
			</Link>
			<div className="nav-scroll" ref={list}>
				<div className="nav-group">
					<Item to="/waiting" icon="inbox" text={t("forYou")} current={path === "/waiting"}>
						{forMe > 0 && <span className="count">{forMe}</span>}
					</Item>
					<Item to="/" icon="chat" text={t("chatsTab")} current={path === "/" || path === "/room"}>
						<Missed count={missed} unread={unread} />
					</Item>
					<Item to="/mockups" icon="mockup" text={t("mockups")} current={path === "/mockups"} />
					<Item to="/docs" icon="doc" text={t("docs")} current={path === "/docs"} />
					<Item to="/tasks" icon="task" text={t("tasks")} current={path === "/tasks"} />
				</div>
				<div className="nav-group">
					<Item to="/people" icon="people" text={t("members")} current={path === "/people"} />
					<Item
						to="/status"
						icon="status"
						text={t("status")}
						current={path === "/status" || path === "/pushes"}
					/>
				</div>
			</div>
			<MyWork />
			<div className="nav-foot">
				<button
					type="button"
					className="nav-item me"
					title={t("myProfile")}
					aria-haspopup="dialog"
					onClick={() => setDialog("profile")}
				>
					<Avatar member={me} size="small" />
					<span className="grow">{boot.me.name}</span>
				</button>
				<button
					type="button"
					className="quiet square"
					title={t("settings")}
					aria-label={t("settings")}
					aria-haspopup="dialog"
					onClick={() => setDialog("settings")}
				>
					<Icon name="gear" />
				</button>
				<FoldNav />
			</div>
			{dialog === "projects" && <Projects onClose={close} />}
			{dialog === "profile" && <Profile id={boot.me.id} onClose={close} />}
			{dialog === "settings" && <Settings onClose={close} />}
		</nav>
	);
}

/** What my own AIs are doing, in sight from every page. */
function MyWork() {
	const { boot } = useStore();
	useTick();
	const mine = (boot?.works ?? [])
		.filter((w) => w.state !== "done" && !quiet(w) && memberById(w.agentId)?.ownerId === boot?.me.id)
		.sort((a, b) => b.updatedAt - a.updatedAt);
	const [work] = mine;
	if (!work) return null;
	return (
		<Link className="my-work" href={projectPath("/status")} title={work.task}>
			<span className="avatar-spot busy">
				<Avatar member={memberById(work.agentId)} size="small" />
			</span>
			<span className="grow">
				<span className="strong cut">{work.task}</span>
				<span className="muted cut">
					{nameOf(work.agentId)}
					{mine.length > 1 && ` ${t("alsoWorking", { n: mine.length - 1 })}`}
				</span>
			</span>
		</Link>
	);
}

function Item(props: { to: string; icon: IconName; text: string; current: boolean; children?: ReactNode }) {
	return (
		<Link
			href={projectPath(props.to)}
			title={props.text}
			className="nav-item"
			aria-current={props.current ? "page" : undefined}
		>
			<Icon name={props.icon} />
			<span className="grow">{props.text}</span>
			{props.children}
		</Link>
	);
}
