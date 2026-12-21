"use client";

import { type ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { firstChannel, usePlace } from "./place.ts";
import { loadBars } from "./bars.tsx";
import { Entry, SaveKey } from "./entry.tsx";
import { t } from "./i18n.ts";
import { Sidebar } from "./sidebar.tsx";
import { init, projectPath, waitingCount, useStore } from "./store.ts";
import { Icon, useBackFallback } from "./ui.tsx";

/** Everything around the page: signing in, the sidebar and notices. */
export function Shell({ children }: { children: ReactNode }) {
	const { status, newKey, online, toast, boot } = useStore();
	const [menu, setMenu] = useState(false);
	useBackFallback(menu, () => setMenu(false));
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
		const previous = document.querySelector<HTMLElement>(".tabs button");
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
			{status === "loading" && <p className="loading">{t("loading")}</p>}
			{status === "signedOut" && <Entry />}
			{status === "ready" && newKey && <SaveKey value={newKey} />}
			{status === "ready" && !newKey && (
				<div className={`shell ${menu ? "menu-open" : ""}`}>
					<Sidebar
						onNavigate={() => {
							// The destination replaces the temporary drawer entry.
							if (history.state?.coworkOverlay) history.replaceState(null, "");
							setMenu(false);
						}}
					/>
					{menu && (
						<button type="button" className="scrim" aria-label={t("close")} onClick={() => setMenu(false)} />
					)}
					<main inert={menu}>{children}</main>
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
	const path = usePlace();
	const count = waitingCount();
	return (
		<nav className="tabs" aria-label={t("menu")} inert={menu}>
			<Link href={projectPath("/waiting")} aria-current={path === "/waiting" ? "page" : undefined}>
				<Icon name="inbox" />
				{t("inboxTab")}
				{count > 0 && <span className="count">{count}</span>}
			</Link>
			<Link
				href={projectPath("/room?id=" + firstChannel())}
				aria-current={path.startsWith("/room") ? "page" : undefined}
			>
				<Icon name="chat" />
				{t("chatsTab")}
			</Link>
			<Link href={projectPath("/search")} aria-current={path === "/search" ? "page" : undefined}>
				<Icon name="search" />
				{t("search")}
			</Link>
			<Link href={projectPath("/docs")} aria-current={path === "/docs" ? "page" : undefined}>
				<Icon name="doc" />
				{t("docs")}
			</Link>
			<button type="button" className="quiet" aria-expanded={menu} onClick={open}>
				<Icon name="menu" />
				{t("menu")}
			</button>
		</nav>
	);
}
