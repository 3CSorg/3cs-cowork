import type { Metadata, Viewport } from "next";
import { type ReactNode, Suspense } from "react";
import { EARLY } from "../web/early.ts";
import { Shell } from "../web/shell.tsx";
import "./globals.css";

export const metadata: Metadata = {
	title: "3CS Cowork",
	manifest: "/manifest.webmanifest",
	appleWebApp: { capable: true, title: "3CS Cowork" },
	icons: { apple: "/apple-touch-icon.png" },
	referrer: "no-referrer",
};
export const viewport: Viewport = {
	viewportFit: "cover",
	themeColor: [
		{ media: "(prefers-color-scheme: light)", color: "#eef1f7" },
		{ media: "(prefers-color-scheme: dark)", color: "#0a0e18" },
	],
	colorScheme: "light dark",
};

export default function Layout({ children }: { children: ReactNode }) {
	return (
		<html lang="en" data-theme-by="3CatSpam" suppressHydrationWarning>
			<head>
				<script dangerouslySetInnerHTML={{ __html: EARLY }} />
			</head>
			<body>
				<Suspense>
					<Shell>{children}</Shell>
				</Suspense>
			</body>
		</html>
	);
}
