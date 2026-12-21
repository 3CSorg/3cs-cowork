"use client";

import { useNotifications } from "./notify-settings.tsx";
import { type ReactNode, useEffect, useState } from "react";
import { loadBars } from "./bars.tsx";
import { Entry, SaveKey } from "./entry.tsx";
import { t } from "./i18n.ts";
import { Pwa } from "./pwa.tsx";
import { Sidebar } from "./sidebar.tsx";
import { init, useStore } from "./store.ts";
import { Icon } from "./ui.tsx";

/** Everything around the page: signing in, the sidebar and notices. */
export function Shell({ children }: { children: ReactNode }) {
	const { status, newKey, online, toast, boot } = useStore();
	const [menu, setMenu] = useState(false);
	useNotifications();
	useEffect(() => {
		loadBars();
		init();
	}, []);

	const unread = boot?.rooms.some((r) => r.lastMessageId > r.lastReadId);
	useEffect(() => {
		document.title = `${unread ? "• " : ""}${boot ? `${boot.space.name} · ` : ""}3CS Cowork`;
	});

	return (
		<>
			<Pwa />
			{status === "loading" && <p className="loading">{t("loading")}</p>}
			{status === "signedOut" && <Entry />}
			{status === "ready" && newKey && <SaveKey value={newKey} />}
			{status === "ready" && !newKey && (
				<div className={`shell ${menu ? "menu-open" : ""}`}>
					<Sidebar onNavigate={() => setMenu(false)} />
					{menu && (
						<button type="button" className="scrim" aria-label={t("close")} onClick={() => setMenu(false)} />
					)}
					<main>
						<button
							type="button"
							className="menu-button quiet square"
							aria-label={t("menu")}
							aria-expanded={menu}
							onClick={() => setMenu(true)}
						>
							<Icon name="menu" />
						</button>
						{children}
					</main>
				</div>
			)}
			{!online && (
				<p className="toast" role="status">
					{t("offline")}
				</p>
			)}
			{toast && (
				<p className="toast" role="alert">
					{toast}
				</p>
			)}
		</>
	);
}
