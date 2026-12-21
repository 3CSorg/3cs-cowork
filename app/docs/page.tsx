"use client";

import { BarEdge } from "../../web/bars.tsx";
import { DocView, DocsView } from "../../web/docs.tsx";
import { useId } from "../../web/place.ts";

export default function DocsPage() {
	const id = useId();
	return (
		<div className={`docs ${id ? "has-doc" : ""}`}>
			<DocsView openId={id} />
			{id && <BarEdge name="docs" />}
			{id && <DocView key={id} id={id} />}
		</div>
	);
}
