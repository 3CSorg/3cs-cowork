"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { t } from "./i18n.ts";
import { elsewhereLabel, MissedElsewhere, Projects } from "./projects.tsx";
import { memberById, projectPath, useStore } from "./store.ts";
import { Avatar, Icon, forget } from "./ui.tsx";

/** The top of a phone's tabs: the project, the name of the tab, and what is the same in all of them. */
export function FirstTop({ title, children }: { title: string; children?: ReactNode }) {
	const { boot } = useStore();
	const [projects, setProjects] = useState(false);
	if (!boot) return null;
	return (
		<header className="top home">
			<div className="grow">
				<button
					type="button"
					className="heading-button project"
					aria-haspopup="dialog"
					aria-label={t("projects") + " · " + boot.space.name + elsewhereLabel()}
					onClick={() => setProjects(true)}
				>
					<span className="clamp one">{boot.space.name}</span>
					<Icon name="chevron" />
					<MissedElsewhere />
				</button>
				<h1>{title}</h1>
			</div>
			{children}
			<Link
				className="quiet square"
				href={projectPath("/search")}
				aria-label={t("search")}
				onClick={() => forget("search", "found", "scroll search")}
			>
				<Icon name="search" />
			</Link>
			<Link className="quiet square account" href={projectPath("/more")} aria-label={t("account")}>
				<Avatar member={memberById(boot.me.id)} />
			</Link>
			{projects && <Projects onClose={() => setProjects(false)} />}
		</header>
	);
}

/** Adds something to the list below. */
export function AddToTop({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<button type="button" className="quiet square" aria-label={label} onClick={onClick}>
			<Icon name="plus" />
		</button>
	);
}
