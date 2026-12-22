"use client";

import { useSearchParams } from "next/navigation";
import { ChatsView } from "../../web/discussions.tsx";
import { useId } from "../../web/place.ts";
import { RoomView } from "../../web/room.tsx";
import { usePhone } from "../../web/ui.tsx";

export default function RoomPage() {
	const id = useId() ?? 0;
	const target = Number(useSearchParams().get("m")) || null;
	return usePhone() ? <RoomView key={id} id={id} target={target} /> : <ChatsView id={id} target={target} />;
}
