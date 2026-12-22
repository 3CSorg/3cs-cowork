"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { usePathname } from "next/navigation";
import type { Lang } from "./shared.ts";
import { LIMITS } from "./shared.ts";
import { currentLang, t } from "./i18n.ts";
import { api, chooseLang, isLocal, projectPath, start, update } from "./store.ts";
import { CopyBlock, Field, Form } from "./ui.tsx";

export function LangPicker() {
	const pick = (lang: Lang, name: string) => (
		<button
			type="button"
			lang={lang}
			aria-pressed={currentLang() === lang}
			onClick={() => void chooseLang(lang)}
		>
			{name}
		</button>
	);
	return (
		<div className="segmented" role="group" aria-label={t("language")}>
			{pick("en", "English")}
			{pick("fr", "Français")}
		</div>
	);
}

function Frame(props: { title: string; hint: string; children: ReactNode }) {
	return (
		<main className="entry">
			<div className="entry-brand">
				<img src="/icon.svg" alt="" width="44" height="44" />
				<div>
					<p className="brand">3CS Cowork</p>
					<p>{t("appTagline")}</p>
				</div>
			</div>
			<section className="card">
				<h1>{props.title}</h1>
				<p>{props.hint}</p>
				{props.children}
			</section>
			<LangPicker />
		</main>
	);
}

async function enter(path: string, body: Record<string, string>): Promise<void> {
	const { key } = await api<{ key?: string }>("POST", path, { ...body, lang: currentLang() });
	// A fresh account must see its key even when sign-up started on another project's deep link.
	if (key) {
		sessionStorage.removeItem("cowork-project");
		window.history.replaceState(null, "", "/");
	}
	update({ newKey: key ?? null });
	await start();
}

export function Entry() {
	const invited = usePathname() === "/join";
	const [space = "", code = ""] = location.hash.slice(1).split(".");
	const [login, setLogin] = useState(false);
	const [name, setName] = useState("");
	const [spaceName, setSpaceName] = useState("");
	const [setupCode, setSetupCode] = useState("");
	const [key, setKey] = useState("");

	if (invited && !login) {
		return (
			<Frame title={t("joinTitle")} hint={t("joinHint")}>
				<Form
					submit="join"
					action={async () => {
						await enter("/join", { space, code, name });
					}}
				>
					<Field
						label="yourName"
						name="name"
						value={name}
						onInput={setName}
						maxLength={LIMITS.name}
						autoFocus
					/>
				</Form>
				<button type="button" className="link" onClick={() => setLogin(true)}>
					{t("haveKey")}
				</button>
			</Frame>
		);
	}
	if (login) {
		return (
			<Frame title={t("loginTitle")} hint={t("loginHint")}>
				<Form submit="login" action={() => enter("/login", { key: key.trim() })}>
					<Field label="personalKey" name="key" value={key} onInput={setKey} secret autoFocus />
				</Form>
				<button type="button" className="link" onClick={() => setLogin(false)}>
					{t(invited ? "joinTitle" : "noKey")}
				</button>
			</Frame>
		);
	}
	return (
		<Frame title={t("createTitle")} hint={t("createHint")}>
			<Form submit="create" action={() => enter("/spaces", { spaceName, name, setupCode })}>
				<Field
					label="spaceName"
					name="space"
					value={spaceName}
					onInput={setSpaceName}
					maxLength={LIMITS.name}
					autoFocus
				/>
				<Field label="yourName" name="name" value={name} onInput={setName} maxLength={LIMITS.name} />
				{!isLocal() && (
					<Field
						label="setupCode"
						hint="setupCodeHint"
						name="setup"
						value={setupCode}
						onInput={setSetupCode}
						secret
					/>
				)}
			</Form>
			<button type="button" className="link" onClick={() => setLogin(true)}>
				{t("haveKey")}
			</button>
		</Frame>
	);
}

/** Shown once, right after joining. */
export function SaveKey({ value }: { value: string }) {
	return (
		<Frame title={t("keyTitle")} hint={t("keyHint")}>
			<CopyBlock value={value} />
			<div className="actions">
				{/* The page under this one can still be the invitation, which would ask to join again. */}
				<button type="button" className="primary" onClick={() => location.replace(projectPath("/"))}>
					{t("keySaved")}
				</button>
			</div>
		</Frame>
	);
}
