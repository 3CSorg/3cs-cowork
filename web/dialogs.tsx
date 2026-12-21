"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { LIMITS } from "./shared.ts";
import type { Member, Room } from "./shared.ts";
import { adjustCrop, centredCrop, MAX_ZOOM } from "./crop.ts";
import { LangPicker } from "./entry.tsx";
import { ago, t, type TextKey } from "./i18n.ts";
import {
	projectPath,
	api,
	attempt,
	addRoom,
	drawCrop,
	isLocal,
	memberById,
	nameOf,
	openPicture,
	openDm,
	setPicture,
	signedOut,
	state,
	useStore,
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
			<Dialog title={t("agentReady", { name: made.agent.name })} onClose={onClose} keep>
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

const ARROWS: Record<string, [number, number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};

/** Choose which part of a picture to keep, by dragging, pinching or with the keyboard. */
function CropPicture({ member, source, onClose }: Props & { member: Member; source: ImageBitmap }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const [crop, setCrop] = useState(() => centredCrop(source));
	const largest = Math.min(source.width, source.height);
	useEffect(() => drawCrop(canvas.current!, source, crop), [source, crop]);

	/** Where the fingers are: their middle, and how far apart they are. */
	const grip = () => {
		const [a, b = a] = [...pointers.current.values()];
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
	};
	const onPointerMove = (event: PointerEvent) => {
		if (!pointers.current.has(event.pointerId)) return;
		const before = grip();
		pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const after = grip();
		const width = canvas.current!.clientWidth;
		setCrop((now) => {
			const scale = now.side / width;
			const pinch = before.spread && after.spread ? after.spread / before.spread : 1;
			return adjustCrop(source, now, {
				x: (before.x - after.x) * scale,
				y: (before.y - after.y) * scale,
				zoom: (largest / now.side) * pinch,
			});
		});
	};
	const release = (event: PointerEvent) => pointers.current.delete(event.pointerId);

	return (
		<Dialog title={t("cropPicture")} onClose={onClose}>
			<Form
				submit="save"
				onCancel={onClose}
				action={async () => {
					await setPicture(member, source, crop);
					onClose();
				}}
			>
				<div
					className={`crop ${member.kind}`}
					role="group"
					aria-label={t("cropHint")}
					tabIndex={0}
					onPointerDown={(event) => {
						if (event.button !== 0 || pointers.current.size === 2) return;
						event.currentTarget.setPointerCapture(event.pointerId);
						pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
					}}
					onPointerMove={onPointerMove}
					onPointerUp={release}
					onPointerCancel={release}
					onKeyDown={(event) => {
						const arrow = ARROWS[event.key];
						if (!arrow) return;
						event.preventDefault();
						setCrop((now) => {
							const step = now.side / 20;
							return adjustCrop(source, now, { x: arrow[0] * step, y: arrow[1] * step });
						});
					}}
				>
					<canvas ref={canvas} width={560} height={560} />
				</div>
				<p className="hint crop-hint">{t("cropHint")}</p>
				<label className="crop-zoom">
					<span className="label">{t("zoom")}</span>
					<input
						type="range"
						min={1}
						max={MAX_ZOOM}
						step={0.01}
						value={largest / crop.side}
						onChange={(event) => {
							const zoom = event.currentTarget.valueAsNumber;
							setCrop((now) => adjustCrop(source, now, { zoom }));
						}}
					/>
				</label>
			</Form>
		</Dialog>
	);
}

/** Your picture, or one of your agents'. */
function PicturePicker({ id }: { id: number }) {
	useStore(); // The new picture arrives as an event.
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [source, setSource] = useState<ImageBitmap | null>(null);
	const member = memberById(id);
	if (!member) {
		return null;
	}
	const run = async (action: () => Promise<unknown>) => {
		setBusy(true);
		await attempt(action);
		setBusy(false);
	};
	return (
		<div className="member-info">
			<Avatar member={member} />
			<input
				ref={input}
				type="file"
				accept="image/*"
				hidden
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					event.currentTarget.value = ""; // So the same file can be chosen again.
					if (file) void run(async () => setSource(await openPicture(file)));
				}}
			/>
			<button type="button" disabled={busy} onClick={() => input.current?.click()}>
				{t("choosePicture")}
			</button>
			{member.avatar && (
				<button
					type="button"
					className="quiet"
					disabled={busy}
					onClick={() => void run(() => api("DELETE", `/members/${id}/avatar`))}
				>
					{t("removePicture")}
				</button>
			)}
			{source && (
				<CropPicture
					member={member}
					source={source}
					onClose={() => {
						setSource(null);
						source.close();
					}}
				/>
			)}
		</div>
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
		<Dialog title={member.name} onClose={onClose} keep={key !== ""}>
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
			{!key && (mine || member.id === me.id) && !member.removed && <PicturePicker id={id} />}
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
		<Dialog title={t("settings")} onClose={onClose} keep={key !== ""}>
			{state.boot && (
				<>
					<h3>{t("picture")}</h3>
					<PicturePicker id={state.boot.me.id} />
					<p className="hint">{t("pictureHint")}</p>
				</>
			)}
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

/** Opens a chat with the chosen agent and the message ready to send. */
export function PickAgent(props: { hint: TextKey; draft: string; onClose: () => void }) {
	const router = useRouter();
	const { boot, drafts } = useStore();
	const agents = boot?.members.filter((m) => m.kind === "agent" && !m.removed) ?? [];
	const choose = async (agent: Member) => {
		const room = await openDm(agent);
		drafts.set(room.id, props.draft);
		props.onClose();
		router.push(projectPath(`/room?id=${room.id}`));
	};
	return (
		<>
			<p>{t(agents.length > 0 ? props.hint : "noAgents")}</p>
			<ul className="pick">
				{agents.map((agent) => (
					<li key={agent.id}>
						<button type="button" className="nav-item" onClick={() => void attempt(() => choose(agent))}>
							<Avatar member={agent} small />
							<span className="grow">{agent.name}</span>
							<span className="muted">
								{agent.ownerId === boot?.me.id
									? t("yourAgent")
									: t("agentOf", { owner: nameOf(agent.ownerId) })}
							</span>
						</button>
					</li>
				))}
			</ul>
		</>
	);
}
