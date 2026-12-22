"use client";

import { ChatsView, Discussions } from "../web/discussions.tsx";
import { firstChannel } from "../web/place.ts";
import { usePhone } from "../web/ui.tsx";

/** A phone starts with the conversations. A wide screen lists them beside the first one. */
export default function Home() {
	const id = firstChannel();
	return usePhone() ? <Discussions /> : <ChatsView id={id} target={null} />;
}
