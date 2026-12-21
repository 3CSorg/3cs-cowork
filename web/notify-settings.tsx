import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { currentLang, t, type TextKey } from "./i18n.ts";
import { api, attempt, roomLabel, state, useStore, waitingCount } from "./store.ts";
import {
	availability,
	enabled,
	syncNotifications,
	disableNotifications,
	unsubscribeBrowser,
	groups,
	mergeSettings,
	projectPreset,
	detectPreset,
	presets,
	type Preferences,
	type Changes,
	type Mode,
} from "./notify.ts";
import type { Room } from "./shared.ts";
import { Dialog } from "./ui.tsx";

export function useNotifications() {
	const router = useRouter();
	const { status } = useStore();
	const count = waitingCount();
	useEffect(() => {
		if (status === "loading") return;
		if (status === "ready" && count) void navigator.setAppBadge?.(count).catch(() => {});
		else void navigator.clearAppBadge?.().catch(() => {});
	}, [status, count]);
	useEffect(() => {
		if (status === "signedOut") void unsubscribeBrowser().catch(() => {});
		if (status !== "ready") return;
		const refresh = () => void syncNotifications().catch(() => {});
		refresh();
		function receive({ data }: MessageEvent) {
			if (data?.type === "notification-refresh") refresh();
			if (data?.type !== "notification-room") return;
			const url = new URL(data.url, location.origin);
			if (
				url.origin === location.origin &&
				url.pathname === "/room" &&
				url.searchParams.get("project") === state.boot?.space.id
			)
				router.push(url.pathname + url.search);
		}
		navigator.serviceWorker?.addEventListener("message", receive);
		return () => navigator.serviceWorker?.removeEventListener("message", receive);
	}, [status, router]);
}

function Device() {
	const [on, setOn] = useState(false);
	const [busy, setBusy] = useState(true);
	const [reason, setReason] = useState(availability);
	async function refresh() {
		setReason(availability());
		setOn(!availability() && (await enabled()));
	}
	useEffect(() => {
		const load = () => void attempt(refresh).finally(() => setBusy(false));
		load();
		window.addEventListener("focus", load);
		window.addEventListener("storage", load);
		return () => {
			window.removeEventListener("focus", load);
			window.removeEventListener("storage", load);
		};
	}, []);
	return (
		<div className="notify-device">
			<div className="grow">
				<p className="strong">{t("notifyDevice")}</p>
				<p className="hint">{t(reason ?? (on ? "notifyOn" : "notifyOff"))}</p>
			</div>
			{!reason && (
				<button
					type="button"
					className={on ? "" : "primary"}
					disabled={busy}
					onClick={() => {
						setBusy(true);
						void attempt(async () => {
							try {
								if (on) await disableNotifications();
								else await syncNotifications(true);
							} finally {
								await refresh();
							}
						}).finally(() => setBusy(false));
					}}
				>
					{t(on ? "notifyDisable" : "notifyEnable")}
				</button>
			)}
		</div>
	);
}

async function loadSettings() {
	return (await api<{ settings: Preferences }>("GET", "/notifications")).settings;
}

export function NotifySettings() {
	const [open, setOpen] = useState(false);
	return (
		<>
			<h3>{t("notifyTitle")}</h3>
			<button type="button" onClick={() => setOpen(true)}>
				{t("notifyChoose")}
			</button>
			{open && <Panel close={() => setOpen(false)} />}
		</>
	);
}

const modes = { all: "notifyAll", tags: "notifyTags", none: "notifyNone" } as const;
export function RoomBell({ room }: { room: Room }) {
	const [open, setOpen] = useState(false);
	const [mode, setMode] = useState<Mode>();
	useEffect(() => {
		let active = true;
		const update = (event: Event) => setMode((event as CustomEvent<Preferences>).detail.rooms[room.id]);
		void loadSettings()
			.then((p) => {
				if (active) setMode(p.rooms[room.id]);
			})
			.catch(() => {});
		window.addEventListener("notification-settings", update);
		return () => {
			active = false;
			window.removeEventListener("notification-settings", update);
		};
	}, [room.id]);
	const label = t("notifyTitle") + " · " + t(mode ? modes[mode] : "notifyInherit");
	return (
		<>
			<button
				type="button"
				className="quiet square"
				title={label}
				aria-label={label}
				onClick={() => setOpen(true)}
			>
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.8"
					aria-hidden="true"
				>
					<path
						d="M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0"
						fill={mode === "all" ? "currentColor" : "none"}
					/>
					{mode === "none" && <path d="M2 2l20 20" />}
				</svg>
			</button>
			{open && <Panel room={room} close={() => setOpen(false)} />}
		</>
	);
}

