"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { projectPath } from "./store.ts";
import { usePhone } from "./ui.tsx";

/** A wide screen has these in its side bar, so there the address leads to the start. */
export function PhoneOnly({ children }: { children: ReactNode }) {
	const phone = usePhone();
	const router = useRouter();
	useEffect(() => {
		if (!phone) router.replace(projectPath("/"));
	}, [phone]);
	return phone && children;
}
