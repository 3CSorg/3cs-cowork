"use client";

import { NotifySettings } from "./notify-settings.tsx";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import { InstallApp } from "./pwa.tsx";
import { COLORS, LIMITS, autoColor } from "./shared.ts";
import type { Member, Room } from "./shared.ts";
import { addToDraft } from "./drafts.ts";
import { adjustCrop, centredCrop, MAX_ZOOM, zoomOf } from "./crop.ts";
import { LangPicker } from "./entry.tsx";
import { ago, t, type TextKey } from "./i18n.ts";
import { Markdown } from "./markdown.tsx";
import {
	api,
	attempt,
	addRoom,
	drawCrop,
	isLocal,
	memberById,
	nameOf,
	openPicture,
	openDm,
	partner,
	PICTURES,
	pictureUrl,
	roomPictureUrl,
	setPicture,
	signedOut,
	state,
	useStore,
	type PictureKind,
} from "./store.ts";
import {
	Actions,
	Avatar,
	CopyBlock,
	Dialog,
	Field,
	Form,
	Icon,
	MemberLine,
	type MenuItem,
	toneOf,
	useGo,
	usePhone,
	sure,
} from "./ui.tsx";

interface Props {
	onClose: () => void;
}

export function NewChannel({ onClose }: Props) {
	const go = useGo();
	const [name, setName] = useState("");
	const [topic, setTopic] = useState("");
	return (
		<Dialog title={t("newChannel")} onClose={onClose}>
			<Form
				submit="create"
				onCancel={onClose}
				action={async () => {
					const room = await api<Room>("POST", "/rooms", { name, topic });
					addRoom(room);
					await go(`/room?id=${room.id}`);
					onClose();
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

/** The picture behind a channel's messages, with a veil over it so they stay readable. */
export function wallOf(room: Room, opacity: number): CSSProperties | undefined {
	const url = roomPictureUrl(room, "background");
	return url
		? ({ "--wall": `url("${url}")`, "--wall-veil": `${100 - opacity}%` } as CSSProperties)
		: undefined;
}

/** Pictures are saved as soon as they are cropped, the rest with the button. */
export function EditChannel({ id, onClose }: Props & { id: number }) {
	const { boot } = useStore(); // New pictures arrive as an event.
	const room = boot?.rooms.find((r) => r.id === id);
	const [name, setName] = useState(room?.name ?? "");
	const [topic, setTopic] = useState(room?.topic ?? "");
	const [opacity, setOpacity] = useState(room?.opacity ?? 30);
	if (!room) return null;
	return (
		<Dialog title={t("editChannel")} onClose={onClose}>
			<PicturePicker
				label="channelPicture"
				path={`/rooms/${id}/picture`}
				kind="avatar"
				has={room.picture !== null}
			/>
			<PicturePicker
				label="background"
				path={`/rooms/${id}/background`}
				kind="background"
				has={room.background !== null}
			/>
			<p className="hint">{t("picturesHint")}</p>
			<Form
				submit="save"
				onCancel={onClose}
				action={async () => {
					addRoom(await api<Room>("PUT", `/rooms/${id}`, { name, topic, opacity }));
					onClose();
				}}
			>
				{room.background && (
					<label className="field">
						<span className="label">
							{t("backgroundOpacity")} · {opacity} %
						</span>
						<span className="wall wall-preview" style={wallOf(room, opacity)} aria-hidden="true">
							<span className="strong">#{name}</span>
							<span>{t("backgroundSample")}</span>
						</span>
						<input
							type="range"
							min={5}
							max={100}
							step={5}
							value={opacity}
							onChange={(event) => setOpacity(event.currentTarget.valueAsNumber)}
						/>
						<span className="hint">{t("backgroundHint")}</span>
					</label>
				)}
				<Field label="channelName" name="channel" value={name} onInput={setName} maxLength={LIMITS.name} />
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

const CLIENTS = ["claudeApp", "claudeCode", "codex", "agy", "otherAi"] as const;

/**
 * The steps follow https://claude.com/docs/connectors/custom/add-unlisted. Claude adds "Bearer " itself when
 * the key goes in its API key field, but not in the request headers of the older form.
 */
function ClaudeAppSteps({ agentKey, url }: { agentKey: string; url: string }) {
	const reachable = location.protocol === "https:" && location.port === "";
	return (
		<>
			{!reachable && <p className="note">{t("claudeAppLocal")}</p>}
			<ol className="steps">
				<li>
					<Markdown source={t("claudeAppOpen")} />
				</li>
				<li>
					<Markdown source={t("claudeAppLink")} />
					<CopyBlock value={url} action="copyLink" />
				</li>
				<li>
					<Markdown source={t("claudeAppKey")} />
					<CopyBlock value={agentKey} action="copyKey" />
				</li>
				<li>
					<Markdown source={t("claudeAppAdd")} />
				</li>
			</ol>
			<details>
				<summary>{t("claudeAppOlder")}</summary>
				<Markdown source={t("claudeAppHeader")} />
				<CopyBlock value={`Bearer ${agentKey}`} action="copyValue" />
			</details>
			<p className="muted">{t("claudeAppNote")}</p>
		</>
	);
}

/** How to connect an AI with its key. Shown right after the key is made, and never again. */
function ConnectSteps({ agentKey }: { agentKey: string }) {
	const [client, setClient] = useState<(typeof CLIENTS)[number]>("claudeApp");
	const url = `${location.origin}/mcp`;
	const header = `"Authorization: Bearer ${agentKey}"`;
	const config = {
		mcpServers: { cowork: { type: "http", url, headers: { Authorization: `Bearer ${agentKey}` } } },
	};
	const next = <p>{t("thenSay")}</p>;
	// Codex reads this file wherever it runs. A variable set in a terminal would be gone with that terminal.
	const codex = `[mcp_servers.cowork]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${agentKey}" }`;
	const shown = (id: typeof client) => (id === client ? "" : "unseen");
	return (
		<>
			<p className="note">{t("agentKeyHint")}</p>
			<div className="segmented clients" role="group" aria-label="MCP">
				{CLIENTS.map((id) => (
					<button
						type="button"
						key={id}
						data-text={t(id)}
						aria-pressed={client === id}
						onClick={() => setClient(id)}
					>
						{t(id)}
					</button>
				))}
			</div>
			<div className="client-steps">
				<div className={shown("claudeApp")}>
					<ClaudeAppSteps agentKey={agentKey} url={url} />
					{next}
				</div>
				<div className={shown("codex")}>
					<p>{t("codexHint")}</p>
					<CopyBlock
						label="PowerShell"
						value={`codex mcp remove cowork\nAdd-Content "$HOME\\.codex\\config.toml" @'\n\n${codex}\n'@`}
					/>
					<CopyBlock
						label="Bash / Zsh"
						value={`codex mcp remove cowork\ncat >> ~/.codex/config.toml <<'END'\n\n${codex}\nEND`}
					/>
					{next}
				</div>
				<div className={shown("claudeCode")}>
					<p>{t("claudeCodeHint")}</p>
					<CopyBlock
						value={`claude mcp add --scope local --transport http cowork ${url} --header ${header}`}
					/>
					{next}
				</div>
				<div className={shown("agy")}>
					<p>{t("agyHint")}</p>
					<CopyBlock value={`agy mcp add --type http --header ${header} cowork ${url}`} />
					{next}
				</div>
				<div className={shown("otherAi")}>
					<p>{t("otherAiHint")}</p>
					<CopyBlock value={JSON.stringify(config, null, 2)} />
					{next}
				</div>
			</div>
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
function CropPicture(props: Props & { path: string; kind: PictureKind; source: ImageBitmap }) {
	const { path, kind, source, onClose } = props;
	const { width, height } = PICTURES[kind];
	const canvas = useRef<HTMLCanvasElement>(null);
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const [crop, setCrop] = useState(() => centredCrop(source, width / height));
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
		const shown = canvas.current!.clientWidth;
		setCrop((now) => {
			const scale = now.width / shown;
			const pinch = before.spread && after.spread ? after.spread / before.spread : 1;
			return adjustCrop(source, now, {
				x: (before.x - after.x) * scale,
				y: (before.y - after.y) * scale,
				zoom: zoomOf(source, now) * pinch,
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
					await setPicture(path, kind, source, crop);
					onClose();
				}}
			>
				<div
					className={`crop ${kind !== "avatar" ? "wide" : ""}`}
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
							const step = now.width / 20;
							return adjustCrop(source, now, { x: arrow[0] * step, y: arrow[1] * step });
						});
					}}
				>
					<canvas ref={canvas} width={width} height={height} />
				</div>
				<p className="hint crop-hint">{t("cropHint")}</p>
				<label className="crop-zoom">
					<span className="label">{t("zoom")}</span>
					<input
						type="range"
						min={1}
						max={MAX_ZOOM}
						step={0.01}
						value={zoomOf(source, crop)}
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

/** Changes a picture: of your profile, of one of your agents', of a channel or of the project. */
export function PicturePicker(props: { label: TextKey; path: string; kind: PictureKind; has: boolean }) {
	const { label, path, kind, has } = props;
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [source, setSource] = useState<ImageBitmap | null>(null);
	const run = async (action: () => Promise<unknown>) => {
		setBusy(true);
		await attempt(action);
		setBusy(false);
	};
	return (
		<div className="field">
			<span className="label">{t(label)}</span>
			<div className="row">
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
				{has && (
					<button
						type="button"
						className="quiet"
						disabled={busy}
						onClick={() => void run(() => api("DELETE", path))}
					>
						{t("removePicture")}
					</button>
				)}
			</div>
			{source && (
				<CropPicture
					path={path}
					kind={kind}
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

/** The colors an agent can have. The first is the one it gets by itself. */
function ColorPicker(props: {
	agent: Member;
	value: Member["color"];
	onPick: (color: Member["color"]) => void;
}) {
	const { agent, value, onPick } = props;
	return (
		<fieldset className="field">
			<legend className="label">{t("agentColor")}</legend>
			<div className="hues">
				{(["", ...COLORS] as const).map((color) => {
					const name = color ? t(`color_${color}`) : t("autoColor");
					return (
						<label key={color} className={`hue ${color || autoColor(agent)}`} title={name}>
							<input
								type="radio"
								name="color"
								className="sr-only"
								checked={value === color}
								onChange={() => onPick(color)}
							/>
							<span className="hue-dot">{value === color && <Icon name="check" />}</span>
							<span className={color ? "sr-only" : ""}>{name}</span>
						</label>
					);
				})}
			</div>
		</fieldset>
	);
}

/** Pictures are saved as soon as they are cropped, the rest with the button. */
function EditProfile({ member, onDone }: { member: Member; onDone: () => void }) {
	const [name, setName] = useState(member.name);
	const [bio, setBio] = useState(member.bio);
	const [color, setColor] = useState(member.color);
	return (
		<>
			<PicturePicker
				label="picture"
				path={`/members/${member.id}/avatar`}
				kind="avatar"
				has={member.avatar !== null}
			/>
			<PicturePicker
				label="banner"
				path={`/members/${member.id}/banner`}
				kind="banner"
				has={member.banner !== null}
			/>
			<Form
				submit="save"
				onCancel={onDone}
				action={async () => {
					if (name !== member.name) await api("PUT", `/agents/${member.id}/name`, { name });
					if (color !== member.color) await api("PUT", `/agents/${member.id}/color`, { color });
					await api("PUT", `/members/${member.id}/bio`, { bio });
					onDone();
				}}
			>
				{member.kind === "agent" && (
					<Field
						label="agentName"
						hint="renameHint"
						name="agent"
						value={name}
						onInput={setName}
						maxLength={LIMITS.name}
					/>
				)}
				{member.kind === "agent" && <ColorPicker agent={member} value={color} onPick={setColor} />}
				<label className="field">
					<span className="label">{t("bio")}</span>
					<textarea
						name="bio"
						rows={5}
						value={bio}
						maxLength={LIMITS.bio}
						onChange={(event) => setBio(event.currentTarget.value)}
					/>
					<span className="hint">{t("bioHint", { n: LIMITS.bio })}</span>
				</label>
			</Form>
		</>
	);
}

/** A person or agent: who they are, and what you're allowed to do about them. */
export function Profile({ id, onClose, edit = false }: Props & { id: number; edit?: boolean }) {
	const go = useGo();
	const phone = usePhone();
	const { boot } = useStore(); // New pictures arrive as an event.
	const [key, setKey] = useState("");
	const [editing, setEditing] = useState(edit);
	const member = memberById(id);
	const me = boot?.me;
	if (!member || !me) {
		return null;
	}
	const isMe = member.id === me.id;
	const mine = member.ownerId === me.id;
	const canRemove = !isMe && !member.removed && (mine || me.isAdmin);
	const canEdit = (isMe || mine) && !member.removed;
	const banner = pictureUrl(member, "banner");
	const remove = async () => {
		const question = member.kind === "agent" ? "removeConfirm" : "removePersonConfirm";
		if (!(await sure(t(question, { name: member.name }), t("remove")))) {
			return;
		}
		await api("POST", `/members/${id}/remove`);
		onClose();
	};
	const write = async () => {
		const room = boot.rooms.find((r) => partner(r)?.id === id) ?? (await openDm(member));
		await go(`/room?id=${room.id}`);
		onClose();
	};
	const replaceKey = async () => {
		if (!(await sure(t("replaceKeyConfirm", { name: member.name }), t("replaceKey")))) return;
		void attempt(async () => setKey((await api<{ key: string }>("POST", `/agents/${id}/key`)).key));
	};
	const agent = member.kind === "agent" && (
		<p className="muted">
			{mine ? t("yourAgent") : t("agentOf", { owner: nameOf(member.ownerId) })}
			{member.model && ` · ${member.model}`}
			{" · "}
			{member.lastSeen ? t("lastSeen", { time: ago(member.lastSeen) }) : t("neverSeen")}
		</p>
	);
	if (phone) {
		const actions: MenuItem[] = [];
		if (!member.removed)
			actions.push({ icon: "chat", label: t("writeTo"), action: () => void attempt(write) });
		if (canEdit) actions.push({ icon: "edit", label: t("editProfile"), action: () => setEditing(true) });
		if (mine && !member.removed)
			actions.push({ icon: "key", label: t("replaceKey"), hint: t("replaceKeyHint"), action: replaceKey });
		if (canRemove)
			actions.push({
				icon: "trash",
				label: t("removeFromProject"),
				action: () => void attempt(remove),
				danger: true,
			});
		return (
			<Dialog title={member.name} onClose={onClose} keep={key !== ""}>
				{key ? (
					<ConnectSteps agentKey={key} />
				) : (
					<>
						{banner && <img key={banner} className="person-banner" src={banner} alt="" />}
						<div className="person">
							<Avatar member={member} />
							<div className="grow">
								<p>
									@{member.handle}
									{isMe && <span className="muted"> · {t("you")}</span>}
									{member.removed && <span className="muted"> · {t("removed")}</span>}
								</p>
								{agent}
							</div>
						</div>
						{editing && canEdit ? (
							<EditProfile member={member} onDone={edit ? onClose : () => setEditing(false)} />
						) : (
							<>
								{member.bio && <Markdown source={member.bio} />}
								<Actions items={actions} />
							</>
						)}
					</>
				)}
			</Dialog>
		);
	}
	return (
		<Dialog title={member.name} className="profile" onClose={onClose} keep={key !== ""}>
			<div className={`banner ${toneOf(member)}`}>{banner && <img key={banner} src={banner} alt="" />}</div>
			<Avatar member={member} size="large" />
			<h2 className="profile-name">{member.name}</h2>
			<p className="muted">
				@{member.handle}
				{isMe && ` · ${t("you")}`}
				{member.removed && ` · ${t("removed")}`}
			</p>
			{agent}
			{key ? (
				<ConnectSteps agentKey={key} />
			) : editing && canEdit ? (
				<EditProfile member={member} onDone={() => setEditing(false)} />
			) : (
				<>
					{member.bio ? (
						<div className="bio">
							<Markdown source={member.bio} />
						</div>
					) : (
						canEdit && <p className="bio muted">{t("noBio")}</p>
					)}
					<div className="actions start">
						{canEdit && (
							<button type="button" className={isMe ? "primary" : ""} onClick={() => setEditing(true)}>
								{t("editProfile")}
							</button>
						)}
						{!member.removed && (
							<button type="button" className={isMe ? "" : "primary"} onClick={() => void attempt(write)}>
								{t("writeTo")}
							</button>
						)}
						{mine && !member.removed && (
							<button type="button" title={t("replaceKeyHint")} onClick={replaceKey}>
								{t("replaceKey")}
							</button>
						)}
						{canRemove && (
							<button type="button" className="danger" onClick={() => void attempt(remove)}>
								{t("remove")}
							</button>
						)}
					</div>
					{mine && !member.removed && <p className="hint">{t("replaceKeyHint")}</p>}
				</>
			)}
		</Dialog>
	);
}

export function Settings({ onClose }: Props) {
	const { boot } = useStore();
	const phone = usePhone();
	const [profile, setProfile] = useState(false);
	const [agent, setAgent] = useState<number | null>(null);
	const [key, setKey] = useState("");
	const agents = boot?.members.filter((m) => m.ownerId === boot.me.id && !m.removed) ?? [];
	return (
		<Dialog title={t("settings")} onClose={onClose} keep={key !== ""}>
			{/* A phone's More tab has these on their own. */}
			{boot && !phone && (
				<>
					<h3>{t("profile")}</h3>
					<div className="row">
						<Avatar member={memberById(boot.me.id)} />
						<button type="button" onClick={() => setProfile(true)}>
							{t("editProfile")}
						</button>
					</div>
					<p className="hint">{t("profileHint")}</p>
					{profile && <Profile id={boot.me.id} edit onClose={() => setProfile(false)} />}
					{agents.length > 0 && (
						<>
							<h3>{t("yourAgents")}</h3>
							<p className="hint">{t("yourAgentsHint")}</p>
							<ul className="pick">
								{agents.map((m) => (
									<li key={m.id}>
										<button type="button" className="nav-item" onClick={() => setAgent(m.id)}>
											<Avatar member={m} size="small" />
											<span className="grow">{m.name}</span>
											<span className="muted">
												{m.lastSeen ? t("lastSeen", { time: ago(m.lastSeen) }) : t("neverSeen")}
											</span>
										</button>
									</li>
								))}
							</ul>
						</>
					)}
					{agent !== null && <Profile key={agent} id={agent} onClose={() => setAgent(null)} />}
				</>
			)}
			<h3>{t("language")}</h3>
			<LangPicker />
			<InstallApp />
			{!phone && <NotifySettings />}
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
						onClick={async () => {
							if (!(await sure(t("newKeyConfirm"), t("newKeyShort")))) return;
							void attempt(async () => setKey((await api<{ key: string }>("POST", "/key")).key));
						}}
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

/** Has an agent look at something that may no longer be true. */
export function AskCheck({ draft, onClose }: { draft: string; onClose: () => void }) {
	return (
		<Dialog title={t("askCheck")} onClose={onClose}>
			<PickAgent hint="askCheckHint" draft={draft} onClose={onClose} />
		</Dialog>
	);
}

/** Opens a chat with the chosen agent and the message ready to send. */
export function PickAgent(props: { hint: TextKey; draft: string; onClose: () => void }) {
	const go = useGo();
	const phone = usePhone();
	const { boot, drafts } = useStore();
	const agents = boot?.members.filter((m) => m.kind === "agent" && !m.removed) ?? [];
	const choose = async (agent: Member) => {
		const room = await openDm(agent);
		drafts.set(room.id, addToDraft(drafts.get(room.id), props.draft));
		await go(`/room?id=${room.id}`);
		props.onClose();
	};
	return (
		<>
			<p>{t(agents.length > 0 ? props.hint : "noAgents")}</p>
			<ul className={phone ? "lines" : "pick"}>
				{agents.map((agent) => (
					<li key={agent.id}>
						{phone ? (
							<MemberLine member={agent} onPick={() => void attempt(() => choose(agent))} />
						) : (
							<button type="button" className="nav-item" onClick={() => void attempt(() => choose(agent))}>
								<Avatar member={agent} size="small" />
								<span className="grow">{agent.name}</span>
								<span className="muted">
									{agent.ownerId === boot?.me.id
										? t("yourAgent")
										: t("agentOf", { owner: nameOf(agent.ownerId) })}
								</span>
							</button>
						)}
					</li>
				))}
			</ul>
		</>
	);
}