function Panel({ room, close }: { room?: Room; close: () => void }) {
	const [prefs, setPrefs] = useState<Preferences>();
	const [failed, setFailed] = useState(false);
	const [off, setOff] = useState(false);
	const [saving, setSaving] = useState(false);
	const pending = useRef(0);
	const saved = useRef<Preferences>(undefined);
	const saves = useRef(Promise.resolve());
	const { boot, toast } = useStore();
	useEffect(() => {
		void attempt(async () => {
			const p = await loadSettings();
			saved.current = p;
			setPrefs(p);
			window.dispatchEvent(new CustomEvent("notification-settings", { detail: p }));
			if (room) setOff(!!availability() || !(await enabled()));
		}).then((ok) => {
			if (!ok) setFailed(true);
		});
	}, []);
	function save(change: Changes) {
		if (!prefs) return;
		pending.current += 1;
		setSaving(true);
		setPrefs(mergeSettings(prefs, change));
		// One after the other, so quick clicks all count. The last answer has the final word.
		saves.current = saves.current.then(async () => {
			await attempt(async () => {
				saved.current = await api<Preferences>("PUT", "/notifications/settings", change);
				window.dispatchEvent(new CustomEvent("notification-settings", { detail: saved.current }));
			});
			pending.current -= 1;
			if (pending.current > 0) return;
			setPrefs(saved.current);
			setSaving(false);
		});
	}
	function picker(r: Room) {
		return (
			<label key={r.id}>
				{roomLabel(r.id)}
				<select
					value={prefs?.rooms[r.id] ?? ""}
					onChange={(e) => save({ rooms: { [r.id]: (e.target.value || null) as Mode | null } })}
				>
					<option value="">{t("notifyInherit")}</option>
					<option value="all">{t("notifyAll")}</option>
					{r.kind === "channel" && <option value="tags">{t("notifyTags")}</option>}
					<option value="none">{t("notifyNone")}</option>
				</select>
			</label>
		);
	}
	return (
		<Dialog title={t("notifyTitle")} onClose={close} className="notify">
			{toast && (
				<p role="alert" className="toast">
					{toast}
				</p>
			)}
			{!room && <Device />}
			{off && <p className="hint">{t("notifyOff")}</p>}
			{!prefs ? (
				<p>{t(failed ? "notifyFailed" : "loading")}</p>
			) : (
				<fieldset aria-busy={saving}>
					{room ? (
						picker(room)
					) : (
						<>
							<label>
								{t("notifyProject")} · {boot?.space.name}
								<select
									value={detectPreset(prefs.project)}
									onChange={(e) => save({ project: projectPreset(e.target.value) })}
								>
									{presets.map((k) => (
										<option key={k} value={k}>
											{t(k)}
										</option>
									))}
									<option disabled value="notifyCustom">
										{t("notifyCustom")}
									</option>
								</select>
							</label>
							<details>
								<summary>{t("notifyFine")}</summary>
								{Object.entries(groups).map(([group, kinds]) => (
									<section key={group}>
										<h3>{t(group as TextKey)}</h3>
										{kinds.map((kind) => (
											<label key={kind}>
												<input
													type="checkbox"
													checked={prefs.project[kind]}
													onChange={(e) => save({ project: { [kind]: e.target.checked } })}
												/>
												{t(("notify_" + kind) as TextKey)}
											</label>
										))}
									</section>
								))}
								<details>
									<summary>{t("notifyRooms")}</summary>
									{boot?.rooms.map(picker)}
								</details>
								<AccountSettings account={prefs.account} save={save} />
							</details>
						</>
					)}
				</fieldset>
			)}
		</Dialog>
	);
}

function AccountSettings({
	account,
	save,
}: {
	account: Preferences["account"];
	save: (change: Changes) => void;
}) {
	const { quiet, pausedUntil, preview } = account;
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	function schedule(change: Partial<typeof quiet>) {
		save({ account: { quiet: { ...quiet, ...change, timeZone: zone } } });
	}
	const tomorrow = new Date();
	tomorrow.setDate(tomorrow.getDate() + 1);
	tomorrow.setHours(8, 0, 0, 0);
	const forever = Date.UTC(9999, 0);
	const paused = pausedUntil && pausedUntil > Date.now();
	return (
		<>
			<h3>{t("notifyAccount")}</h3>
			<label>
				<input
					type="checkbox"
					checked={preview}
					onChange={(e) => save({ account: { preview: e.target.checked } })}
				/>
				{t("notifyPreview")}
			</label>
			<label>
				{t("notifyPause")}
				<select
					value={paused ? (pausedUntil >= forever ? "forever" : "until") : "resume"}
					onChange={(e) => {
						const value = e.target.value;
						save({
							account: {
								pausedUntil:
									value === "resume"
										? null
										: value === "hour"
											? Date.now() + 3600000
											: value === "morning"
												? +tomorrow
												: forever,
							},
						});
					}}
				>
					<option value="resume">{t("notifyResume")}</option>
					{paused && (
						<option disabled value="until">
							{new Date(pausedUntil).toLocaleString(currentLang())}
						</option>
					)}
					<option value="hour">{t("notifyHour")}</option>
					<option value="morning">{t("notifyMorning")}</option>
					<option value="forever">{t("notifyForever")}</option>
				</select>
			</label>
			<label>
				<input type="checkbox" checked={quiet.on} onChange={(e) => schedule({ on: e.target.checked })} />
				{t("notifyQuiet")}
			</label>
			{quiet.on && (
				<>
					<p className="hint">
						{t("notifyDays")} · {quiet.timeZone}
					</p>
					{(["from", "to"] as const).map((k) => (
						<label key={k}>
							{t(k === "from" ? "notifyFrom" : "notifyTo")}
							<input
								type="time"
								value={quiet[k]}
								onChange={(e) => {
									if (e.target.value) schedule({ [k]: e.target.value });
								}}
							/>
						</label>
					))}
					<div className="notify-days">
						{[1, 2, 3, 4, 5, 6, 0].map((day) => (
							<label key={day}>
								<input
									type="checkbox"
									checked={quiet.days.includes(day)}
									onChange={(e) =>
										schedule({
											days: e.target.checked ? [...quiet.days, day] : quiet.days.filter((d) => d !== day),
										})
									}
								/>
								{new Date(2023, 0, 1 + day).toLocaleDateString(currentLang(), { weekday: "short" })}
							</label>
						))}
					</div>
				</>
			)}
			<p className="hint">{t("notifyDropped")}</p>
		</>
	);
}
