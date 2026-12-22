"use client";

import { RoomBell } from "./notify-settings.tsx";
import { type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { LIMITS, channelRecipients } from "./shared.ts";
import type { Answered, Ask, Exchange, Member, Message, Pull, Room, Source } from "./shared.ts";
import { Aside } from "./aside.tsx";
import { Changes } from "./changes.tsx";
import { AddAgent, AskCheck, EditChannel, Profile, wallOf } from "./dialogs.tsx";
import { ago, clock, currentLang, dayLabel, fullDate, t } from "./i18n.ts";
import { Files, Uploads, addFiles } from "./files.tsx";
import { Markdown, plain } from "./markdown.tsx";
import { EmojiPicker, QuickReactions, Reactions, react } from "./reactions.tsx";
import { findPulls, linkPulls, pullLabel } from "./pulls.ts";
import { readUpTo } from "./reading.ts";
import {
	projectPath,
	addMessages,
	api,
	attempt,
	excerpt,
	loadMessages,
	loadPulls,
	markRead,
	memberById,
	nameOf,
	partner,
	roomLabel,
	roomPictureUrl,
	roomTitle,
	showToast,
	state,
	update,
	useStore,
} from "./store.ts";
import {
	Avatar,
	ContextMenu,
	Dialog,
	Empty,
	Form,
	Gone,
	Icon,
	type MenuItem,
	Top,
	isPhone,
	isTouch,
	useGo,
	keepSpot,
	keptSpot,
	toneOf,
	usePhone,
	sure,
} from "./ui.tsx";

export function RoomView({ id, target }: { id: number; target: number | null }) {
	const { boot, threads } = useStore();
	const room = boot?.rooms.find((r) => r.id === id);
	const thread = threads.get(id);
	const scroller = useRef<HTMLDivElement>(null);
	/** At the end of the conversation, where new messages push the others up. */
	const pinned = useRef(target === null);
	/** The first unread message was on screen, so the ones scrolled past count as read. */
	const reading = useRef(false);
	/** Where the unread messages are, when they are not on screen. */
	const [away, setAway] = useState<"up" | "down" | null>(null);
	const phone = usePhone();
	const [info, setInfo] = useState<number | null>(null);
	const [editing, setEditing] = useState(false);
	const [touched, setTouched] = useState<number | null>(null);
	/** What was read when the room opened. The line above the new messages stays there. */
	const [readBefore] = useState(room && room.lastReadId > 0 ? room.lastReadId : Number.MAX_SAFE_INTEGER);

	useEffect(() => {
		if (room && !thread) {
			void attempt(() => loadMessages(id));
		}
	}, [id, !thread]);

	const me = boot?.me.id;
	const firstNew = thread?.list.find((m) => m.id > readBefore && m.authorId !== me)?.id;
	const unread = room ? (thread?.list.filter((m) => m.id > room.lastReadId && m.authorId !== me) ?? []) : [];

	const fromEnd = (list: HTMLElement) => list.scrollHeight - list.scrollTop - list.clientHeight;

	/** Goes to the end, or to the first unread message when what follows it does not fit on screen. */
	const settle = () => {
		const list = scroller.current;
		if (!list) return;
		list.scrollTop = list.scrollHeight;
		const first = unread[0] && document.getElementById(`m-${unread[0].id}`);
		const hidden = first ? list.getBoundingClientRect().top + 40 - first.getBoundingClientRect().top : 0;
		if (hidden > 0) list.scrollTop -= hidden;
		pinned.current = fromEnd(list) < 80;
	};

	/** Marks as read what is on screen, and nothing further. */
	const see = () => {
		const list = scroller.current;
		if (!list || !room || !thread || document.visibilityState !== "visible") return;
		pinned.current = fromEnd(list) < 80;
		if (fromEnd(list) <= 24) {
			setAway(null);
			return markRead(room, Math.max(room.lastMessageId, thread.list.at(-1)?.id ?? 0));
		}
		const { top, bottom } = list.getBoundingClientRect();
		const placeOf = (message: number) => {
			const box = document.getElementById(`m-${message}`)?.getBoundingClientRect();
			if (!box) return null;
			if (box.top + Math.min(box.height, 60) > bottom) return "down";
			return box.bottom < top ? "up" : "here";
		};
		const read = readUpTo(unread, placeOf, reading.current);
		reading.current = read.started;
		setAway(read.away);
		if (read.id) markRead(room, read.id);
	};

	const loaded = thread !== undefined;
	useEffect(() => {
		if (loaded && target !== null && keptSpot(id) === undefined) void jump(id, target);
	}, [loaded, target]);

	useLayoutEffect(() => {
		const list = scroller.current;
		if (!list) return;
		const observer = new ResizeObserver(() => {
			if (pinned.current && isPhone()) list.scrollTop = list.scrollHeight;
		});
		observer.observe(list);
		return () => observer.disconnect();
	}, [room?.id]);
	const last = thread?.list.at(-1);
	const lastShown = useRef<number>(undefined);
	useLayoutEffect(() => {
		const list = scroller.current;
		if (!list || !last) return;
		const before = lastShown.current;
		const spot = before === undefined ? keptSpot(id) : undefined;
		const sent = before !== undefined && before !== last.id && last.authorId === me;
		lastShown.current = last.id;
		if (spot !== undefined || sent) {
			list.scrollTop = spot ?? list.scrollHeight;
			pinned.current = fromEnd(list) < 80;
		} else if (pinned.current && document.visibilityState === "visible") settle();
	}, [last?.id, last?.asks.length, last?.reactions.length]);

	useEffect(() => {
		see();
		const back = () => {
			if (pinned.current && document.visibilityState === "visible") settle();
			see();
		};
		document.addEventListener("visibilitychange", back);
		return () => document.removeEventListener("visibilitychange", back);
	}, [last?.id, room, room?.lastMessageId]);

	if (!room) {
		return phone ? <Gone /> : <Empty title={t("emptyRoom")} />;
	}
	const other = partner(room);
	const canWrite = room.kind === "channel" || (other !== undefined && !other.removed);
	const loadEarlier = async () => {
		const element = scroller.current;
		const first = thread?.list[0]?.id;
		if (!element || !first) {
			return;
		}
		const fromBottom = element.scrollHeight - element.scrollTop;
		await loadMessages(id, first);
		requestAnimationFrame(() => {
			element.scrollTop = element.scrollHeight - fromBottom;
		});
	};

	const settings = room.kind === "channel" && (
		<button
			type="button"
			className="quiet square"
			title={t("editChannel")}
			aria-label={t("editChannel")}
			onClick={() => setEditing(true)}
		>
			<Icon name="gear" />
		</button>
	);

	const page = (
		<div className="page room">
			{phone ? (
				<Top
					back
					title={
						other ? (
							<button type="button" className="heading-button" onClick={() => setInfo(other.id)}>
								{other.name}
								{(other.id === me || other.removed) && (
									<span className="muted"> {t(other.removed ? "removed" : "you")}</span>
								)}
							</button>
						) : (
							<button type="button" className="heading-button" onClick={() => setEditing(true)}>
								{roomLabel(room.id)}
							</button>
						)
					}
					sub={
						<>
							{boot?.space.name}
							{room.topic && ` · ${room.topic}`}
							{other?.kind === "agent" && ` · ${agentStatus(other)}`}
						</>
					}
				>
					<RoomBell room={room} />
					{settings}
				</Top>
			) : (
				<header className="page-head">
					<RoomHeading room={room} other={other} onInfo={setInfo} onEdit={() => setEditing(true)} />
					<RoomBell room={room} />
					{settings}
				</header>
			)}
			<div
				className={`scroll messages ${room.background ? "wall" : ""}`}
				style={wallOf(room, room.opacity)}
				ref={scroller}
				// Pictures take their place once they load.
				onLoadCapture={(event) => {
					if (pinned.current) event.currentTarget.scrollTop = event.currentTarget.scrollHeight;
				}}
				onScroll={(event) => {
					keepSpot(id, event.currentTarget.scrollTop);
					see();
				}}
			>
				{thread?.more && (
					<button type="button" className="quiet earlier" onClick={() => void attempt(loadEarlier)}>
						{t("earlier")}
					</button>
				)}
				{thread?.list.length === 0 && (
					<Empty title={t("emptyRoom")} {...(room.kind === "channel" ? { hint: t("emptyRoomHint") } : {})} />
				)}
				{thread?.list.map((message, index) => (
					<MessageItem
						key={message.id}
						message={message}
						previous={thread.list[index - 1]}
						isNew={message.id === firstNew}
						canReply={canWrite}
						onAuthor={setInfo}
						touched={touched === message.id}
						onTouch={() => setTouched(touched === message.id ? null : message.id)}
					/>
				))}
			</div>
			{away && unread.length > 0 && (
				<div className="more-below">
					<button type="button" onClick={settle}>
						<Icon name={away} />
						{unread.length === 1 ? t("oneNewMessage") : t("newMessageCount", { n: unread.length })}
					</button>
				</div>
			)}
			<footer className="room-foot">
				{phone && other?.kind === "agent" && other.ownerId !== me && (
					<p className="audience">{t("dmVisible", { owner: nameOf(other.ownerId) })}</p>
				)}
				{phone && other?.id === me && other && <p className="audience">{t("selfAudience")}</p>}
				<InboxNote room={room} other={other} />
				{room.exchange && <ExchangeBar room={room} />}
				{canWrite && <Composer key={room.id} room={room} />}
			</footer>
			{info !== null && <Profile key={info} id={info} onClose={() => setInfo(null)} />}
			{editing && <EditChannel id={room.id} onClose={() => setEditing(false)} />}
		</div>
	);
	return room.kind === "channel" ? (
		<div className="with-aside">
			{page}
			<Aside />
		</div>
	) : (
		page
	);
}

const agentStatus = (agent: Member) =>
	[
		agent.ownerId === state.boot?.me.id ? t("yourAgent") : t("agentOf", { owner: nameOf(agent.ownerId) }),
		agent.lastSeen ? t("lastSeen", { time: ago(agent.lastSeen) }) : t("neverSeen"),
	].join(" · ");

function RoomHeading(props: {
	room: Room;
	other: Member | undefined;
	onInfo: (id: number) => void;
	onEdit: () => void;
}) {
	const { room, other } = props;
	const owner = other?.ownerId;
	const mine = owner === state.boot?.me.id;
	return (
		<>
			<h1>
				{room.picture ? (
					<img className="avatar small" src={roomPictureUrl(room)!} alt="" />
				) : (
					room.kind === "channel" && <span className="hash">#</span>
				)}
				{other ? (
					<button type="button" className="heading-button" onClick={() => props.onInfo(other.id)}>
						{other.name}
					</button>
				) : room.kind === "channel" ? (
					<button type="button" className="heading-button" title={t("editChannel")} onClick={props.onEdit}>
						{room.name}
					</button>
				) : (
					roomTitle(room)
				)}
			</h1>
			<p>
				{room.topic}
				{other?.id === state.boot?.me.id && other && t("selfHint")}
				{other?.kind === "agent" && (
					<>
						{agentStatus(other)}
						{!mine && ` · ${t("dmVisible", { owner: nameOf(owner ?? null) })}`}
					</>
				)}
			</p>
		</>
	);
}

/** Tells you when your own agent has something waiting, in the rooms where it shows. */
function InboxNote({ room, other }: { room: Room; other: Member | undefined }) {
	const me = state.boot?.me.id;
	const here = room.kind === "channel" ? [] : [other?.id, ...(other ? [] : room.betweenIds)];
	const mine = here
		.map((id) => memberById(id ?? null))
		.filter((m) => m?.ownerId === me && m && m.waiting > 0);
	return (
		<>
			{mine.map(
				(agent) =>
					agent && (
						<p key={agent.id} className="note">
							{t("inboxNote", { n: agent.waiting, name: agent.name })}
						</p>
					),
			)}
		</>
	);
}

/** Two agents in automatic mode: no budget and no turns, so all there is to do is stop it or resume it. */
function AutoBar({ exchange }: { exchange: Exchange }) {
	const [opener, other] = [memberById(exchange.openerId), memberById(exchange.otherId)];
	const me = state.boot?.me.id;
	const owns = [opener, other].some((a) => a?.ownerId === me);
	const open = exchange.status === "open";
	const act = (what: "stop" | "extend") =>
		void attempt(() => api("POST", `/exchanges/${exchange.id}/${what}`));
	return (
		<div className={`exchange ${exchange.status}`}>
			<div className="grow">
				<p>
					<span className="strong">{t("autoMode")}</span>
					{" · "}
					{t(open ? "autoOpen" : exchange.status === "stopped" ? "exchangeStopped" : "exchangeEnded")}
					{" · "}
					{t(exchange.used === 1 ? "autoCountOne" : "autoCount", { n: exchange.used })}
				</p>
				{open && !exchange.otherJoined && opener && other && (
					<p className="muted">
						{other.ownerId === me
							? t("autoJoinMine", { agent: other.name, other: opener.handle })
							: t("autoJoinOther", { agent: other.name })}
					</p>
				)}
			</div>
			{owns && open && (
				<button type="button" onClick={() => act("stop")}>
					{t("stop")}
				</button>
			)}
			{owns && !open && !opener?.removed && !other?.removed && (
				<button type="button" onClick={() => act("extend")}>
					{t("autoResume")}
				</button>
			)}
		</div>
	);
}

/** Where two agents' exchange stands, with the controls their owners have over it. */
export function ExchangeBar({ room }: { room: Room }) {
	const { exchange } = room;
	if (!exchange) {
		return null;
	}
	if (exchange.max === 0) {
		return <AutoBar exchange={exchange} />;
	}
	const me = state.boot?.me.id;
	const agents = [memberById(exchange.openerId), memberById(exchange.otherId)];
	const owns = agents.some((a) => a?.ownerId === me);
	const open = exchange.status === "open";
	const pending = state.threads
		.get(room.id)
		?.list.flatMap((m) => m.asks)
		.findLast((a) => a.exchangeId === exchange.id && a.status === "open");
	const act = (what: "stop" | "extend") =>
		void attempt(() => api("POST", `/exchanges/${exchange.id}/${what}`));
	const label = {
		open: "discussion",
		ended: "exchangeEnded",
		limit: "exchangeLimit",
		stopped: "exchangeStopped",
	} as const;
	const canExtend =
		exchange.max + LIMITS.discussionExtra <= LIMITS.discussionTotal && agents.every((a) => a && !a.removed);
	return (
		<div className={`exchange ${exchange.status}`}>
			<div className="grow">
				<p>
					<span className="strong">{t(label[exchange.status])}</span>
					{" · "}
					{t("discussionCount", { used: exchange.used, max: exchange.max })}
					{open && pending && ` · ${t("turnOf", { name: nameOf(pending.agentId) })}`}
				</p>
				<div
					className="budget"
					role="img"
					aria-label={t("discussionCount", { used: exchange.used, max: exchange.max })}
				>
					{Array.from({ length: exchange.max }, (_, i) => (
						<span key={i} className={i < exchange.used ? "used" : ""} />
					))}
				</div>
			</div>
			{owns && open && (
				<button type="button" onClick={() => act("stop")}>
					{t("stop")}
				</button>
			)}
			{owns && canExtend && (
				<button type="button" onClick={() => act("extend")}>
					{t("allowMore", { n: LIMITS.discussionExtra })}
				</button>
			)}
		</div>
	);
}

// ---------- messages ----------

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** Double and right clicks on these keep doing what they usually do. */
const has = (event: MouseEvent, selector: string) => (event.target as Element).closest(selector) !== null;

/** Replying to a question asked to me or my agents, in a channel, answers it. The server does the same. */
const answersQuestion = (message: Message): boolean => {
	const me = state.boot?.me.id;
	return (
		message.authorId !== me &&
		state.boot?.rooms.find((r) => r.id === message.roomId)?.kind === "channel" &&
		message.asks.some(
			(a) =>
				a.kind === "question" &&
				a.status === "open" &&
				a.exchangeId === null &&
				(memberById(a.agentId)?.ownerId ?? a.agentId) === me,
		)
	);
};

function MessageItem(props: {
	message: Message;
	previous: Message | undefined;
	isNew: boolean;
	canReply: boolean;
	onAuthor: (id: number) => void;
	/** Its buttons show, on a phone. */
	touched: boolean;
	onTouch: () => void;
}) {
	const { message, previous } = props;
	const isNew = previous && props.isNew;
	const [editing, setEditing] = useState(false);
	const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
	const [reacting, setReacting] = useState(false);
	const author = memberById(message.authorId);
	const channel = state.boot?.rooms.find((r) => r.id === message.roomId)?.kind === "channel";
	const owner = channel && author?.ownerId ? memberById(author.ownerId) : undefined;
	const identity = owner ?? author;
	const newDay = !previous || !sameDay(previous.createdAt, message.createdAt);
	const grouped =
		!newDay &&
		!isNew &&
		message.kind === "chat" &&
		message.replyTo === null &&
		previous.authorId === message.authorId &&
		previous.asks.length === 0 &&
		previous.deleted === message.deleted &&
		message.createdAt - previous.createdAt < 5 * 60_000;
	const asked = message.replyTo
		? state.threads.get(message.roomId)?.list.find((m) => m.id === message.replyTo)
		: undefined;
	const me = state.boot?.me.id;
	const mine = message.authorId === me;
	// What my agents post in channels appears under my name, so I can delete it, but not reword it.
	const canDelete = !message.deleted && (mine || (channel && author?.ownerId === me));
	const remove = async () => {
		if (!(await sure(t("deleteConfirm"), t("deleteShort")))) return;
		addMessages(message.roomId, [await api<Message>("DELETE", `/messages/${message.id}`)]);
	};
	const reply = () => {
		// A new object each time, so the text box takes the focus again.
		state.replies.set(message.roomId, { ...message });
		update();
	};
	const touching = useRef(false);
	const phone = usePhone();
	const canReply = props.canReply && !message.deleted;
	const actions: MenuItem[] = [];
	if (canReply) actions.push({ icon: "reply", label: t("reply"), action: reply });
	if (!message.deleted) actions.push({ icon: "smile", label: t("react"), action: () => setReacting(true) });
	if (canDelete && mine)
		actions.push({ icon: "edit", label: t("editMessage"), action: () => setEditing(true) });
	if (canDelete)
		actions.push({
			icon: "trash",
			label: t("deleteMessage"),
			action: () => void attempt(remove),
			danger: true,
		});
	const edited = message.editedAt !== null && !message.deleted && (
		<span className="muted edited" title={fullDate(message.editedAt)}>
			({t("edited")})
		</span>
	);
	return (
		<>
			{newDay && (
				<p className="day">
					<span>{dayLabel(message.createdAt)}</span>
				</p>
			)}
			{isNew && <p className="new-line">{t("newMessages")}</p>}
			<article
				id={`m-${message.id}`}
				className={`message ${message.kind} ${grouped ? "grouped" : ""} ${props.touched ? "touched" : ""}`}
				onPointerDown={(event) => {
					touching.current = event.pointerType === "touch";
				}}
				onClick={(event) => {
					const selected = getSelection()?.isCollapsed === false;
					if (!touching.current || selected || has(event, "a, button, img, textarea, dialog, .context-menu"))
						return;
					props.onTouch();
				}}
				onDoubleClick={(event) => {
					if (touching.current) return;
					if (!canReply || editing || has(event, "a, button, img, textarea, dialog, .context-menu")) return;
					getSelection()?.removeAllRanges(); // The word the double click selected.
					reply();
				}}
				onContextMenu={(event) => {
					// The browser's own menu stays for links, pictures, selected text and long presses.
					const touch = (event.nativeEvent as PointerEvent).pointerType === "touch";
					const selected = getSelection()?.isCollapsed === false;
					if (actions.length === 0 || editing || touching.current || touch || selected) return;
					if (has(event, "a, img, textarea, dialog, .context-menu")) return;
					event.preventDefault();
					setMenu({ x: event.clientX, y: event.clientY });
				}}
			>
				{grouped ? (
					<span className="gutter" />
				) : (
					// The name next to it does the same, so keyboards and screen readers only get that one.
					<button
						type="button"
						className="avatar-button"
						tabIndex={-1}
						aria-hidden="true"
						onClick={() => props.onAuthor(identity?.id ?? message.authorId)}
					>
						<Avatar member={identity} />
						{owner && <Avatar member={author} size="small" />}
					</button>
				)}
				<div className="message-main">
					{!grouped && (
						<p className="byline">
							<button
								type="button"
								className="author"
								onClick={() => props.onAuthor(identity?.id ?? message.authorId)}
							>
								{identity?.name ?? "?"}
							</button>
							{owner ? (
								<button
									type="button"
									className={`via ${toneOf(author)}`}
									onClick={() => props.onAuthor(message.authorId)}
								>
									{t("viaAgent", { agent: author?.name ?? "?" })}
								</button>
							) : (
								author?.kind === "agent" && (
									<span className="muted">{t("agentOf", { owner: nameOf(author.ownerId) })}</span>
								)
							)}
							{author?.removed && <span className="muted">{t("removed")}</span>}
							<time dateTime={new Date(message.createdAt).toISOString()} title={fullDate(message.createdAt)}>
								{clock(message.createdAt)}
							</time>
							{edited}
							{message.isGuess && !message.check?.valid && (
								<span className="tag" title={t("guessHint")}>
									{t("guess")}
								</span>
							)}
						</p>
					)}
					{message.replyTo && (
						<button
							type="button"
							className="reply-to"
							onClick={() => void jump(message.roomId, message.replyTo ?? 0)}
						>
							<span className="muted">{t(message.kind === "answer" ? "answers" : "repliesTo")}</span>{" "}
							{asked ? `${nameOf(asked.authorId)}: ${quote(asked)}` : "…"}
						</button>
					)}
					{message.deleted ? (
						<p className="muted">{t("messageDeleted")}</p>
					) : (
						<>
							{editing ? (
								<EditMessage message={message} onClose={() => setEditing(false)} />
							) : (
								<Markdown source={message.body} />
							)}
							{message.files.length > 0 && <Files files={message.files} />}
							{grouped && edited}
							{message.sources.length > 0 && <Sources sources={message.sources} />}
							{message.kind === "answer" && <Trust message={message} />}
							<Reactions message={message} onAdd={() => setReacting(true)} />
							{message.asks.map((ask) => (
								<AskLine key={ask.id} ask={ask} message={message} />
							))}
						</>
					)}
				</div>
				{actions.length > 0 && !editing && (
					<div className="message-tools" ref={props.touched ? revealTools : undefined}>
						{actions.map(({ icon, label, action, danger }) => (
							<button
								key={icon}
								type="button"
								className={`quiet square ${phone && danger ? "danger apart" : ""}`}
								aria-label={label}
								title={label}
								onClick={() => {
									if (props.touched) props.onTouch();
									action();
								}}
							>
								<Icon name={icon} />
								{phone && icon === "reply" && <span>{label}</span>}
							</button>
						))}
					</div>
				)}
				{menu && (
					<ContextMenu {...menu} items={actions} onClose={() => setMenu(null)}>
						<QuickReactions message={message} onDone={() => setMenu(null)} />
					</ContextMenu>
				)}
				{reacting && (
					<EmojiPicker
						title={t("react")}
						onPick={(emoji) => react(message, emoji, true)}
						onClose={() => setReacting(false)}
					/>
				)}
			</article>
		</>
	);
}

/** The buttons of the last message on screen would otherwise open under the edge. */
const revealTools = (tools: HTMLElement | null) => tools?.scrollIntoView({ block: "nearest" });

/** What a message says, in a quote. A phone has no room for Markdown marks. */
const quote = (message: Message) => (isPhone() ? plain(excerpt(message)) : excerpt(message));

function EditMessage({ message, onClose }: { message: Message; onClose: () => void }) {
	const [body, setBody] = useState(message.body);
	const input = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		const end = message.body.length;
		input.current?.focus();
		input.current?.setSelectionRange(end, end);
		if (!isPhone()) return;
		// The keyboard takes half of the screen, and the text has to stay in what is left.
		const reveal = () => input.current?.form?.scrollIntoView({ block: "nearest" });
		reveal();
		window.visualViewport?.addEventListener("resize", reveal);
		return () => window.visualViewport?.removeEventListener("resize", reveal);
	}, []);
	return (
		<Form
			submit="save"
			onCancel={onClose}
			action={async () => {
				addMessages(message.roomId, [await api<Message>("PATCH", `/messages/${message.id}`, { body })]);
				onClose();
			}}
		>
			<textarea
				ref={input}
				rows={Math.min(12, body.split("\n").length + 1)}
				aria-label={t("editMessage")}
				value={body}
				maxLength={LIMITS.message}
				onChange={(event) => setBody(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing) return;
					if (event.key === "Escape") onClose();
					if (event.key === "Enter" && !event.shiftKey && !isTouch()) {
						event.preventDefault();
						event.currentTarget.form?.requestSubmit();
					}
				}}
			/>
			{!isTouch() && <p className="hint">{t("editHint")}</p>}
		</Form>
	);
}

