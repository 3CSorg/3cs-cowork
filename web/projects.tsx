"use client";

import { useEffect, useState } from "react";
import { LIMITS, type Project } from "./shared.ts";
import { t, currentLang } from "./i18n.ts";
import { PicturePicker } from "./dialogs.tsx";
import { api, ApiError, attempt, iconUrl, isLocal, openProject, useStore, state } from "./store.ts";
import { Dialog, Field, Form, Icon } from "./ui.tsx";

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
	const [projects, setProjects] = useState<Project[] | null>(null);
	const { boot } = useStore();
	useEffect(() => {
		void attempt(async () => setProjects(await api<Project[]>("GET", "/projects")));
	}, []);
	return (
		<Dialog title={t(view)} onClose={onClose}>
			{view === "projects" ? (
				<>
					<p className="muted">{t("createHint")}</p>
					<ul className="project-list">
						{!projects && <li>{t("loading")}</li>}
						{projects?.map(({ id, name, people, icon }) => {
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
											{active && <small>{t("currentProject")}</small>}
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
