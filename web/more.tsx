"use client";

import Link from "next/link";
import { useState } from "react";
import { Profile, Settings } from "./dialogs.tsx";
import { t } from "./i18n.ts";
import { NotifyPanel } from "./notify-settings.tsx";
import { Projects } from "./projects.tsx";
import { memberById, projectPath, useStore } from "./store.ts";
import { Avatar, Icon, Top, useKeptScroll } from "./ui.tsx";

/** What a phone's tabs leave out. My picture opens it. */
export function More() {
	const { boot } = useStore();
	const list = useKeptScroll("more");
	const [open, setOpen] = useState<"profile" | "notify" | "settings" | "projects" | null>(null);
	if (!boot) return null;
	const close = () => setOpen(null);
	const page = (to: string, icon: "push" | "people" | "status", text: string) => (
		<li>
			<Link className="line" href={projectPath(to)}>
				<Icon name={icon} />
				<span className="grow">{text}</span>
				<Icon name="next" />
			</Link>
		</li>
	);
	const sheet = (to: "notify" | "settings" | "projects", icon: "bell" | "gear" | "folder", text: string) => (
		<li>
			<button type="button" className="line" aria-haspopup="dialog" onClick={() => setOpen(to)}>
				<Icon name={icon} />
				<span className="grow">{text}</span>
				{to === "projects" && <span className="line-value">{boot.space.name}</span>}
				<Icon name="next" />
			</button>
		</li>
	);
	return (
		<div className="page">
			<Top back title={t("moreTab")} />
			<div className="scroll" {...list}>
				<ul className="lines">
					<li>
						<button
							type="button"
							className="line tall"
							aria-haspopup="dialog"
							onClick={() => setOpen("profile")}
						>
							<Avatar member={memberById(boot.me.id)} />
							<span className="grow">
								<span className="line-name wrap">{boot.me.name}</span>
								<span className="line-text">{t("myProfile")}</span>
							</span>
							<Icon name="next" />
						</button>
					</li>
				</ul>
				<ul className="lines group">
					{page("/status", "status", t("status"))}
					{page("/pushes", "push", t("pushes"))}
					{page("/people", "people", t("members"))}
				</ul>
				<ul className="lines group">
					{sheet("notify", "bell", t("notifyTitle"))}
					{sheet("settings", "gear", t("settings"))}
					{sheet("projects", "folder", t("toProject"))}
				</ul>
			</div>
			{open === "profile" && <Profile id={boot.me.id} onClose={close} />}
			{open === "notify" && <NotifyPanel close={close} />}
			{open === "settings" && <Settings onClose={close} />}
			{open === "projects" && <Projects onClose={close} />}
		</div>
	);
}
