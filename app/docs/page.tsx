"use client";

import { DocView, DocsView } from "../../web/docs.tsx";
import { useId } from "../../web/place.ts";

export default function DocsPage() {
	const id = useId();
	return (
		<div className={`docs ${id ? "has-doc" : ""}`}>
			<DocsView openId={id} />
			{id && <DocView key={id} id={id} />}
		</div>
	);
}
