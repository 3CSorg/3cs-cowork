"use client";

import { useNotifications } from "./notify-settings.tsx";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { loadBars } from "./bars.tsx";
import { Entry, SaveKey } from "./entry.tsx";
import { t } from "./i18n.ts";
import { useId } from "./place.ts";
import { Pwa } from "./pwa.tsx";
import { Sidebar } from "./sidebar.tsx";
import { init, projectPath, state, update, waitingCount, useStore } from "./store.ts";
import { parentOf, trail } from "./trail.ts";
import { Doubts, Empty, Icon, isPhone, usePhone } from "./ui.tsx";

/** Everything around the page: signing in, the navigation and notices. */
export function Shell({ children }: { children: ReactNode }) {
	const { status, newKey, online, toast, boot } = useStore();
	const phone = usePhone();
	const path = usePathname();
	const id = useId();
	const placed = useListBelow();
	/** An open canvas takes the whole screen. Its arrow leads back to the others. */
	const alone = path === "/mockups" && id !== null;
	useNotifications();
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
	const unread = boot?.rooms.some((r) => r.lastMessageId > r.lastReadId);
	useEffect(() => {
		document.title = `${unread ? "• " : ""}${boot ? `${boot.space.name} · ` : ""}3CS Cowork`;
	});

	return (
		<>
			<Pwa />
			{(status === "loading" || (status === "ready" && !newKey && !placed)) && (
				<p className="loading">{online || status !== "loading" ? t("loading") : ""}</p>
			)}
			{status === "loading" && !online && (
				<div className="unreachable">
					<Empty icon="status" title={t("noConnection")} hint={t("noConnectionHint")} />
				</div>
			)}
			{status === "signedOut" && <Entry />}
			{status === "ready" && newKey && <SaveKey value={newKey} />}
			{status === "ready" && !newKey && placed && (
				<div className={`shell ${alone && !phone ? "alone" : ""}`}>
					{!phone && !alone && <Sidebar />}
					<main>{children}</main>
					{phone && (!id || path === "/tasks") && TABS.some((tab) => tab.to === path) && <Tabs path={path} />}
				</div>
			)}
			<Doubts />
			{!online && status !== "loading" && <Notice role="status" text={t("offline")} />}
			{toast && <Notice role="alert" text={toast.text} action={toast.action} />}
		</>
	);
}

/** On a phone it goes over an open dialog, so what went wrong there can be read. */
function Notice({ role, text, action }: { role: "status" | "alert" } & NonNullable<typeof state.toast>) {
	const notice = useRef<HTMLParagraphElement>(null);
	useLayoutEffect(() => {
		const shown = notice.current;
		if (!shown || !isPhone() || role === "status") return;
		shown.popover = "manual";
		shown.showPopover();
	}, [text]);
	return (
		<p key={text} ref={notice} className="toast" role={role}>
			{text}
			{action && (
				<button
					type="button"
					className="link"
					onClick={() => {
						update({ toast: null });
						action.act();
					}}
				>
					{action.label}
				</button>
			)}
		</p>
	);
}

/**
 * A direct link or a notification opens one page alone. On a phone, this first puts its list under it, so that
 * going back leads there instead of leaving the app. Returns whether the page can show.
 */
function useListBelow(): boolean {
	const { status } = useStore();
	const router = useRouter();
	const address = usePathname() + useSearchParams();
	const wanted = useRef("");
	const [step, setStep] = useState<"list" | "page" | "done">(() =>
		isPhone() && trail().depth === 0 && parentOf(location.href) ? "list" : "done",
	);
	useEffect(() => {
		if (status !== "ready" || step === "done") return;
		const here = location.pathname + location.search;
		const list = parentOf(here);
		if (step === "list" && list) {
			wanted.current = here;
			router.replace(projectPath(list));
			setStep("page");
		} else if (trail().depth > 0 || step === "list") setStep("done");
		else if (here !== wanted.current) router.push(wanted.current);
	}, [status, step, address]);
	return step === "done";
}

const TABS = [
	{ to: "/", icon: "chat", text: "chatsTab" },
	{ to: "/mockups", icon: "mockup", text: "mockups" },
	{ to: "/waiting", icon: "inbox", text: "inboxTab" },
	{ to: "/docs", icon: "doc", text: "docs" },
	{ to: "/tasks", icon: "task", text: "tasks" },
] as const;

/** A phone's lists, with what waits for me in the middle. Going back from the others leads to the chats. */
function Tabs({ path }: { path: string }) {
	const { boot } = useStore();
	const count = waitingCount();
	const unread = boot?.rooms.some((r) => r.lastMessageId > r.lastReadId);
	return (
		<nav className="tabs" aria-label={t("menu")}>
			{TABS.map(({ to, icon, text }) => (
				<Link
					key={to}
					className={`tab ${to === "/waiting" ? "main" : ""}`}
					href={projectPath(to)}
					replace={path !== "/"}
					aria-current={path === to ? "page" : undefined}
					onClick={(event) => {
						if (path === to) {
							event.preventDefault();
							document.querySelector("main .scroll")?.scrollTo({ top: 0, behavior: "smooth" });
						} else if (to === "/" && trail().from === "/") {
							event.preventDefault();
							history.back();
						}
					}}
				>
					<span className="tab-icon">
						<Icon name={icon} />
						{to === "/waiting" && count > 0 && <span className="count">{count}</span>}
						{to === "/" && unread && <span className="dot" role="img" aria-label={t("newMessages")} />}
					</span>
					{t(text)}
				</Link>
			))}
		</nav>
	);
}
