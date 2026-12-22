"use client";

import { useState } from "react";
import type { Member } from "./shared.ts";
import { AddAgent, Invite, Profile } from "./dialogs.tsx";
import { ago, t } from "./i18n.ts";
import { attempt, nameOf, openDm, useStore } from "./store.ts";
import { Avatar, Choices, Dialog, Empty, Icon, Top, useGo, useKeptScroll } from "./ui.tsx";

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

/** People, then agents. Mine come first. */
function Members(props: { query?: string; me?: boolean; onPick: (member: Member) => void }) {
	const { boot } = useStore();
	const me = boot?.me.id;
	const found = (boot?.members ?? [])
		.filter((m) => !m.removed && (props.me || m.id !== me) && matches(m, props.query ?? ""))
		.sort((a, b) => Number((b.ownerId ?? b.id) === me) - Number((a.ownerId ?? a.id) === me));
	if (found.length === 0) return <Empty title={t("noResults")} />;
	return (["human", "agent"] as const).map((kind) => {
		const list = found.filter((member) => member.kind === kind);
		return (
			list.length > 0 && (
				<section key={kind} aria-label={t(kind === "human" ? "people" : "agents")}>
					<h2>{t(kind === "human" ? "people" : "agents")}</h2>
					<ul className="lines">
						{list.map((member) => (
							<li key={member.id}>
								<MemberLine member={member} onPick={() => props.onPick(member)} />
							</li>
						))}
					</ul>
				</section>
			)
		);
	});
}

export function MemberLine({ member, onPick }: { member: Member; onPick: () => void }) {
	const { boot } = useStore();
	const isMe = member.id === boot?.me.id;
	return (
		<button type="button" className="line tall" onClick={onPick}>
			<Avatar member={member} />
			<span className="grow">
				<span className="line-name wrap">
					{member.name}
					{isMe && <span className="muted"> {t("you")}</span>}
				</span>
				<span className="line-text">
					{member.kind === "human"
						? `@${member.handle}`
						: `${member.ownerId === boot?.me.id ? t("yourAgent") : t("agentOf", { owner: nameOf(member.ownerId) })} · ${member.lastSeen ? t("lastSeen", { time: ago(member.lastSeen) }) : t("neverSeen")}`}
				</span>
			</span>
		</button>
	);
}

export function PeopleView() {
	const list = useKeptScroll("people");
	const [open, setOpen] = useState<"add" | "invite" | "agent" | number | null>(null);
	const close = () => setOpen(null);
	return (
		<div className="page">
			<Top back title={t("members")}>
				<button type="button" className="quiet square" aria-label={t("add")} onClick={() => setOpen("add")}>
					<Icon name="plus" />
				</button>
			</Top>
			<div className="scroll" {...list}>
				<Members me onPick={(member) => setOpen(member.id)} />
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