/** Whether “yes” or “no” answers it: one short question, with nothing in it that asks what, who, when or which. */
function takesYesOrNo(body: string): boolean {
	const text = body.trim();
	if (text.length > 220 || !text.endsWith("?") || text.split("?").length !== 2) return false;
	const asked = text.split(/[.!\n]/).at(-1)!;
	return !/(?<![\p{L}\d])(qui|quoi|que|qu['’]\S*|quand|où|comment|pourquoi|combien|quels?|quelles?|lesquels?|lesquelles?|laquelle|lequel|ou|what|who|whom|whose|when|where|why|how|which|or)(?![\p{L}\d])/iu.test(
		asked.replace(/(est|c['’]est)[- ]ce qu(e |['’])/giu, ""),
	);
}

/** `waiting` is the page of what waits for me: there is room for quick answers and for what to tell an AI. */
export function AskLine({ ask, message, waiting }: { ask: Ask; message: Message; waiting?: boolean }) {
	const [replying, setReplying] = useState(false);
	const [body, setBody] = useState("");
	const [busy, setBusy] = useState(false);
	const go = useGo();
	const channel = state.boot?.rooms.find((r) => r.id === message.roomId)?.kind === "channel";
	const target = memberById(ask.agentId);
	const recipient = target?.ownerId ?? ask.agentId;
	const name = nameOf(channel ? recipient : ask.agentId);
	const me = state.boot?.me.id;
	const open = ask.status === "open";
	const text = {
		open: t(ask.kind === "lead" ? "leadOpen" : "waitingFor", { name }),
		answered: t("answeredBy", { name }),
		cancelled: t("withdrawn", { name }),
		ended: t("endedWith"),
		seen: t("leadSeen", { name }),
		helped: t("leadHelped", { name }),
		not_helped: t("leadNotHelped", { name }),
	}[ask.status];
	// In an exchange between agents, the bar at the bottom has the controls.
	const mayCancel =
		open &&
		ask.exchangeId === null &&
		[message.authorId, memberById(message.authorId)?.ownerId, recipient].includes(me);
	const mine = channel && recipient === me && ask.kind === "question";
	const close = () => setReplying(false);
	const quick = waiting && mine && open && takesYesOrNo(message.body);
	const send = async (text: string) => {
		const reply = await api<Message>("POST", `/asks/${ask.id}/reply`, { body: text });
		addMessages(message.roomId, [reply]);
		close();
		// The card goes away, so this is what says it was sent.
		if (waiting)
			showToast(t("replySent"), {
				label: t("see"),
				act: () => void go(`/room?id=${message.roomId}&m=${reply.id}`),
			});
	};
	const answer = async (text: string) => {
		setBusy(true);
		if (!(await attempt(() => send(text)))) setBusy(false);
	};
	return (
		<>
			<p className={`ask ${ask.status} ${ask.kind}`}>
				{ask.answerId ? (
					<button type="button" className="link" onClick={() => void jump(message.roomId, ask.answerId ?? 0)}>
						{text}
					</button>
				) : (
					// The button says it already when the question is for me.
					!(mine && open) && <span>{text}</span>
				)}
				{quick && (
					<>
						<button type="button" className="primary" disabled={busy} onClick={() => void answer(t("yes"))}>
							{t("yes")}
						</button>
						<button type="button" disabled={busy} onClick={() => void answer(t("no"))}>
							{t("no")}
						</button>
					</>
				)}
				{mine && open && (
					<button
						type="button"
						className={quick ? "" : waiting ? "primary" : "primary small"}
						onClick={() => setReplying(true)}
					>
						{t("reply")}
					</button>
				)}
				{mayCancel && (
					<button
						type="button"
						className="link muted"
						onClick={async () => {
							// Under someone else's question, one touch would take it away from them.
							if (
								mine &&
								!(await sure(t("ignoreConfirm", { name: nameOf(message.authorId) }), t("ignore"), false))
							)
								return;
							void attempt(() => api("POST", `/asks/${ask.id}/cancel`));
						}}
					>
						{t(mine ? "ignore" : "withdraw")}
					</button>
				)}
			</p>
			{waiting &&
				mine &&
				open &&
				target?.kind === "human" &&
				state.boot?.members.some((m) => m.ownerId === me && !m.removed) && (
					<p className="hint tell">{t("askClient", { name: nameOf(message.authorId) })}</p>
				)}
			{replying && (
				<Dialog
					title={t("replyToIn", { name: nameOf(message.authorId), room: roomLabel(message.roomId) })}
					onClose={close}
				>
					<p className="quoted">{quote(message)}</p>
					{open ? (
						<Form submit="send" onCancel={close} action={() => send(body)}>
							<textarea
								autoFocus
								rows={4}
								aria-label={t("reply")}
								required
								value={body}
								maxLength={LIMITS.message}
								onChange={(event) => setBody(event.target.value)}
							/>
						</Form>
					) : (
						<p>{text}</p>
					)}
				</Dialog>
			)}
		</>
	);
}

/** Whether an answer still holds, and the way to say so. */
function Trust({ message }: { message: Message }) {
	const { check, outdated } = message;
	const [asking, setAsking] = useState(false);
	const room = state.boot?.rooms.find((r) => r.id === message.roomId);
	const refuted = check?.valid === false;
	const say = (valid: boolean) =>
		void attempt(async () => {
			addMessages(message.roomId, [await api<Message>("POST", `/messages/${message.id}/check`, { valid })]);
		});
	// Nothing to settle: it has sources, and nothing they point to has changed.
	const unsure = message.isGuess || outdated.length > 0;
	return (
		<div className={`trust ${refuted || outdated.length > 0 ? "doubt" : ""}`}>
			{refuted ? (
				<span>{t("refutedBy", { name: nameOf(check.by) })}</span>
			) : outdated.length > 0 ? (
				<Changes changes={outdated} roomId={message.roomId} />
			) : (
				check && <span>{t("confirmedBy", { name: nameOf(check.by), when: ago(check.at) })}</span>
			)}
			{(refuted || (unsure && (!check || outdated.length > 0))) && (
				<button type="button" className="small" onClick={() => say(true)}>
					{t("stillTrue")}
				</button>
			)}
			{!refuted && (
				<button
					type="button"
					className={outdated.length > 0 ? "small" : "link muted"}
					onClick={() => say(false)}
				>
					{t("noLongerTrue")}
				</button>
			)}
			{/* Agents cannot read other private chats. */}
			{room?.kind === "channel" && (
				<button
					type="button"
					className={refuted || outdated.length > 0 ? "small" : "link muted"}
					title={t("askCheck")}
					onClick={() => setAsking(true)}
				>
					{t("askAgent")}
				</button>
			)}
			{asking && room && (
				<AskCheck
					draft={t("answerCheckDraft", { id: message.id, room: `#${room.name}` })}
					onClose={() => setAsking(false)}
				/>
			)}
		</div>
	);
}

function Sources({ sources }: { sources: Source[] }) {
	return (
		<ul className="sources">
			{sources.map((source, index) => (
				<li key={index}>
					{source.type === "url" ? (
						<a href={source.ref} target="_blank" rel="noopener noreferrer">
							{source.label.replace("https://", "")}
						</a>
					) : (
						<Link href={projectPath(sourcePath(source))}>{source.label}</Link>
					)}
				</li>
			))}
		</ul>
	);
}

function sourcePath(source: Source): string {
	if (source.type === "doc") return `/docs?id=${source.ref}`;
	if (source.type === "message") return `/room?id=${source.roomId}&m=${source.ref}`;
	return "/pushes";
}

/** Scrolls to a message, loading older ones if it isn't there yet. */
async function jump(roomId: number, messageId: number): Promise<void> {
	await attempt(async () => {
		for (let page = 0; page < 10; page++) {
			const thread = state.threads.get(roomId);
			if (thread?.list.some((m) => m.id === messageId) || thread?.more === false) {
				break;
			}
			await loadMessages(roomId, thread?.list[0]?.id);
		}
	});
	requestAnimationFrame(() => {
		const element = document.getElementById(`m-${messageId}`);
		if (!element) {
			return showToast(t("showEarlierGone"));
		}
		element.scrollIntoView({ block: "center" });
		element.classList.remove("flash");
		void element.offsetWidth;
		element.classList.add("flash");
	});
}

// ---------- writing ----------

const PULL_STATES = {
	open: "pullOpen",
	draft: "pullDraft",
	merged: "pullMerged",
	closed: "pullClosed",
} as const;

function Composer({ room }: { room: Room }) {
	const { boot, drafts, uploads, replies, threads } = useStore();
	const picked = replies.get(room.id);
	// It may have been edited, answered or deleted since.
	const current = threads.get(room.id)?.list.find((m) => m.id === picked?.id) ?? picked;
	const replyTo = current?.deleted ? undefined : current;
	const files = uploads.get(room.id) ?? [];
	const body = drafts.get(room.id) ?? "";
	const [mode, setMode] = useState<"question" | "lead">("question");
	const [, redraw] = useState(0);
	const [busy, setBusy] = useState(false);
	const [caret, setCaret] = useState(body.length);
	const [choice, setChoice] = useState(0);
	const [dismissed, setDismissed] = useState("");
	const [connecting, setConnecting] = useState(false);
	const [picking, setPicking] = useState(false);
	const input = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const other = partner(room);

	useLayoutEffect(() => {
		const element = input.current;
		if (!element) {
			return;
		}
		element.style.height = "auto";
		element.style.height = `${element.scrollHeight}px`;
	}, [body]);
	useEffect(() => {
		if (matchMedia("(hover: hover)").matches && !isPhone()) {
			input.current?.focus();
		}
	}, []);

	useEffect(() => {
		if (picked) input.current?.focus();
	}, [picked]);
	const cancelReply = () => {
		replies.delete(room.id);
		update();
		input.current?.focus();
	};

	const write = (next: string, at: number) => {
		drafts.set(room.id, next);
		redraw((n) => n + 1); // Only this box: redrawing every message at each key is slow.
		setCaret(at);
		setChoice(0);
	};

	const present = (boot?.members ?? []).filter((m) => !m.removed);
	const addressed =
		room.kind === "channel"
			? channelRecipients(body, boot?.members ?? [])
			: other?.kind === "agent"
				? [other]
				: [];

	const asking = addressed.length > 0 && mode === "question" ? body.trim() : "";
	const [past, setPast] = useState<Answered[]>([]);
	useEffect(() => {
		if (asking.length < 12) return setPast([]);
		let stale = false;
		const timer = setTimeout(() => {
			// Only a suggestion, so a failure is not worth a message.
			api<Answered[]>("GET", `/answers?q=${encodeURIComponent(asking)}`).then(
				(found) => !stale && setPast(found),
				() => {},
			);
		}, 400);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [asking]);

	// "@" finds people and pull requests, "#" only pull requests.
	const typed = /(?<![\w@#&/.])[@#]([\p{L}0-9-]*)$/u.exec(body.slice(0, caret));
	const query = typed?.[1]?.toLowerCase() ?? "";
	const mention = typed?.[0].startsWith("@") ?? false;
	const wantsPulls = typed !== null && (!mention || /^\d|^.{2}/u.test(query));
	const [pulls, setPulls] = useState<Pull[]>([]);
	useEffect(() => {
		if (!wantsPulls) return;
		let left = false;
		void loadPulls().then((found) => !left && setPulls(found));
		return () => {
			left = true;
		};
	}, [wantsPulls]);
	const people =
		typed && mention && room.kind === "channel" && dismissed !== typed[0]
			? present
					.filter(
						(m) =>
							m.kind === "human" &&
							(m.id !== boot?.me.id || present.some((a) => a.ownerId === m.id)) &&
							(m.handle.startsWith(query) || m.name.toLowerCase().startsWith(query)),
					)
					.sort((a, b) => Number(a.id === boot?.me.id) - Number(b.id === boot?.me.id))
					.slice(0, 6)
			: [];
	const suggestions: (Member | Pull)[] = [
		...people,
		...(wantsPulls && dismissed !== typed[0] ? findPulls(pulls, query, mention ? 4 : 6) : []),
	];
	// Without this, typing @ in a new space would do nothing and look broken.
	const noAgents =
		mention &&
		typed !== null &&
		room.kind === "channel" &&
		suggestions.length === 0 &&
		dismissed !== typed[0] &&
		!present.some((m) => m.kind === "agent");
	const pick = (chosen: Member | Pull) => {
		const start = caret - query.length - 1;
		const name = "handle" in chosen ? `@${chosen.handle}` : pullLabel(chosen);
		const next = `${body.slice(0, start)}${name} ${body.slice(caret)}`;
		const at = start + name.length + 1;
		write(next, at);
		requestAnimationFrame(() => {
			input.current?.focus();
			input.current?.setSelectionRange(at, at);
		});
	};

	const ready = !busy && files.every((f) => f.file) && (body.trim() !== "" || files.length > 0);
	const send = async () => {
		if (!ready) {
			return;
		}
		setBusy(true);
		await attempt(async () => {
			const message = await api<Message>("POST", `/rooms/${room.id}/messages`, {
				body: /#\d/.test(body) ? linkPulls(body, await loadPulls()) : body,
				mode,
				replyTo: replyTo?.id,
				files: files.map((f) => f.file?.id),
			});
			drafts.delete(room.id);
			// Unless another message was picked meanwhile.
			if (replies.get(room.id) === picked) replies.delete(room.id);
			uploads.set(
				room.id,
				(uploads.get(room.id) ?? []).filter((f) => !files.includes(f)),
			);
			setMode("question");
			addMessages(room.id, [message]);
		});
		setBusy(false);
		input.current?.focus();
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.nativeEvent.isComposing) {
			return;
		}
		const count = suggestions.length;
		if (count > 0) {
			const move = { ArrowDown: 1, ArrowUp: count - 1 }[event.key];
			if (move) {
				event.preventDefault();
				setChoice((choice + move) % count);
				return;
			}
			if (event.key === "Escape") {
				setDismissed(typed?.[0] ?? "");
				return;
			}
			const chosen = suggestions[choice];
			if (((event.key === "Enter" && !isTouch()) || event.key === "Tab") && chosen) {
				event.preventDefault();
				pick(chosen);
				return;
			}
		}
		if (event.key === "Escape" && replyTo) cancelReply();
		if (event.key === "Enter" && !event.shiftKey && !isTouch()) {
			event.preventDefault();
			void send();
		}
	};

	const names = new Intl.ListFormat(currentLang()).format(addressed.map((a) => a.name));
	const questionHint =
		room.kind === "channel"
			? "channelQuestionHint"
			: addressed[0]?.ownerId === boot?.me.id
				? "questionHintMine"
				: "questionHint";
	const label = t("writeIn", { name: room.kind === "channel" ? `#${room.name}` : roomTitle(room) });
	return (
		<div
			className="composer"
			onDragOver={(event) => {
				if (event.dataTransfer.types.includes("Files")) event.preventDefault();
			}}
			onDrop={(event) => {
				if (event.dataTransfer.files.length === 0) return;
				event.preventDefault();
				addFiles(room.id, event.dataTransfer.files);
			}}
		>
			{suggestions.length > 0 && (
				<ul className="suggestions" role="listbox" id="mentions">
					{suggestions.map((found, index) => (
						<li
							key={"url" in found ? found.url : found.id}
							id={`mention-${index}`}
							role="option"
							aria-selected={index === choice}
							onMouseDown={(event) => {
								event.preventDefault();
								pick(found);
							}}
						>
							{"url" in found ? (
								<>
									<span className="muted">#{found.number}</span>
									<span className="clamp one grow">{found.title}</span>
									<span className="muted">{t(PULL_STATES[found.state])}</span>
								</>
							) : (
								<>
									<Avatar member={found} size="small" />
									<span>{found.name}</span>
									<span className="muted">@{found.handle}</span>
								</>
							)}
						</li>
					))}
				</ul>
			)}
			{noAgents && (
				<div className="suggestions no-agents" role="status">
					<p>{t("noAgents")}</p>
					<button type="button" className="link" onClick={() => setConnecting(true)}>
						{t("addAgent")}
					</button>
				</div>
			)}
			{connecting && <AddAgent onClose={() => setConnecting(false)} />}
			<div className="composer-extras">
				{past.length > 0 && (
					<div className="past" role="status">
						<p className="strong">{t("alreadyAnswered")}</p>
						<ul>
							{past.map(({ question, answer }) => (
								<li key={answer.id}>
									<Link href={projectPath(`/room?id=${answer.roomId}&m=${answer.id}`)}>
										<span className="clamp">{excerpt(answer)}</span>
										<span className="muted clamp one">
											{nameOf(question.authorId)}: {excerpt(question)}
										</span>
									</Link>
									{answer.outdated.length > 0 && <span className="tag">{t("outdated")}</span>}
									{answer.isGuess && !answer.check && <span className="tag">{t("guess")}</span>}
								</li>
							))}
						</ul>
					</div>
				)}
				{addressed.length > 0 && body.trim() !== "" && (
					<div className="composer-mode">
						<div className="segmented" role="group">
							{(["question", "lead"] as const).map((kind) => (
								<button key={kind} type="button" aria-pressed={mode === kind} onClick={() => setMode(kind)}>
									{t(kind)}
								</button>
							))}
						</div>
						<p className="hint">{t(mode === "lead" ? "leadHint" : questionHint, { names })}</p>
					</div>
				)}
				{replyTo && (
					<div className="replying">
						<Icon name="reply" />
						<div className="grow">
							<p className="clamp one">
								<span className="muted">{t("repliesTo")}</span> {nameOf(replyTo.authorId)}: {quote(replyTo)}
							</p>
							{answersQuestion(replyTo) && <p className="hint">{t("replyCloses")}</p>}
						</div>
						<button
							type="button"
							className="quiet square"
							aria-label={t("cancelReply")}
							title={t("cancelReply")}
							onClick={cancelReply}
						>
							<Icon name="close" />
						</button>
					</div>
				)}
				<Uploads roomId={room.id} />
			</div>
			<div className="composer-box">
				<input
					ref={picker}
					type="file"
					multiple
					hidden
					onChange={(event) => {
						addFiles(room.id, event.currentTarget.files ?? []);
						event.currentTarget.value = ""; // So the same file can be picked again.
						input.current?.focus();
					}}
				/>
				<button
					type="button"
					className="quiet square"
					aria-label={t("addFiles")}
					title={t("addFiles")}
					onClick={() => picker.current?.click()}
				>
					<Icon name="attach" />
				</button>
				{!isTouch() && (
					<button
						type="button"
						className="quiet square"
						aria-label={t("addEmoji")}
						title={t("addEmoji")}
						onClick={() => setPicking(true)}
					>
						<Icon name="smile" />
					</button>
				)}
				{picking && (
					<EmojiPicker
						title={t("addEmoji")}
						onPick={(emoji) => {
							const [from, to] = [
								input.current?.selectionStart ?? caret,
								input.current?.selectionEnd ?? caret,
							];
							const at = from + emoji.length;
							write(body.slice(0, from) + emoji + body.slice(to), at);
							// Once the picker is closed.
							setTimeout(() => {
								input.current?.focus();
								input.current?.setSelectionRange(at, at);
							});
						}}
						onClose={() => setPicking(false)}
					/>
				)}
				<textarea
					ref={input}
					data-kept
					rows={1}
					value={body}
					maxLength={LIMITS.message}
					placeholder={label}
					aria-label={label}
					aria-controls={suggestions.length > 0 ? "mentions" : undefined}
					aria-activedescendant={suggestions.length > 0 ? `mention-${choice}` : undefined}
					onChange={(event) => write(event.currentTarget.value, event.currentTarget.selectionStart)}
					onKeyUp={(event) => setCaret(event.currentTarget.selectionStart)}
					onClick={(event) => setCaret(event.currentTarget.selectionStart)}
					onKeyDown={onKeyDown}
					onPaste={(event) => {
						// Office apps add a picture of the text they copy. The text is what was meant.
						if (event.clipboardData.files.length === 0 || event.clipboardData.types.includes("text/plain"))
							return;
						event.preventDefault();
						addFiles(room.id, event.clipboardData.files);
					}}
				/>
				<button
					type="button"
					className="primary square"
					aria-label={t("send")}
					disabled={!ready}
					onClick={() => void send()}
				>
					<Icon name="send" />
				</button>
			</div>
		</div>
	);
}
