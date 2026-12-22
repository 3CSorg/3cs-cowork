"use client";

import { useSearchParams } from "next/navigation";
import { state } from "./store.ts";

/** The number in `?id=`, or null. */
export function useId(): number | null {
	const id = Number(useSearchParams().get("id"));
	return id > 0 ? id : null;
}

export function firstChannel(): number {
	return state.boot?.rooms.find((room) => room.kind === "channel")?.id ?? 0;
}
