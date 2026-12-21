"use client";

import { useEffect, useState } from "react";
import { t } from "./i18n.ts";

type InstallPrompt = Event & { prompt(): Promise<unknown> };
let promptEvent: InstallPrompt | undefined;
const changed = "cowork-install";

export function Pwa() {
	const [waiting, setWaiting] = useState<ServiceWorker>();
	useEffect(() => {
		if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
		function capture(event: Event) {
			event.preventDefault();
			promptEvent = event as InstallPrompt;
			window.dispatchEvent(new Event(changed));
		}
		function installed() {
			promptEvent = undefined;
			window.dispatchEvent(new Event(changed));
		}
		window.addEventListener("beforeinstallprompt", capture);
		window.addEventListener("appinstalled", installed);
		navigator.serviceWorker
			.register("/sw.js", { updateViaCache: "none" })
			.then((reg) => {
				function check() {
					if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
				}
				check();
				function watch() {
					reg.installing?.addEventListener("statechange", check);
				}
				watch();
				reg.addEventListener("updatefound", watch);
				window.addEventListener("focus", () => void reg.update().catch(() => {}));
			})
			.catch(console.error);
		return () => {
			window.removeEventListener("beforeinstallprompt", capture);
			window.removeEventListener("appinstalled", installed);
		};
	}, []);
	if (!waiting) return null;
	function reload() {
		if (waiting?.state === "activated" || waiting?.state === "redundant") return location.reload();
		navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
		waiting?.postMessage("activate");
	}
	return (
		<button type="button" className="pwa-update" onClick={reload}>
			{t("updateApp")}
		</button>
	);
}

export function InstallApp() {
	const [mode, setMode] = useState<"ios" | "prompt" | null>(null);
	useEffect(() => {
		const standalone = matchMedia("(display-mode: standalone)");
		function check() {
			const ios =
				/iPhone|iPad|iPod/.test(navigator.userAgent) ||
				(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
			const safari = ios && /Version\/.*Safari/.test(navigator.userAgent);
			setMode(
				standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone
					? null
					: promptEvent
						? "prompt"
						: safari
							? "ios"
							: null,
			);
		}
		check();
		window.addEventListener(changed, check);
		standalone.addEventListener("change", check);
		return () => {
			window.removeEventListener(changed, check);
			standalone.removeEventListener("change", check);
		};
	}, []);
	if (!mode) return null;
	if (mode === "ios")
		return (
			<>
				<h3>{t("installApp")}</h3>
				<p className="hint">{t("installIOS")}</p>
			</>
		);
	return (
		<div>
			<button
				type="button"
				onClick={() => {
					void promptEvent?.prompt();
					promptEvent = undefined;
					setMode(null);
				}}
			>
				{t("installApp")}
			</button>
		</div>
	);
}
