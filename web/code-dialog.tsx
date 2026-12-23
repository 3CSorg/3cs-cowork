"use client";

import { useMemo, useState } from "react";
import { t } from "./i18n.ts";
import { MOCKUP_ICONS } from "./icons.ts";
import { type Code, codeOf } from "./mockup-code.ts";
import { pictureUrl } from "./mockups.tsx";
import type { Design, MockupScreen } from "./shared.ts";
import { CopyBlock, Dialog } from "./ui.tsx";

const KINDS = [
	["html", "HTML", "html", "text/html"],
	["react", "React", "jsx", "text/javascript"],
	["css", "CSS", "css", "text/css"],
] as const satisfies ReadonlyArray<readonly [Exclude<keyof Code, "file">, ...string[]]>;

/** A screen as code, to copy or save. */
export function CodeDialog(props: { design: Design; screen: MockupScreen; onClose: () => void }) {
	const { design, onClose } = props;
	const [chosen, setChosen] = useState(props.screen.id);
	const [kind, setKind] = useState<Exclude<keyof Code, "file">>("html");
	const screen = design.screens.find((s) => s.id === chosen) ?? props.screen;
	const code = useMemo(
		() => codeOf(design, screen, { icons: MOCKUP_ICONS, picture: (id) => location.origin + pictureUrl(id) }),
		[design, screen],
	);
	const [, , ending, type] = KINDS.find(([name]) => name === kind)!;
	const save = () => {
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([code[kind]], { type }));
		link.download = `${code.file}.${ending}`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 1000);
	};
	return (
		<Dialog title={t("screenCode")} className="code" onClose={onClose}>
			<div className="row">
				<div className="segmented" role="group" aria-label={t("screenCode")}>
					{KINDS.map(([name, label]) => (
						<button key={name} type="button" aria-pressed={kind === name} onClick={() => setKind(name)}>
							{label}
						</button>
					))}
				</div>
				<select
					className="grow"
					aria-label={t("toolScreen")}
					value={screen.id}
					onChange={(event) => setChosen(event.currentTarget.value)}
				>
					{design.screens.map((s) => (
						<option key={s.id} value={s.id}>
							{s.name}
						</option>
					))}
				</select>
				<button type="button" onClick={save}>
					{t("downloadCode")}
				</button>
			</div>
			<p className="muted">{t(kind === "css" ? "screenCodeCss" : "screenCodeHint")}</p>
			<CopyBlock key={kind + screen.id} value={code[kind]} />
		</Dialog>
	);
}
