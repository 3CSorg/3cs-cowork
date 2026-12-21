self.addEventListener("push", (event) => {
	event.waitUntil(
		(async () => {
			let data = {};
			try {
				data = event.data.json() ?? {};
			} catch {}
			const ua = self.navigator.userAgent;
			const safari =
				/iPhone|iPad|iPod/.test(ua) || (/AppleWebKit|Safari/.test(ua) && !/Chrome|Chromium|Android/.test(ua));
			if (!safari && typeof data.project === "string" && Number.isInteger(data.roomId)) {
				const windows = await self.clients
					.matchAll({ type: "window", includeUncontrolled: true })
					.catch(() => []);
				if (
					windows.some((w) => {
						const u = new URL(w.url);
						return (
							w.focused &&
							w.visibilityState === "visible" &&
							u.pathname === "/room" &&
							u.searchParams.get("project") === data.project &&
							u.searchParams.get("id") === String(data.roomId)
						);
					})
				)
					return;
			}
			const tag = typeof data.tag === "string" ? data.tag : "";
			await self.registration.showNotification(typeof data.title === "string" ? data.title : "3CS Cowork", {
				body: typeof data.body === "string" ? data.body : "",
				icon: "/icon-192.png",
				badge: "/badge.png",
				tag,
				renotify: !!tag,
				data: { url: data.url },
			});
		})(),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	event.waitUntil(
		(async () => {
			const raw = event.notification.data?.url;
			if (typeof raw !== "string") return;
			let url;
			try {
				url = new URL(raw, self.location.origin);
			} catch {
				return;
			}
			if (url.origin !== self.location.origin || url.pathname !== "/room") return;
			const project = url.searchParams.get("project");
			if (!project || !url.searchParams.get("id")) return;
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			const tab = windows.find((w) => new URL(w.url).searchParams.get("project") === project);
			if (tab) {
				try {
					tab.postMessage({ type: "notification-room", url: url.pathname + url.search });
					await tab.focus();
					return;
				} catch {}
			}
			await self.clients.openWindow(url.href);
		})(),
	);
});

// Let a signed-in page verify the account before registering a replacement.
// With no open page, the next startup does the same check.
self.addEventListener("pushsubscriptionchange", (event) => {
	event.waitUntil(
		self.clients
			.matchAll({ type: "window" })
			.then((tabs) => tabs[0]?.postMessage({ type: "notification-refresh" })),
	);
});
