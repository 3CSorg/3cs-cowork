"use client";

import { firstChannel } from "../web/place.ts";
import { RoomView } from "../web/room.tsx";

export default function Home() {
	const id = firstChannel();
	return <RoomView key={id} id={id} target={null} />;
}
