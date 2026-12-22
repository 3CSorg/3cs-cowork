/** Where a message is, compared with the part of the conversation on screen. */
export type Place = "up" | "here" | "down" | null;

/**
 * What counts as read. Reading starts once the first unread message has been on screen: the ones after it count as
 * they come into view, and those jumped over do not. `away` says where to look for the unread ones.
 */
export function readUpTo(
	unread: readonly { id: number }[],
	placeOf: (id: number) => Place,
	started: boolean,
): { started: boolean; away: "up" | "down"; id: number | undefined } {
	const first = unread[0] ? placeOf(unread[0].id) : null;
	if (first === "here") started = true;
	const seen = (place: Place) => place === "up" || place === "here";
	return {
		started,
		away: first === "up" && !started ? "up" : "down",
		id: started ? unread.findLast(({ id }) => seen(placeOf(id)))?.id : undefined,
	};
}
