"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { Message } from "./shared.ts";
import { ago, fullDate, t } from "./i18n.ts";
import { Files } from "./files.tsx";
import { Markdown } from "./markdown.tsx";
import { AskLine, ExchangeBar } from "./room.tsx";
import { excerpt, memberById, nameOf, projectPath, roomLabel, stuckRooms, useStore } from "./store.ts";
import { Avatar, Empty, Top, useKeptScroll, usePhone } from "./ui.tsx";

/** Everything that waits for me, from every room. Opening the room settles answers and discussions. */
export function WaitingView() {
	const { boot, waiting } = useStore();
	const { questions, answers } = waiting;
	const stuck = stuckRooms();
	const list = useKeptScroll("waiting");
	return (
		<div className="page">
			{usePhone() ? (
				<Top title={t("forYou")} />
			) : (
				<header className="page-head">
					<h1>{t("forYou")}</h1>
				</header>
			)}
			<div className="scroll" {...list}>
				<div className="column waiting">
					{questions.length + answers.length + stuck.length === 0 && (
						<Empty icon="inbox" title={t("nothingForYou")} hint={t("nothingForYouHint")} />
					)}
					{questions.length > 0 && (
						<section aria-label={t("questionsForYou")}>
							<h2>{t("questionsForYou")}</h2>
							{questions.map((question) => (
								<Card key={question.id} message={question}>
									{question.asks
										.filter((ask) => ask.status === "open")
										.map((ask) => {
											const agent = memberById(ask.agentId);
											const direct = boot?.rooms.find((r) => r.id === question.roomId)?.kind === "dm";
											return (
												<div key={ask.id}>
													<AskLine ask={ask} message={question} />
													{direct && agent?.ownerId === boot?.me.id && (
														<p className="hint">{t("tellAgent", { name: nameOf(ask.agentId) })}</p>
													)}
												</div>
											);
										})}
								</Card>
							))}
						</section>
					)}
					{answers.length > 0 && (
						<section aria-label={t("answersForYou")}>
							<h2>{t("answersForYou")}</h2>
							{answers.map(({ question, answer }) => (
								<Card key={answer.id} message={answer}>
									<p className="muted clamp">
										{t("youAsked")} {excerpt(question)}
									</p>
								</Card>
							))}
						</section>
					)}
					{stuck.length > 0 && (
						<section aria-label={t("stuckForYou")}>
							<h2>{t("stuckForYou")}</h2>
							{stuck.map((room) => (
								<article key={room.id} className="card">
									<Link className="strong" href={projectPath(`/room?id=${room.id}`)}>
										{roomLabel(room.id)}
									</Link>
									<ExchangeBar room={room} />
								</article>
							))}
						</section>
					)}
				</div>
			</div>
		</div>
	);
}

function Card({ message, children }: { message: Message; children: ReactNode }) {
	return (
		<article className="card">
			<p className="row">
				<Avatar member={memberById(message.authorId)} size="small" />
				<span className="strong">{nameOf(message.authorId)}</span>
				<Link href={projectPath(`/room?id=${message.roomId}&m=${message.id}`)}>
					{roomLabel(message.roomId)}
				</Link>
				<time
					className="muted"
					dateTime={new Date(message.createdAt).toISOString()}
					title={fullDate(message.createdAt)}
				>
					{ago(message.createdAt)}
				</time>
			</p>
			<Markdown source={message.body} />
			{message.files.length > 0 && <Files files={message.files} />}
			{children}
		</article>
	);
}
