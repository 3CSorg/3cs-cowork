"use client";

import { useEffect, useRef, useState } from "react";
import { t } from "./i18n.ts";
import { canReload, reload, returnToPlace, watchActivity } from "./reload.ts";

type InstallPrompt = Event & { prompt(): Promise<unknown> };
let promptEvent: InstallPrompt | undefined;
const changed = "cowork-install";

/** Installs the service worker, and moves to new versions by itself. The button is for those who are busy. */
export function Pwa() {
	const [late, setLate] = useState(false);
	const now = useRef(() => {});
	useEffect(() => {
		if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
		const { serviceWorker } = navigator;
		const watching = new AbortController();
		const { signal } = watching;
		let reg: ServiceWorkerRegistration | undefined;
		/** Another tab already moved to the new version. */
		let behind = false;
		let since = 0;
		let asked = false;

		const move = () => {
			if (behind || !reg?.waiting) return reload();
			// The page reloads once the new version is in charge.
			reg.waiting.postMessage("activate");
		};
		const check = () => {
			if (!behind && !(reg?.waiting && serviceWorker.controller)) return;
			since ||= Date.now();
			if (asked ? behind : canReload()) move();
			else if (Date.now() - since > 15_000) setLate(true);
		};
		now.current = () => {
			asked = true;
			move();
		};
		const look = () => void reg?.update().catch(() => {});

		addEventListener(
			"beforeinstallprompt",
			(event) => {
				event.preventDefault();
				promptEvent = event as InstallPrompt;
				dispatchEvent(new Event(changed));
			},
			{ signal },
		);
		addEventListener(
			"appinstalled",
			() => {
				promptEvent = undefined;
				dispatchEvent(new Event(changed));
			},
			{ signal },
		);
		let controlled = serviceWorker.controller !== null;
		serviceWorker.addEventListener(
			"controllerchange",
			() => {
				// The first one takes charge of a page that is already up to date.
				behind = controlled;
				controlled = true;
				check();
			},
			{ signal },
		);
		serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((found) => {
			reg = found;
			check();
		}, console.error);
		addEventListener("focus", look, { signal });
		addEventListener("cowork-back", look, { signal });
		document.addEventListener("visibilitychange", check, { signal });
		const checking = setInterval(check, 1000);
		const looking = setInterval(look, 30 * 60_000);
		const stopWatching = watchActivity();
		const stopReturning = returnToPlace();
		return () => {
			watching.abort();
			clearInterval(checking);
			clearInterval(looking);
			stopWatching();
			stopReturning();
		};
	}, []);
	if (!late) return null;
	return (
		<button type="button" className="pwa-update" onClick={() => now.current()}>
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
