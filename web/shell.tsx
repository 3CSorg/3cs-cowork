"use client";

import { useNotifications } from "./notify-settings.tsx";
import { type ReactNode, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { firstChannel, usePlace } from "./place.ts";
import { loadBars } from "./bars.tsx";
import { Entry, SaveKey } from "./entry.tsx";
import { t } from "./i18n.ts";
import { Pwa } from "./pwa.tsx";
import { Sidebar } from "./sidebar.tsx";
import { init, projectPath, waitingCount, useStore } from "./store.ts";
import { Icon, leaveOverlay, useBackFallback } from "./ui.tsx";

/** Everything around the page: signing in, the sidebar and notices. */
export function Shell({ children }: { children: ReactNode }) {
	const { status, newKey, online, toast, boot } = useStore();
	const [menu, setMenu] = useState(false);
	useNotifications();
	useBackFallback(menu, () => setMenu(false));
	const place = usePlace();
	useEffect(() => setMenu(false), [place]); // Such as after creating a channel from the drawer.
	useEffect(() => {
		loadBars();
		init();
	}, []);

	useEffect(() => {
		const view = window.visualViewport;
		if (!view) return;
		const root = document.documentElement;
		const resize = () => {
			if (view.scale !== 1) return;
			root.style.setProperty("--visible-height", view.height + "px");
			root.style.setProperty("--visible-top", view.offsetTop + "px");
			root.toggleAttribute("data-keyboard", innerHeight - view.height > 100);
		};
		resize();
		view.addEventListener("resize", resize);
		view.addEventListener("scroll", resize);
		return () => {
			view.removeEventListener("resize", resize);
			view.removeEventListener("scroll", resize);
		};
	}, []);
	useEffect(() => {
		if (!menu) return;
		if (status !== "ready") {
			setMenu(false);
			return;
		}
		const wide = matchMedia("(min-width: 761px)");
		const close = () => setMenu(false);
		wide.addEventListener("change", close);
		const previous = document.querySelector<HTMLElement>(".menu-button");
		document.querySelector<HTMLElement>(".sidebar .space-name")?.focus();
		// Android Back dismisses native dialogs first, then the drawer.
		const watcher = typeof CloseWatcher !== "undefined" ? new CloseWatcher() : null;
		watcher?.addEventListener("close", close);
		const escape = (event: KeyboardEvent) => {
			if (!watcher && event.key === "Escape" && !document.querySelector("dialog[open]")) close();
		};
		window.addEventListener("keydown", escape);
		return () => {
			watcher?.destroy();
			wide.removeEventListener("change", close);
			window.removeEventListener("keydown", escape);
			if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
		};
	}, [menu, status]);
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
					<Sidebar
						onNavigate={() => {
							leaveOverlay();
							setMenu(false);
						}}
					/>
					{menu && (
						<button type="button" className="scrim" aria-label={t("close")} onClick={() => setMenu(false)} />
					)}
					<main inert={menu}>
						<button
							type="button"
							className="menu-button square"
							aria-label={t("menu")}
							aria-expanded={menu}
							onClick={() => setMenu(true)}
						>
							<img src="/icon.svg" alt="" width="30" height="30" />
						</button>
						{children}
					</main>
					<Tabs open={() => setMenu(true)} menu={menu} />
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

function Tabs({ open, menu }: { open: () => void; menu: boolean }) {
	const { boot } = useStore();
	const path = usePlace();
	const count = waitingCount();
	const lastRoom = useRef<string>(undefined);
	const inRoom = path.startsWith("/room");
	if (inRoom) lastRoom.current = path;
	const tab = (to: string, icon: "inbox" | "chat" | "search" | "doc", text: string, badge?: ReactNode) => (
		<Link
			className="tab"
			href={projectPath(to)}
			aria-current={path === to ? "page" : undefined}
			onClick={(event) => {
				// From a conversation, this lists them all.
				if (icon !== "chat" || !inRoom) return;
				event.preventDefault();
				open();
			}}
		>
			<span className="tab-icon">
				<Icon name={icon} />
				{badge}
			</span>
			{text}
		</Link>
	);
	return (
		<nav className="tabs" aria-label={t("menu")} inert={menu}>
			{tab("/waiting", "inbox", t("inboxTab"), count > 0 && <span className="count">{count}</span>)}
			{tab(
				lastRoom.current ?? "/room?id=" + firstChannel(),
				"chat",
				t("chatsTab"),
				boot?.rooms.some((r) => r.lastMessageId > r.lastReadId) && (
					<span className="dot" role="img" aria-label={t("newMessages")} />
				),
			)}
			{tab("/search", "search", t("search"))}
			{tab("/docs", "doc", t("docs"))}
		</nav>
	);
}
