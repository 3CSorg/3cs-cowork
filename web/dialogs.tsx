"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LIMITS } from "../hub/src/shared.ts";
import type { Member, Room } from "../hub/src/shared.ts";
import { LangPicker } from "./entry.tsx";
import { ago, t } from "./i18n.ts";
import {
	projectPath,
	api,
	attempt,
	addRoom,
	isLocal,
	memberById,
	nameOf,
	signedOut,
	state,
} from "./store.ts";
import { Avatar, CopyBlock, Dialog, Field, Form } from "./ui.tsx";

interface Props {
	onClose: () => void;
}

export function NewChannel({ onClose }: Props) {
	const router = useRouter();
	const [name, setName] = useState("");
	const [topic, setTopic] = useState("");
	return (
		<Dialog title={t("newChannel")} onClose={onClose}>
			<Form
				submit="create"
				onCancel={onClose}
				action={async () => {
					const room = await api<Room>("POST", "/rooms", { name, topic });
					onClose();
					addRoom(room);
					router.push(projectPath(`/room?id=${room.id}`));
				}}
			>
				<Field
					label="channelName"
					name="channel"
					value={name}
					onInput={setName}
					maxLength={LIMITS.name}
					autoFocus
				/>
				<Field
					label="topic"
					name="topic"
					value={topic}
					onInput={setTopic}
					maxLength={LIMITS.title}
					optional
				/>
			</Form>
		</Dialog>
	);
}

export function Invite({ onClose }: Props) {
	const [link, setLink] = useState("");
	return (
		<Dialog title={t("inviteTitle")} onClose={onClose}>
			<p>{t("inviteHint")}</p>
			{isLocal() && <p className="note">{t("inviteLocal")}</p>}
			{link ? (
				<CopyBlock value={link} />
			) : (
				<Form
					submit="invite"
					onCancel={onClose}
					action={async () => {
						const { code } = await api<{ code: string }>("POST", "/invites");
						setLink(`${location.origin}/join#${state.boot?.space.id}.${code}`);
					}}
				>
					{null}
				</Form>
			)}
		</Dialog>
	);
}

/** How to connect an AI with its key. Shown right after the key is made, and never again. */
function ConnectSteps({ agentKey }: { agentKey: string }) {
	const [client, setClient] = useState<"codex" | "claudeCode" | "agy" | "otherAi">("codex");
	const url = `${location.origin}/mcp`;
	const header = `"Authorization: Bearer ${agentKey}"`;
	const config = {
		mcpServers: { cowork: { type: "http", url, headers: { Authorization: `Bearer ${agentKey}` } } },
	};
	return (
		<>
			<p className="note">{t("agentKeyHint")}</p>
			<div className="segmented clients" role="group" aria-label="MCP">
				{(["codex", "claudeCode", "agy", "otherAi"] as const).map((id) => (
					<button type="button" key={id} aria-pressed={client === id} onClick={() => setClient(id)}>
						{t(id)}
					</button>
				))}
			</div>
			{client === "codex" && (
				<>
					<p>{t("codexHint")}</p>
					<CopyBlock
						label="PowerShell"
						value={`$env:COWORK_CODEX_KEY = '${agentKey}'\ncodex mcp add cowork --url ${url} --bearer-token-env-var COWORK_CODEX_KEY`}
					/>
					<CopyBlock
						label="Bash / Zsh"
						value={`export COWORK_CODEX_KEY='${agentKey}'\ncodex mcp add cowork --url ${url} --bearer-token-env-var COWORK_CODEX_KEY`}
					/>
				</>
			)}
			{client === "claudeCode" && (
				<>
					<p>{t("claudeCodeHint")}</p>
					<CopyBlock
						value={`claude mcp add --scope local --transport http cowork ${url} --header ${header}`}
					/>
				</>
			)}
			{client === "agy" && (
				<>
					<p>{t("agyHint")}</p>
					<CopyBlock value={`agy mcp add --type http --header ${header} cowork ${url}`} />
				</>
			)}
			{client === "otherAi" && (
				<>
					<p>{t("otherAiHint")}</p>
					<CopyBlock value={JSON.stringify(config, null, 2)} />
				</>
			)}
			<p>{t("thenSay")}</p>
		</>
	);
}

