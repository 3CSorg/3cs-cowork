"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { state } from "./store.ts";

/** The number in `?id=`, or null. */
export function useId(): number | null {
	const id = Number(useSearchParams().get("id"));
	return id > 0 ? id : null;
}

/** Where we are, in the form the sidebar links use. The home page shows the first channel. */
export function usePlace(): string {
	const path = usePathname();
	const id = useId();
	if (path === "/") return `/room?id=${firstChannel()}`;
	return path === "/room" ? `/room?id=${id}` : path;
}

export function firstChannel(): number {
	return state.boot?.rooms.find((room) => room.kind === "channel")?.id ?? 0;
}
