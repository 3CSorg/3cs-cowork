"use client";

import { MockupEditor } from "../../web/mockup-editor.tsx";
import { MockupsView } from "../../web/mockups.tsx";
import { useId } from "../../web/place.ts";

export default function MockupsPage() {
	const id = useId();
	return id ? <MockupEditor key={id} id={id} /> : <MockupsView />;
}
