import { api, state } from "./store.ts";

const choice = "cowork-notifications";

export function availability(): "notifyHome" | "notifyBlocked" | "notifyUnsupported" | null {
	if (
		(/iPhone|iPad|iPod/.test(navigator.userAgent) ||
			(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) &&
		!matchMedia("(display-mode: standalone)").matches &&
		!(navigator as Navigator & { standalone?: boolean }).standalone
	)
		return "notifyHome";
	if (!("Notification" in window && "PushManager" in window && "serviceWorker" in navigator))
		return "notifyUnsupported";
	if (Notification.permission === "denied") return "notifyBlocked";
	return null;
}

// Without X-Project, /me identifies the home account even in a linked project.
async function account() {
	const response = await fetch("/api/me", { cache: "no-store" });
	if (!response.ok) throw Error();
	const { space, me } = await response.json();
	return space.id + ":" + me.id;
}

export function matchesKey(key: ArrayBuffer | null, publicKey: string) {
	return (
		!!key &&
		btoa(String.fromCharCode(...new Uint8Array(key)))
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replace(/=+$/, "") === publicKey
	);
}

export async function enabled() {
	const saved = localStorage.getItem(choice);
	return !!saved && Notification.permission === "granted" && saved === (await account());
}

async function remove(sub: PushSubscription) {
	await Promise.all([sub.unsubscribe(), api("POST", "/notifications/remove", { endpoint: sub.endpoint })]);
}

export async function syncNotifications(turnOn = false) {
	if (availability()) return;
	if (turnOn && Notification.permission === "default") await Notification.requestPermission();
	if (Notification.permission !== "granted" || (!turnOn && !localStorage.getItem(choice))) return;
	const owner = await account();
	const boot = state.boot;
	if (!boot) return;
	const manager = (await navigator.serviceWorker.ready).pushManager;
	let sub = await manager.getSubscription();
	if (!turnOn && localStorage.getItem(choice) !== owner) {
		await sub?.unsubscribe();
		return;
	}
	const { publicKey } = await api<{ publicKey: string }>("GET", "/notifications");
	if (sub && !matchesKey(sub.options.applicationServerKey, publicKey)) {
		await remove(sub);
		sub = null;
	}
	if (!sub) sub = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
	if (!state.boot || (!turnOn && localStorage.getItem(choice) !== owner) || (await account()) !== owner) {
		await sub.unsubscribe();
		return;
	}
	await api("POST", "/notifications", { ...sub.toJSON(), owner });
	if (turnOn) localStorage.setItem(choice, owner);
}

export async function disableNotifications() {
	localStorage.removeItem(choice);
	const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
	if (sub) await remove(sub);
}

export async function unsubscribeBrowser() {
	const registration = await navigator.serviceWorker?.getRegistration();
	await (await registration?.pushManager?.getSubscription())?.unsubscribe();
}

export async function closeNotifications(tag: string) {
	const registration = await navigator.serviceWorker?.getRegistration();
	for (const notice of (await registration?.getNotifications?.({ tag })) ?? []) notice.close();
}

export const groups = {
	notifyYou: ["dm", "question", "lead", "answer"],
	notifyAgents: ["agentQuestion", "agentLead", "stuck"],
	notifyChannels: ["message", "agentMessage"],
} as const;
type Kind = (typeof groups)[keyof typeof groups][number];
type Project = Record<Kind, boolean>;
export type Mode = "all" | "tags" | "none";
type Quiet = { on: boolean; from: string; to: string; days: number[]; timeZone: string };
type Account = { pausedUntil: number | null; preview: boolean; quiet: Quiet };
export type Preferences = { account: Account; project: Project; rooms: Record<string, Mode> };
export type Changes = {
	account?: Partial<Account>;
	project?: Partial<Project>;
	rooms?: Record<string, Mode | null>;
};
export function mergeSettings(old: Preferences, change: Changes): Preferences {
	const rooms = { ...old.rooms };
	for (const [id, value] of Object.entries(change.rooms ?? {})) {
		if (value) rooms[id] = value;
		else delete rooms[id];
	}
	return {
		rooms,
		project: { ...old.project, ...change.project },
		account: { ...old.account, ...change.account },
	};
}
export const presets = ["notifyDefault", "notifyAll", "notifyNone"] as const;
export function projectPreset(value: string) {
	return Object.fromEntries(
		Object.values(groups)
			.flat()
			.map((kind) => [
				kind,
				value === "notifyAll" || (value === "notifyDefault" && kind !== "message" && kind !== "agentMessage"),
			]),
	) as Project;
}
export function detectPreset(project: Project) {
	return (
		presets.find((value) => {
			const expected = projectPreset(value);
			return Object.values(groups)
				.flat()
				.every((kind) => expected[kind] === project[kind]);
		}) ?? "notifyCustom"
	);
}
