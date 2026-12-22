"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import type { Member, Message } from "./shared.ts";
import { FirstTop } from "./first-top.tsx";
import { ago, fullDate, quantity, t } from "./i18n.ts";
import { Files } from "./files.tsx";
import { Markdown, plain } from "./markdown.tsx";
import { AskLine, ExchangeBar } from "./room.tsx";
import { Working } from "./status.tsx";
import { MyTasks } from "./tasks.tsx";
import { excerpt, memberById, nameOf, projectPath, roomLabel, stuckRooms, useStore } from "./store.ts";
import { AgentPair, Avatar, Empty, Icon, useKeptScroll, usePhone } from "./ui.tsx";

/** One thing that waits for me. The first one is open, the others are a line each until I pick them. */
interface Item {
	key: string;
	picture: ReactNode;
	/** Who it comes from. */
	name: string;
	/** What it says on its line. */
	text: string;
	roomId: number;
	/** The message to go to. */
	message?: Message;
	/** What is not said by the message: that it is an answer, or a discussion out of messages. */
	tag?: string;
	body: ReactNode;
}

/** Short enough to be read as a title. */
const isShort = (body: string) => body.length <= 160 && !/\n|```|https?:/.test(body);

/** The message without my own name in front, as it is addressed to me anyway. */
function withoutMe(body: string, me: Member | undefined): string {
	const mention = `@${me?.handle}`;
	const rest = body.trimStart();
	if (!me || !rest.toLowerCase().startsWith(mention) || /^[\w-]/.test(rest.slice(mention.length)))
		return body;
	const said = rest.slice(mention.length).replace(/^[\s,:]+/, "");
	return said ? said[0]!.toUpperCase() + said.slice(1) : body;
}

/** Everything that waits for me, from every room. Opening the room settles answers and discussions. */
export function WaitingView() {
	const { boot, waiting } = useStore();
	const phone = usePhone();
	const list = useKeptScroll("waiting");
	const [picked, setPicked] = useState<string | null>(null);
	const me = memberById(boot?.me.id ?? null);

	const items: Item[] = [
		...waiting.questions.map((question) => ({
			key: `question ${question.id}`,
			picture: <Avatar member={memberById(question.authorId)} />,
			name: nameOf(question.authorId),
			text: withoutMe(excerpt(question), me),
			roomId: question.roomId,
			message: question,
			body: (
				<>
					<Said message={question} me={me} />
					{question.asks
						.filter((ask) => ask.status === "open")
						.map((ask) => {
							const agent = memberById(ask.agentId);
							const direct = boot?.rooms.find((r) => r.id === question.roomId)?.kind === "dm";
							return (
								<div key={ask.id}>
									<AskLine ask={ask} message={question} waiting />
									{direct && agent?.ownerId === boot?.me.id && (
										<p className="hint">{t("tellAgent", { name: nameOf(ask.agentId) })}</p>
									)}
								</div>
							);
						})}
				</>
			),
		})),
		...waiting.answers.map(({ question, answer }) => ({
			key: `answer ${answer.id}`,
			picture: <Avatar member={memberById(answer.authorId)} />,
			name: nameOf(answer.authorId),
			text: withoutMe(excerpt(answer), me),
			roomId: answer.roomId,
			message: answer,
			tag: t("newAnswer"),
			body: (
				<>
					<p className="muted clamp">
						{t("youAsked")} {excerpt(question)}
					</p>
					<Said message={answer} me={me} />
					<p className="ask">
						<Link className="button primary" href={projectPath(`/room?id=${answer.roomId}&m=${answer.id}`)}>
							{t("see")}
						</Link>
					</p>
				</>
			),
		})),
		...stuckRooms().map((room) => ({
			key: `room ${room.id}`,
			picture: <AgentPair room={room} />,
			name: roomLabel(room.id),
			text: t("stuckForYou"),
			roomId: room.id,
			tag: t("needsMore"),
			body: <ExchangeBar room={room} />,
		})),
	];
	const open = items.find((item) => item.key === picked) ?? items[0];

	return (
		<div className="page">
			{phone && <FirstTop title={t("forYou")} />}
			<div className="scroll" {...list}>
				<div className="for-me">
					<div className="for-me-main">
						{items.length === 0 ? (
							<Empty icon="check" title={t("nothingForYou")} hint={t("nothingForYouHint")} />
						) : (
							<>
								<h1>{items.length === 1 ? t("oneWaits") : t("someWait", { n: quantity(items.length) })}</h1>
								<ul>
									{items.map((item, index) => (
										<li key={item.key}>
											{item === open ? (
												<Big item={item} at={index + 1} of={items.length} />
											) : (
												<button type="button" className="line tall" onClick={() => setPicked(item.key)}>
													{item.picture}
													<span className="grow">
														<span className="line-name">{plain(item.text)}</span>
														<span className="line-text">
															{item.name}
															{item.message &&
																` · ${roomLabel(item.roomId)} · ${ago(item.message.createdAt)}`}
														</span>
													</span>
													{item.tag && item.message && <span className="chip">{item.tag}</span>}
													<Icon name="next" />
												</button>
											)}
										</li>
									))}
								</ul>
							</>
						)}
					</div>
					<div>
						<Working />
						<MyTasks />
					</div>
				</div>
			</div>
		</div>
	);
}

function Said({ message, me }: { message: Message; me: Member | undefined }) {
	const body = withoutMe(message.body, me);
	return (
		<>
			{body && (
				<div className={isShort(body) ? "said short" : "said"}>
					<Markdown source={body} />
				</div>
			)}
			{message.files.length > 0 && <Files files={message.files} />}
		</>
	);
}

function Big({ item, at, of }: { item: Item; at: number; of: number }) {
	const { message, roomId } = item;
	return (
		<article className={`big ${memberById(message?.authorId ?? null)?.kind === "agent" ? "from-ai" : ""}`}>
			<header>
				{item.picture}
				<p className="grow">
					<span className="strong">{item.name}</span>{" "}
					{item.tag && message && <span className="chip">{item.tag}</span>}
					<span className="where">
						{message && (
							<>
								<time
									dateTime={new Date(message.createdAt).toISOString()}
									title={fullDate(message.createdAt)}
								>
									{ago(message.createdAt)}
								</time>
								{", "}
							</>
						)}
						<Link href={projectPath(`/room?id=${roomId}${message ? `&m=${message.id}` : ""}`)}>
							{roomLabel(roomId)}
						</Link>
					</span>
				</p>
				{of > 1 && <span className="muted at">{t("position", { n: at, max: of })}</span>}
			</header>
			{item.body}
		</article>
	);
}
