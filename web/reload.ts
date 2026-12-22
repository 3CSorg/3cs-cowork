import { reloadKeepingDrafts, saving, state } from "./store.ts";

// A new version replaces the page by itself, when nobody loses anything and nobody is busy.

const PLACE = "cowork-place";
/** How long someone has to be still first, and how long with a message started. */
const STILL = 5_000;
const WRITING = 60_000;

let lastAction = 0;

/** Notes when someone last did something. Returns how to stop. */
export function watchActivity(): () => void {
	const watching = new AbortController();
	const note = () => void (lastAction = Date.now());
	note();
	for (const type of ["pointerdown", "pointermove", "keydown", "input", "wheel", "touchmove"])
		addEventListener(type, note, { capture: true, passive: true, signal: watching.signal });
	return () => watching.abort();
}

/** Text that comes back after a reload is under data-kept. Anything else typed would be lost. */
const unkept = (field: HTMLInputElement | HTMLTextAreaElement) =>
	field.value !== "" &&
	!["checkbox", "radio", "range", "hidden", "color"].includes(field.type) &&
	!field.closest("[data-kept]");

/** Whether the page can be replaced now. */
export function canReload(): boolean {
	if (saving() || state.newKey) return false;
	if ([...state.uploads.values()].some((files) => files.length > 0)) return false;
	// A mockup would lose its undo steps.
	if (document.querySelector("dialog[open], .context-menu, .mockup-layout")) return false;
	if ([...document.querySelectorAll<HTMLInputElement>("input, textarea")].some(unkept)) return false;
	// Older messages may have been loaded to read them.
	const room = document.querySelector(".messages");
	if (room && room.scrollHeight - room.scrollTop - room.clientHeight > 80) return false;
	if (document.visibilityState === "hidden") return true;
	if (getSelection()?.isCollapsed === false) return false;
	const field = document.activeElement?.closest<HTMLTextAreaElement>("input, textarea");
	return Date.now() - lastAction > (field?.value ? WRITING : STILL);
}

const lists = () => [...document.querySelectorAll<HTMLElement>(".scroll:not(.messages)")];
const here = () => location.pathname + location.search;

export function reload(): void {
	try {
		sessionStorage.setItem(PLACE, JSON.stringify([here(), lists().map((list) => list.scrollTop)]));
	} catch {
		// Without storage, the page opens at its top.
	}
	reloadKeepingDrafts();
}

/** After a reload, scrolls back to where the page was, once it is long enough. Returns how to stop. */
export function returnToPlace(): () => void {
	let place: [string, number[]] | null = null;
	try {
		place = JSON.parse(sessionStorage.getItem(PLACE) ?? "null");
		sessionStorage.removeItem(PLACE);
	} catch {
		// Nothing to go back to.
	}
	if (!place?.[1].some((top) => top > 0)) return () => {};
	const [path, tops] = place;
	const started = Date.now();
	const timer = setInterval(() => {
		const all = lists();
		const long = tops.every((top, i) => !top || (all[i]?.scrollHeight ?? 0) - all[i]?.clientHeight >= top);
		if (long && here() === path) tops.forEach((top, i) => top && (all[i].scrollTop = top));
		if (long || here() !== path || lastAction > started || Date.now() - started > 5000) clearInterval(timer);
	}, 100);
	return () => clearInterval(timer);
}