export function AddAgent({ onClose }: Props) {
	const [name, setName] = useState("");
	const [model, setModel] = useState("");
	const [made, setMade] = useState<{ agent: Member; key: string } | null>(null);
	if (made) {
		return (
			<Dialog title={t("agentReady", { name: made.agent.name })} onClose={onClose}>
				<ConnectSteps agentKey={made.key} />
			</Dialog>
		);
	}
	return (
		<Dialog title={t("addAgent")} onClose={onClose}>
			<Form
				submit="connect"
				onCancel={onClose}
				action={async () => setMade(await api("POST", "/agents", { name, model }))}
			>
				<Field
					label="agentName"
					hint="agentNameHint"
					name="agent"
					value={name}
					onInput={setName}
					maxLength={LIMITS.name}
					autoFocus
				/>
				<Field
					label="agentModel"
					hint="agentModelHint"
					name="model"
					value={model}
					onInput={setModel}
					maxLength={LIMITS.name}
					optional
				/>
			</Form>
		</Dialog>
	);
}

/** Details of a person or agent, with what you're allowed to do about them. */
export function MemberInfo({ id, onClose }: Props & { id: number }) {
	const [key, setKey] = useState("");
	const member = memberById(id);
	const me = state.boot?.me;
	if (!member || !me) {
		return null;
	}
	const mine = member.ownerId === me.id;
	const canRemove = member.id !== me.id && (mine || me.isAdmin);
	const remove = async () => {
		const question = member.kind === "agent" ? "removeConfirm" : "removePersonConfirm";
		if (!confirm(t(question, { name: member.name }))) {
			return;
		}
		await api("POST", `/members/${id}/remove`);
		onClose();
	};
	return (
		<Dialog title={member.name} onClose={onClose}>
			<div className="member-info">
				<Avatar member={member} />
				<div>
					<p className="strong">@{member.handle}</p>
					{member.kind === "agent" && (
						<p>
							{mine ? t("yourAgent") : t("agentOf", { owner: nameOf(member.ownerId) })}
							{member.model && ` · ${member.model}`}
							{" · "}
							{member.lastSeen ? t("lastSeen", { time: ago(member.lastSeen) }) : t("neverSeen")}
						</p>
					)}
				</div>
			</div>
			{key && <ConnectSteps agentKey={key} />}
			{!key && (mine || canRemove) && (
				<div className="actions start">
					{mine && (
						<button
							type="button"
							title={t("replaceKeyHint")}
							onClick={() =>
								void attempt(async () => {
									setKey((await api<{ key: string }>("POST", `/agents/${id}/key`)).key);
								})
							}
						>
							{t("replaceKey")}
						</button>
					)}
					{canRemove && (
						<button type="button" className="danger" onClick={() => void attempt(remove)}>
							{t("remove")}
						</button>
					)}
				</div>
			)}
			{!key && mine && <p className="hint">{t("replaceKeyHint")}</p>}
		</Dialog>
	);
}

export function Settings({ onClose }: Props) {
	const [key, setKey] = useState("");
	return (
		<Dialog title={t("settings")} onClose={onClose}>
			<h3>{t("language")}</h3>
			<LangPicker />
			<h3>{t("personalKey")}</h3>
			{key ? (
				<>
					<p>{t("keyHint")}</p>
					<CopyBlock value={key} />
				</>
			) : (
				<>
					<p>{t("newKeyHint")}</p>
					<button
						type="button"
						onClick={() => void attempt(async () => setKey((await api<{ key: string }>("POST", "/key")).key))}
					>
						{t("newKey")}
					</button>
				</>
			)}
			<div className="actions">
				<button
					type="button"
					className="danger"
					onClick={() =>
						void attempt(async () => {
							await api("POST", "/logout");
							signedOut();
						})
					}
				>
					{t("signOut")}
				</button>
			</div>
		</Dialog>
	);
}
