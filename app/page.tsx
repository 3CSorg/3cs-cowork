"use client";

import { Discussions } from "../web/discussions.tsx";
import { firstChannel } from "../web/place.ts";
import { RoomView } from "../web/room.tsx";
import { usePhone } from "../web/ui.tsx";

/** A phone starts with the conversations. A wide screen lists them beside the first one. */
export default function Home() {
	const id = firstChannel();
	return usePhone() ? <Discussions /> : <RoomView key={id} id={id} target={null} />;
}
