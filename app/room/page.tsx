"use client";

import { useSearchParams } from "next/navigation";
import { useId } from "../../web/place.ts";
import { RoomView } from "../../web/room.tsx";

export default function RoomPage() {
	const id = useId() ?? 0;
	const target = Number(useSearchParams().get("m")) || null;
	return <RoomView key={id} id={id} target={target} />;
}
