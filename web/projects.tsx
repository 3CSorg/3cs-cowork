"use client";

import { useEffect, useState } from "react";
import { LIMITS } from "./shared.ts";
import { t, currentLang } from "./i18n.ts";
import { PicturePicker } from "./dialogs.tsx";
import {
	api,
	ApiError,
	elsewhere,
	iconUrl,
	isLocal,
	loadProjects,
	openProject,
	useStore,
	state,
} from "./store.ts";
import { Dialog, Field, Form, Icon, Missed } from "./ui.tsx";

function ProjectForm({ join, link, cancel }: { join: boolean; link?: string; cancel: () => void }) {
	const [name, setName] = useState(state.boot?.me.name ?? "");
	const [spaceName, setSpaceName] = useState("");
	const [invite, setInvite] = useState(link ?? "");
	const [setupCode, setSetupCode] = useState("");
	async function submit() {
		const data = { name, lang: currentLang() };
		if (join) {
			const url = URL.parse(invite.trim());
			if (
				!url ||
				url.origin !== location.origin ||
				url.pathname !== "/join" ||
				!/^#[a-z2-9]{12}\.[a-z2-9]{24}$/.test(url.hash)
			)
				throw new ApiError("bad_invite");
			const [space, code] = url.hash.slice(1).split(".");
			const { id } = await api<{ id: string }>("POST", "/projects/join", { ...data, space, code });
			openProject(id);
		} else {
			const { id } = await api<{ id: string }>("POST", "/projects", { ...data, spaceName, setupCode });
			openProject(id);
		}
	}
	return (
		<>
			<p className="muted">{t(join ? "joinAs" : "createHint")}</p>
			<Form submit={join ? "join" : "create"} action={submit} onCancel={cancel}>
				{join ? (
					!link && <Field label="inviteLink" name="invite" value={invite} onInput={setInvite} autoFocus />
				) : (
					<Field
						label="spaceName"
						name="space"
						value={spaceName}
						onInput={setSpaceName}
						maxLength={LIMITS.name}
						autoFocus
					/>
				)}
				<Field label="yourName" name="name" value={name} onInput={setName} maxLength={LIMITS.name} />
				{!join && !isLocal() && (
					<Field
						name="setup"
						label="setupCode"
						hint="setupCodeHint"
						value={setupCode}
						onInput={setSetupCode}
						secret
					/>
				)}
			</Form>
		</>
	);
}

/** What I missed in my other projects, on the button that opens them. */
export function MissedElsewhere() {
	useStore();
	const { missed, unread } = elsewhere();
	return <Missed count={missed} unread={unread} />;
}

/** The same in words, for the name of that button. */
export function elsewhereLabel(): string {
	const { missed, unread } = elsewhere();
	if (!missed && !unread) return "";
	const what = !missed ? t("newMessages") : missed === 1 ? t("oneMissed") : t("missedCount", { n: missed });
	return " · " + t("otherProjects", { what });
}

export function JoinProject() {
	const cancel = () => location.replace("/");
	return (
		<Dialog title={t("joinProject")} onClose={cancel}>
			<ProjectForm join link={location.href} cancel={cancel} />
		</Dialog>
	);
}

export function Projects({ onClose }: { onClose: () => void }) {
	const [view, setView] = useState<"projects" | "newProject" | "joinProject">("projects");
	const { boot, projects } = useStore();
	useEffect(() => {
		void loadProjects();
	}, []);
	return (
		<Dialog title={t(view)} onClose={onClose}>
			{view === "projects" ? (
				<>
					<p className="muted">{t("createHint")}</p>
					<ul className="project-list">
						{!projects && <li>{t("loading")}</li>}
						{projects?.map(({ id, name, people, icon, missed, unread }) => {
							const active = id === boot?.space.id;
							return (
								<li key={id}>
									<button
										type="button"
										aria-current={active}
										onClick={() => (active ? onClose() : openProject(id))}
									>
										<img src={iconUrl(active ? boot.space : { id, icon })} alt="" width="36" height="36" />
										<span className="row">
											<strong className="grow">{name}</strong>
											{active ? (
												<small>{t("currentProject")}</small>
											) : (
												<Missed count={missed} unread={unread} />
											)}
										</span>
										<span className="muted">
											{people.length === 1 ? t("onePerson") : t("projectCount", { n: people.length })} ·{" "}
											{people.join(", ")}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
					{boot?.me.isAdmin && (
						<PicturePicker label="projectPicture" path="/icon" kind="avatar" has={boot.space.icon !== null} />
					)}
					<div className="actions">
						<button type="button" onClick={() => setView("joinProject")}>
							{t("joinProject")}
						</button>
						<button type="button" className="primary row" onClick={() => setView("newProject")}>
							<Icon name="plus" />
							{t("newProject")}
						</button>
					</div>
				</>
			) : (
				<ProjectForm join={view === "joinProject"} cancel={() => setView("projects")} />
			)}
		</Dialog>
	);
}
