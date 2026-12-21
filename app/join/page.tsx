"use client";

import { firstChannel } from "../../web/place.ts";
import { RoomView } from "../../web/room.tsx";

/** Signed out, the shell shows the invite form here. Signed in, there is nothing to join. */
export default function Join() {
	const id = firstChannel();
	return <RoomView key={id} id={id} target={null} />;
}
