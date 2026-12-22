"use client";

import Link from "next/link";
import type { Change } from "./shared.ts";
import { ago, t } from "./i18n.ts";
import { projectPath } from "./store.ts";

/** "Possibly out of date", with a link to each thing that changed. */
export function Changes({ changes, roomId }: { changes: Change[]; roomId?: number }) {
	return (
		<span>
			<span className="strong">{t("outdated")}</span>
			{changes.map((change) => (
				<span key={change.type + change.ref + change.label}>
					{" · "}
					<Link href={projectPath(changePath(change, roomId))}>{changeText(change)}</Link>
				</span>
			))}
		</span>
	);
}

function changeText(change: Change): string {
	const key = {
		doc: "docChanged",
		file: "fileChanged",
		message: "messageChanged",
		question: "questionChanged",
	} as const;
	return t(key[change.type], { label: change.label, when: ago(change.at) });
}

function changePath(change: Change, roomId = 0): string {
	if (change.type === "doc") return `/docs?id=${change.ref}`;
	return change.type === "message" || change.type === "question"
		? `/room?id=${roomId}&m=${change.ref}`
		: "/pushes";
}
