"use client";

import { useState } from "react";
import type { Member } from "./shared.ts";
import { AddAgent, Invite, Profile } from "./dialogs.tsx";
import { t } from "./i18n.ts";
import { attempt, openDm, useStore } from "./store.ts";
import { Choices, Dialog, Empty, Icon, MemberLine, Top, useGo, useKeptScroll, usePhone } from "./ui.tsx";

/** Whether a name or a handle has a word that starts like this. */
export function matches(member: Pick<Member, "name" | "handle">, query: string): boolean {
	const simple = (text: string) =>
		text
			.normalize("NFD")
			.replaceAll(/[\u0300-\u036F]/g, "")
			.toLowerCase();
	const wanted = simple(query).trim().replace(/^@/, "");
	return ` ${simple(member.name)} ${member.handle}`
		.replaceAll("-", " ")
		.includes(" " + wanted.replaceAll("-", " "));
}

/** My agents come first where they are managed, and people do where one is picked to write to. */
function Members(props: { query?: string; manage?: boolean; onPick: (member: Member) => void }) {
	const { boot } = useStore();
	const me = boot?.me.id;
	const found = (boot?.members ?? []).filter((m) => !m.removed && matches(m, props.query ?? ""));
	if (found.length === 0) return <Empty title={t("noResults")} />;
	const people = found
		.filter((m) => m.kind === "human")
		.sort((a, b) => Number(b.id === me) - Number(a.id === me));
	const agents = found.filter((m) => m.kind === "agent");
	const mine = { title: t("yourAgents"), list: agents.filter((m) => m.ownerId === me) };
	const groups = [
		...(props.manage ? [mine] : []),
		{ title: t("people"), list: people },
		...(props.manage ? [] : [mine]),
		{ title: t("otherAgents"), list: agents.filter((m) => m.ownerId !== me) },
	];
	return groups.map(
		({ title, list }) =>
			list.length > 0 && (
				<section key={title} className="line-group" aria-label={title}>
					<h2>{title}</h2>
					{props.manage && title === mine.title && <p className="list-hint">{t("yourAgentsHint")}</p>}
					<ul className="lines">
						{list.map((member) => (
							<li key={member.id}>
								<MemberLine member={member} onPick={() => props.onPick(member)} />
							</li>
						))}
					</ul>
				</section>
			),
	);
}

export function PeopleView() {
	const list = useKeptScroll("people");
	const [open, setOpen] = useState<"add" | "invite" | "agent" | number | null>(null);
	const close = () => setOpen(null);
	return (
		<div className="page">
			{usePhone() ? (
				<Top back title={t("members")}>
					<button type="button" className="quiet square" aria-label={t("add")} onClick={() => setOpen("add")}>
						<Icon name="plus" />
					</button>
				</Top>
			) : (
				<header className="page-head row">
					<h1 className="grow">{t("members")}</h1>
					<button type="button" onClick={() => setOpen("invite")}>
						{t("invite")}
					</button>
					<button type="button" className="primary" onClick={() => setOpen("agent")}>
						<Icon name="plus" />
						{t("addAgent")}
					</button>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className="members">
					<Members manage onPick={(member) => setOpen(member.id)} />
				</div>
			</div>
			{open === "add" && (
				<Choices
					title={t("add")}
					onClose={close}
					items={[
						{ icon: "person", label: t("invite"), action: () => setOpen("invite") },
						{ icon: "plus", label: t("addAgent"), action: () => setOpen("agent") },
					]}
				/>
			)}
			{open === "invite" && <Invite onClose={close} />}
			{open === "agent" && <AddAgent onClose={close} />}
			{typeof open === "number" && <Profile id={open} onClose={close} />}
		</div>
	);
}

/** Opens the private chat with the person or agent picked. */
export function WriteTo({ onClose }: { onClose: () => void }) {
	const go = useGo();
	const [query, setQuery] = useState("");
	return (
		<Dialog title={t("writeToSomeone")} className="picker" onClose={onClose}>
			<label className="search">
				<Icon name="search" />
				<input
					type="search"
					value={query}
					placeholder={t("findMember")}
					aria-label={t("findMember")}
					onChange={(event) => setQuery(event.currentTarget.value)}
				/>
			</label>
			<Members
				query={query}
				onPick={(member) =>
					void attempt(async () => {
						const room = await openDm(member);
						await go(`/room?id=${room.id}`);
						onClose();
					})
				}
			/>
		</Dialog>
	);
}
