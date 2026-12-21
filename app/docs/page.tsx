"use client";

import { DocView, DocsView } from "../../web/docs.tsx";
import { useId } from "../../web/place.ts";

export default function DocsPage() {
	const id = useId();
	return id ? <DocView key={id} id={id} /> : <DocsView />;
}
