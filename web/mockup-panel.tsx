"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	SIZES,
	TRANSPARENT,
	actionsOf,
	asCss,
	carried,
	componentOf,
	css,
	familyOf,
	look,
	loops,
	newId,
	plainColor,
	variantOf,
	variantsOf,
	writes,
} from "./design.ts";
import { type TextKey, t } from "./i18n.ts";
import { MOCKUP_ICONS } from "./icons.ts";
import { BLOCKS, type Block, placed } from "./mockup-blocks.ts";
import { Thumbnail, pictureUrl } from "./mockups.tsx";
import { LIMITS } from "./shared.ts";
import type { Action, Design, MockupScreen, Shape, ShapeType, Stack, Swatch, TextStyle } from "./shared.ts";
import { stackOf, styleOf } from "./stacks.ts";
import { showToast } from "./store.ts";
import { Dialog, Icon } from "./ui.tsx";

type IconName = Parameters<typeof Icon>[0]["name"];
export type Tool = "select" | "screen" | "comment" | "pen" | ShapeType;

export const TOOLS: { tool: Tool; icon: IconName; label: TextKey; key: string }[] = [
	{ tool: "select", icon: "pointer", label: "toolSelect", key: "v" },
	{ tool: "screen", icon: "screen", label: "toolScreen", key: "f" },
	{ tool: "box", icon: "box", label: "toolBox", key: "r" },
	{ tool: "ellipse", icon: "ellipse", label: "toolEllipse", key: "o" },
	{ tool: "text", icon: "text", label: "toolText", key: "t" },
	{ tool: "button", icon: "button", label: "toolButton", key: "b" },
	{ tool: "input", icon: "input", label: "toolInput", key: "i" },
	{ tool: "image", icon: "image", label: "toolImage", key: "m" },
	{ tool: "path", icon: "pencil", label: "toolPath", key: "p" },
	{ tool: "pen", icon: "pen", label: "toolPen", key: "l" },
	{ tool: "comment", icon: "chat", label: "toolComment", key: "c" },
];
const LABELS = { icon: "toolIcon", instance: "toolInstance" } as const;
export const labelOf = (type: Tool) =>
	t(type === "icon" || type === "instance" ? LABELS[type] : TOOLS.find((item) => item.tool === type)!.label);
const LAYER_ICONS: Partial<Record<ShapeType, IconName>> = {
	path: "pencil",
	icon: "star",
	instance: "component",
};

export type Side = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type Change = Partial<Shape> & Partial<MockupScreen>;

/** What the panel asks the editor to do with what is picked. */
export interface Doing {
	set: (change: Change, label?: string) => void;
	/** Changes the mockup itself: its shared colors, its first screen. */
	setDesign: (change: Partial<Design>, label?: string) => void;
	align: (side: Side) => void;
	arrange: (down: boolean, gap?: number) => void;
	/** Has what is picked make room for each other by itself. */
	stack: () => void;
	setStack: (id: string, change: Partial<Stack> | null) => void;
	restack: (up: boolean) => void;
	duplicate: () => void;
	erase: () => void;
	group: (together: boolean) => void;
	makeComponent: () => void;
	addVariant: () => void;
	showCode: (screen: string) => void;
	detach: () => void;
	choosePicture: () => void;
	chooseIcon: () => void;
	goTo: (id: string) => void;
	play: (id: string) => void;
}

interface Picked {
	design: Design;
	shapes: Shape[];
	screens: MockupScreen[];
	doing: Doing;
}

// ---------- fields ----------

export function ToolButton(props: {
	icon: IconName;
	label: TextKey;
	onClick: () => void;
	pressed?: boolean;
}) {
	return (
		<button
			type="button"
			className="quiet square"
			aria-label={t(props.label)}
			title={t(props.label)}
			aria-pressed={props.pressed}
			onClick={props.onClick}
		>
			<Icon name={props.icon} />
		</button>
	);
}

/** Keeps what is typed until it is a number, so a field can be emptied on the way to another value. */
export function NumberField(props: {
	label: string;
	value: number;
	min: number;
	max?: number;
	step?: number;
	onChange: (n: number) => void;
}) {
	const { min, max = 50_000, step = 1 } = props;
	const [typed, setTyped] = useState<string | null>(null);
	return (
		<label className="prop">
			<span>{props.label}</span>
			<input
				type="number"
				min={min}
				max={max}
				step={step}
				value={typed ?? props.value}
				onChange={(event) => {
					setTyped(event.currentTarget.value);
					const n = Math.round(event.currentTarget.valueAsNumber / step) * step;
					if (n >= min && n <= max) props.onChange(+n.toFixed(2));
				}}
				onBlur={() => setTyped(null)}
			/>
		</label>
	);
}

function Select<T extends string>(props: {
	label: string;
	value: T;
	options: ReadonlyArray<readonly [T, string]>;
	onChange: (value: T) => void;
}) {
	return (
		<label className="prop">
			<span>{props.label}</span>
			<select value={props.value} onChange={(event) => props.onChange(event.currentTarget.value as T)}>
				{props.options.map(([value, label]) => (
					<option key={value} value={value}>
						{label}
					</option>
				))}
			</select>
		</label>
	);
}

function Segments<T extends string>(props: {
	label: string;
	value: T | undefined;
	options: ReadonlyArray<readonly [T, string, ReactNode]>;
	onPick: (value: T) => void;
}) {
	return (
		<div className="segmented" role="group" aria-label={props.label}>
			{props.options.map(([value, label, content]) => (
				<button
					key={value}
					type="button"
					aria-label={label}
					title={label}
					aria-pressed={props.value === value}
					onClick={() => props.onPick(value)}
				>
					{content}
				</button>
			))}
		</div>
	);
}

function Check(props: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
	return (
		<label className="check">
			<input
				type="checkbox"
				checked={props.checked}
				onChange={(event) => props.onChange(event.currentTarget.checked)}
			/>
			{props.label}
		</label>
	);
}

/** Folded until it is needed, or in use. */
function More({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
	return (
		<details className="more" open={open}>
			<summary>{title}</summary>
			<div>{children}</div>
		</details>
	);
}

export function ColorField(props: {
	label: string;
	value: string;
	clearable?: boolean;
	colors?: Swatch[];
	/** Adds the color to the shared ones, and uses it from there. */
	share?: (color: string) => void;
	onChange: (color: string) => void;
}) {
	const { colors = [] } = props;
	const [typed, setTyped] = useState<string | null>(null);
	const shared = props.value.startsWith("$") ? colors.find((c) => c.id === props.value.slice(1)) : undefined;
	const value = plainColor(props.value, colors);
	const digits = value.slice(1);
	const none =
		(digits.length === 4 && digits.endsWith("0")) || (digits.length === 8 && digits.endsWith("00"));
	// The browser's color picker only knows six digits.
	const solid = digits.length < 6 ? [...digits.slice(0, 3)].map((d) => d + d).join("") : digits.slice(0, 6);
	return (
		<div className="prop color">
			<span>{props.label}</span>
			<input
				type="color"
				className={none ? "none" : ""}
				aria-label={props.label}
				value={"#" + (none ? "ffffff" : solid)}
				onChange={(event) => props.onChange(event.currentTarget.value)}
			/>
			<input
				value={typed ?? (shared ? shared.name || shared.id : none ? "" : value)}
				placeholder={t("shapeNone")}
				aria-label={props.label}
				spellCheck={false}
				maxLength={40}
				onFocus={(event) => event.currentTarget.select()}
				onChange={(event) => {
					const next = event.currentTarget.value.trim().toLowerCase();
					setTyped(next);
					const color = next.startsWith("#") ? next : "#" + next;
					if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(color)) props.onChange(color);
				}}
				onBlur={() => setTyped(null)}
			/>
			{props.clearable && !none ? (
				<button
					type="button"
					className="quiet square"
					aria-label={`${props.label}: ${t("shapeNone")}`}
					title={t("shapeNone")}
					onClick={() => props.onChange(TRANSPARENT)}
				>
					<Icon name="close" />
				</button>
			) : (
				<i />
			)}
			{(colors.length > 0 || props.share) && (
				<div className="swatches">
					{colors.map((c) => (
						<button
							key={c.id}
							type="button"
							className="swatch"
							style={{ background: c.value }}
							aria-label={c.name || c.id}
							title={c.name || c.id}
							aria-pressed={props.value === "$" + c.id}
							onClick={() => props.onChange("$" + c.id)}
						/>
					))}
					{props.share && !shared && !none && (
						<button
							type="button"
							className="swatch add-one"
							aria-label={t("shareColor")}
							title={t("shareColor")}
							onClick={() => props.share!(value)}
						>
							<Icon name="plus" />
						</button>
					)}
				</div>
			)}
		</div>
	);
}

function TextLines({ align }: { align: "left" | "center" | "right" }) {
	const start = { left: 3, center: 5, right: 7 }[align];
	return (
		<svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
			<path d={`M3 4h10M${start} 8h6M3 12h10`} />
		</svg>
	);
}

// ---------- how it looks ----------

export function Properties({ design, shapes, screens, doing }: Picked) {
	const { set } = doing;
	const items = [...shapes, ...screens];
	const [item] = items;
	const only = items.length === 1;
	const shape = shapes[0];
	const style = shape && look(shape);
	const allShapes = shape && screens.length === 0;
	const stack = allShapes ? stackOf(design, shapes) : undefined;
	const all = (test: (shape: Shape) => boolean) => allShapes && shapes.every(test);
	const color = (
		label: TextKey,
		field: "fill" | "color" | "border" | "fill2",
		value: string,
		clearable = false,
	) => (
		<ColorField
			label={t(label)}
			value={value}
			clearable={clearable}
			colors={design.colors}
			share={(value) => {
				const id = newId();
				const n = (design.colors?.length ?? 0) + 1;
				doing.setDesign({ colors: [...(design.colors ?? []), { id, name: t("colorN", { n }), value }] });
				set({ [field]: "$" + id });
			}}
			onChange={(value) =>
				set({ [field]: field === "fill2" && value === TRANSPARENT ? undefined : value }, field)
			}
		/>
	);
	return (
		<section className="properties">
			{allShapes && (
				<div className="row tight">
					<ToolButton icon="left" label="alignLeft" onClick={() => doing.align("left")} />
					<ToolButton icon="center" label="alignCenter" onClick={() => doing.align("center")} />
					<ToolButton icon="right" label="alignRight" onClick={() => doing.align("right")} />
					<ToolButton icon="top" label="alignTop" onClick={() => doing.align("top")} />
					<ToolButton icon="middle" label="alignMiddle" onClick={() => doing.align("middle")} />
					<ToolButton icon="bottom" label="alignBottom" onClick={() => doing.align("bottom")} />
				</div>
			)}
			{shapes.length > 1 && allShapes && !stack && <Arrange arrange={doing.arrange} />}
			{stack && <StackFields stack={stack} set={(change) => doing.setStack(stack.id, change)} />}
			{only && screens.length === 1 && (
				<>
					<label className="prop">
						<span>{t("mockupTitle")}</span>
						<input
							value={screens[0].name}
							maxLength={LIMITS.title}
							onChange={(event) => set({ name: event.currentTarget.value }, "name")}
						/>
					</label>
					{!screens[0].component && (
						<div className="segmented">
							{(Object.keys(SIZES) as (keyof typeof SIZES)[]).map((name) => {
								const [w, h] = SIZES[name];
								return (
									<button
										key={name}
										type="button"
										aria-pressed={screens[0].w === w && screens[0].h === h}
										onClick={() => set({ w, h })}
									>
										{t(name)}
									</button>
								);
							})}
						</div>
					)}
				</>
			)}
			{only && (
				<div className="pair">
					<NumberField label="X" value={item.x ?? 0} min={-50_000} onChange={(x) => set({ x }, "x")} />
					<NumberField label="Y" value={item.y ?? 0} min={-50_000} onChange={(y) => set({ y }, "y")} />
					<NumberField label={t("shapeWidth")} value={item.w} min={1} onChange={(w) => set({ w }, "w")} />
					<NumberField label={t("shapeHeight")} value={item.h} min={1} onChange={(h) => set({ h }, "h")} />
				</div>
			)}
			{only && screens.length === 1 && (
				<>
					<Check
						label={t("isComponent")}
						checked={!!screens[0].component}
						onChange={(component) => set({ component: component || undefined })}
					/>
					{!screens[0].component && (
						<NumberField
							label={t("shownHeight")}
							value={screens[0].view || screens[0].h}
							min={1}
							onChange={(view) => set({ view: view >= screens[0].h ? undefined : view }, "view")}
						/>
					)}
					{screens[0].component && <Variants design={design} component={screens[0]} doing={doing} />}
				</>
			)}
			{only && shape && writes(shape.type) && (
				<label className="prop tall">
					<span>{t("shapeText")}</span>
					<textarea
						rows={2}
						value={shape.text ?? ""}
						maxLength={2000}
						onChange={(event) => set({ text: event.currentTarget.value }, "text")}
					/>
				</label>
			)}
			{only && shape?.type === "instance" && <InstanceFields design={design} shape={shape} doing={doing} />}
			{only && shape?.type === "image" && (
				<div className="row">
					<button type="button" onClick={doing.choosePicture}>
						{t(shape.picture ? "changePicture" : "choosePicture")}
					</button>
					{shape.picture && (
						<select
							aria-label={t("pictureFit")}
							value={shape.fit ?? "cover"}
							onChange={(event) => set({ fit: event.currentTarget.value as Shape["fit"] })}
						>
							<option value="cover">{t("fitCover")}</option>
							<option value="contain">{t("fitContain")}</option>
							<option value="fill">{t("fitFill")}</option>
						</select>
					)}
				</div>
			)}
			{only && shape?.type === "icon" && (
				<button type="button" className="row" onClick={doing.chooseIcon}>
					<MockupIcon name={shape.icon ?? "star"} />
					{t("chooseIcon")}
				</button>
			)}
			{all((s) => writes(s.type) && s.type !== "image") && style && (
				<div className="arrange">
					<Select
						label={t("textLook")}
						value={shape.style ?? ""}
						options={[
							["", t("noTextLook")],
							...(design.styles ?? []).map((s) => [s.id, s.name || s.id] as const),
						]}
						onChange={(id) => set({ style: id || undefined })}
					/>
					{!shape.style && (
						<ToolButton
							icon="plus"
							label="saveTextLook"
							onClick={() => {
								const id = newId();
								const n = (design.styles?.length ?? 0) + 1;
								const made = styleOf(
									{ ...shape, size: style.size, bold: style.bold },
									t("styleN", { n }),
									id,
								);
								doing.setDesign({ styles: [...(design.styles ?? []), made] });
								set({ style: id });
							}}
						/>
					)}
				</div>
			)}
			{all((s) => writes(s.type)) && style && (
				<>
					<div className="pair">
						<NumberField
							label={t("shapeSize")}
							value={style.size}
							min={1}
							max={400}
							onChange={(size) => set({ size }, "size")}
						/>
						<Select
							label={t("shapeFont")}
							value={shape.font ?? "sans"}
							options={fontNames()}
							onChange={(font) => set({ font: font === "sans" ? undefined : font })}
						/>
					</div>
					<div className="row">
						<Segments
							label={t("alignText")}
							value={style.align}
							options={[
								["left", t("alignLeft"), <TextLines key="l" align="left" />],
								["center", t("alignCenter"), <TextLines key="c" align="center" />],
								["right", t("alignRight"), <TextLines key="r" align="right" />],
							]}
							onPick={(align) => set({ align })}
						/>
						<Marks bold={style.bold} italic={shape.italic} underline={shape.underline} set={set} />
					</div>
				</>
			)}
			{(allShapes || shapes.length === 0) &&
				color("shapeFill", "fill", style ? style.fill : screens[0].fill || "#ffffff", allShapes)}
			{allShapes && style && (
				<>
					{all((s) => s.type !== "instance") &&
						color(all((s) => !writes(s.type)) ? "lineColor" : "shapeColor", "color", style.color)}
					{all((s) => writes(s.type)) && color("shapeBorder", "border", style.border, true)}
					<div className="pair">
						{all((s) => s.type !== "ellipse" && s.type !== "icon" && s.type !== "path") && (
							<NumberField
								label={t("shapeRadius")}
								value={style.radius}
								min={0}
								onChange={(radius) => set({ radius }, "radius")}
							/>
						)}
						{all((s) => s.type !== "instance") && (
							<NumberField
								label={t(all((s) => !writes(s.type)) ? "lineWidth" : "borderWidth")}
								value={style.borderWidth}
								min={1}
								max={100}
								onChange={(borderWidth) => set({ borderWidth }, "borderWidth")}
							/>
						)}
						<NumberField
							label={t("shapeOpacity")}
							value={Math.round((shape.opacity ?? 1) * 100)}
							min={0}
							max={100}
							onChange={(n) => set({ opacity: n === 100 ? undefined : n / 100 }, "opacity")}
						/>
						<NumberField
							label={t("shapeRotate")}
							value={shape.rotate ?? 0}
							min={-360}
							max={360}
							onChange={(rotate) => set({ rotate: rotate || undefined }, "rotate")}
						/>
						<Select
							label={t("shapeShadow")}
							value={shape.shadow ?? ""}
							options={[
								["", t("shapeNone")],
								["small", t("shadowSmall")],
								["medium", t("shadowMedium")],
								["large", t("shadowLarge")],
							]}
							onChange={(shadow) => set({ shadow: shadow || undefined })}
						/>
					</div>
					{all((s) => writes(s.type) && s.type !== "text") && (
						<More title={t("gradient")} open={!!shape.fill2}>
							{color("gradientEnd", "fill2", shape.fill2 ?? TRANSPARENT, true)}
							<NumberField
								label={t("gradientAngle")}
								value={shape.angle ?? 180}
								min={-360}
								max={360}
								onChange={(angle) => set({ angle }, "angle")}
							/>
						</More>
					)}
					{all((s) => writes(s.type)) && (
						<More title={t("moreText")} open={!!(shape.lineHeight || shape.spacing || shape.valign)}>
							<div className="pair">
								<NumberField
									label={t("lineHeight")}
									value={style.lineHeight}
									min={0.5}
									max={5}
									step={0.05}
									onChange={(lineHeight) => set({ lineHeight }, "lineHeight")}
								/>
								<NumberField
									label={t("letterSpacing")}
									value={shape.spacing ?? 0}
									min={-20}
									max={100}
									step={0.1}
									onChange={(spacing) => set({ spacing: spacing || undefined }, "spacing")}
								/>
							</div>
							<Select
								label={t("textPlace")}
								value={style.valign}
								options={[
									["top", t("alignTop")],
									["middle", t("alignMiddle")],
									["bottom", t("alignBottom")],
								]}
								onChange={(valign) => set({ valign })}
							/>
						</More>
					)}
					{design.screens.some((s) => s.component && s.elements.includes(shape)) && (
						<More title={t("whenResized")} open={!!(shape.pinX || shape.pinY)}>
							<div className="pair">
								<Select
									label={t("across")}
									value={shape.pinX ?? ""}
									options={[
										["", t("pinAuto")],
										["left", t("pinLeft")],
										["right", t("pinRight")],
										["both", t("pinBoth")],
										["center", t("pinCenter")],
										["scale", t("pinScale")],
									]}
									onChange={(pinX) => set({ pinX: pinX || undefined })}
								/>
								<Select
									label={t("upDown")}
									value={shape.pinY ?? ""}
									options={[
										["", t("pinAuto")],
										["top", t("pinTop")],
										["bottom", t("pinBottom")],
										["both", t("pinBoth")],
										["center", t("pinCenter")],
										["scale", t("pinScale")],
									]}
									onChange={(pinY) => set({ pinY: pinY || undefined })}
								/>
							</div>
						</More>
					)}
				</>
			)}
			<div className="buttons">
				{allShapes && (
					<>
						{!stack && (shapes.length > 1 || shape.type === "box") && (
							<button type="button" onClick={doing.stack} title={`${t("autoLayoutHint")} (Shift+A)`}>
								{t("autoLayout")}
							</button>
						)}
						{shapes.length > 1 && !sameGroup(shapes) && (
							<button type="button" onClick={() => doing.group(true)} title="Ctrl+G">
								{t("group")}
							</button>
						)}
						{shapes.some((s) => s.group) && (
							<button type="button" onClick={() => doing.group(false)} title="Ctrl+Shift+G">
								{t("ungroup")}
							</button>
						)}
						{only && shape.type === "instance" ? (
							<button type="button" onClick={doing.detach}>
								{t("detach")}
							</button>
						) : (
							<button type="button" onClick={doing.makeComponent}>
								{t("makeComponent")}
							</button>
						)}
						{only && (
							<button
								type="button"
								onClick={() =>
									void navigator.clipboard.writeText(asCss(shape, design.colors)).then(
										() => showToast(t("copied")),
										() => showToast(t("copyFailed")),
									)
								}
							>
								{t("copyCss")}
							</button>
						)}
					</>
				)}
				{only && screens.length === 1 && (
					<button type="button" onClick={() => doing.showCode(screens[0].id)}>
						{t("screenCode")}
					</button>
				)}
				<button type="button" onClick={doing.duplicate}>
					{t("duplicate")}
				</button>
				<button type="button" className="danger" onClick={doing.erase}>
					{t("deleteShape")}
				</button>
			</div>
		</section>
	);
}

const sameGroup = (shapes: Shape[]) => !!shapes[0].group && shapes.every((s) => s.group === shapes[0].group);

/** Side by side or one under the other, with the same gap everywhere. */
function Arrange({ arrange }: { arrange: Doing["arrange"] }) {
	const [gap, setGap] = useState(16);
	return (
		<div className="arrange">
			<NumberField label={t("gap")} value={gap} min={0} max={2000} onChange={setGap} />
			<ToolButton icon="columns" label="arrangeRow" onClick={() => arrange(false, gap)} />
			<ToolButton icon="rows" label="arrangeColumn" onClick={() => arrange(true, gap)} />
			<ToolButton icon="spreadX" label="spreadAcross" onClick={() => arrange(false)} />
			<ToolButton icon="spreadY" label="spreadDown" onClick={() => arrange(true)} />
		</div>
	);
}

/** How a row or a column places its elements. */
function StackFields({ stack, set }: { stack: Stack; set: (change: Partial<Stack> | null) => void }) {
	return (
		<div className="stack-fields">
			<div className="row">
				<h3 className="grow" title={t("autoLayoutHint")}>
					{t("autoLayout")}
				</h3>
				<ToolButton icon="close" label="stopLayout" onClick={() => set(null)} />
			</div>
			<div className="arrange">
				<Segments
					label={t("autoLayout")}
					value={stack.down ? "down" : "across"}
					options={[
						["across", t("inRow"), <Icon key="r" name="columns" />],
						["down", t("inColumn"), <Icon key="c" name="rows" />],
					]}
					onPick={(way) => set({ down: way === "down" })}
				/>
				<Select
					label={t("stackAlign")}
					value={stack.align ?? "start"}
					options={[
						["start", t("stackStart")],
						["center", t("stackCenter")],
						["end", t("stackEnd")],
						["stretch", t("stackStretch")],
					]}
					onChange={(align) => set({ align })}
				/>
			</div>
			<div className="pair">
				<NumberField
					label={t("gap")}
					value={stack.gap ?? 0}
					min={0}
					max={2000}
					onChange={(gap) => set({ gap })}
				/>
				{stack.frame && (
					<NumberField
						label={t("stackPad")}
						value={stack.pad ?? 0}
						min={0}
						max={2000}
						onChange={(pad) => set({ pad })}
					/>
				)}
			</div>
		</div>
	);
}

/** The states of a component, one next to the other. */
function Variants(props: { design: Design; component: MockupScreen; doing: Doing }) {
	const { design, component, doing } = props;
	const all = variantsOf(design, component);
	return (
		<div className="variants">
			{all.length > 1 &&
				all.map((one) => (
					<button
						key={one.id}
						type="button"
						className="small"
						aria-pressed={one === component}
						onClick={() => doing.goTo(one.id)}
					>
						{variantOf(one.name) || one.name}
					</button>
				))}
			<button type="button" className="small quiet" onClick={doing.addVariant}>
				<Icon name="plus" /> {t("addVariant")}
			</button>
		</div>
	);
}

function InstanceFields({ design, shape, doing }: { design: Design; shape: Shape; doing: Doing }) {
	const component = componentOf(design, shape);
	const home = design.screens.find((s) => s.elements.some((e) => e.id === shape.id));
	const others = design.screens.filter((s) => s.component && home && !loops(design, home.id, s.id));
	const states = component ? variantsOf(design, component) : [];
	// A component with several states is there once, as the one in use or its first.
	const listed = others.filter((s) =>
		states.includes(s) ? s === component : variantsOf(design, s)[0] === s,
	);
	const nameOf = (s: MockupScreen) => (variantsOf(design, s).length > 1 ? familyOf(s.name) : s.name);
	const show = (id: string) => {
		const to = design.screens.find((s) => s.id === id);
		if (!to || to === component) return;
		const usual = component && shape.w === component.w && shape.h === component.h;
		doing.set({
			of: id,
			texts: carried(shape.texts, component, to),
			...(usual ? { w: to.w, h: to.h } : {}),
		});
	};
	return (
		<>
			<Select
				label={t("toolInstance")}
				value={component?.id ?? ""}
				options={[
					...(component ? [] : [["", t("lostComponent")] as const]),
					...listed.map((s) => [s.id, nameOf(s) || t("toolInstance")] as const),
				]}
				onChange={show}
			/>
			{component && states.length > 1 && (
				<Select
					label={t("variant")}
					value={component.id}
					options={states
						.filter((s) => others.includes(s))
						.map((s) => [s.id, variantOf(s.name) || s.name] as const)}
					onChange={show}
				/>
			)}
			{component && (
				<button type="button" onClick={() => doing.goTo(component.id)}>
					{t("editComponent")}
				</button>
			)}
			{component?.elements.map(
				(part) =>
					writes(part.type) &&
					part.text !== undefined && (
						<label key={part.id} className="prop">
							<span>{part.name || part.text || labelOf(part.type)}</span>
							<input
								value={shape.texts?.[part.id] ?? part.text}
								maxLength={2000}
								onChange={(event) =>
									doing.set({ texts: { ...shape.texts, [part.id]: event.currentTarget.value } }, "texts")
								}
							/>
						</label>
					),
			)}
		</>
	);
}

const fontNames = () =>
	[
		["sans", t("fontSans")],
		["serif", t("fontSerif")],
		["mono", t("fontMono")],
		["round", t("fontRound")],
	] as const;

function Marks(props: {
	bold: boolean;
	italic?: boolean;
	underline?: boolean;
	set: (change: Pick<Shape, "bold" | "italic" | "underline">) => void;
}) {
	const { bold, italic, underline, set } = props;
	const mark = (label: TextKey, on: boolean, content: ReactNode, change: Parameters<typeof set>[0]) => (
		<button
			type="button"
			aria-label={t(label)}
			title={t(label)}
			aria-pressed={on}
			onClick={() => set(change)}
		>
			{content}
		</button>
	);
	return (
		<div className="segmented" role="group" aria-label={t("textStyle")}>
			{mark("shapeBold", bold, <b>B</b>, { bold: !bold })}
			{mark("shapeItalic", !!italic, <em>I</em>, { italic: italic ? undefined : true })}
			{mark("shapeUnderline", !!underline, <u>U</u>, { underline: underline ? undefined : true })}
		</div>
	);
}

/** What a change here changes everywhere. */
export function Shared(props: { design: Design; setDesign: Doing["setDesign"] }) {
	return (
		<>
			<SharedColors {...props} />
			<SharedStyles {...props} />
		</>
	);
}

function SharedStyles({ design, setDesign }: { design: Design; setDesign: Doing["setDesign"] }) {
	const styles = design.styles ?? [];
	return (
		<section className="shared-styles">
			<div className="row">
				<h2 className="grow">{t("sharedStyles")}</h2>
				<ToolButton
					icon="plus"
					label="addStyle"
					onClick={() => {
						const made = { id: newId(), name: t("styleN", { n: styles.length + 1 }), size: 16 };
						setDesign({ styles: [...styles, made] });
					}}
				/>
			</div>
			{styles.map((style) => {
				const shown = look({ ...style, type: "text", x: 0, y: 0, w: 1, h: 1 });
				const set = (next: Partial<TextStyle>, field = "") =>
					setDesign(
						{ styles: styles.map((s) => (s.id === style.id ? { ...s, ...next } : s)) },
						field && `style ${style.id} ${field}`,
					);
				return (
					<details key={style.id}>
						<summary>
							<span
								style={{
									fontFamily: shown.font,
									fontSize: Math.min(22, Math.max(12, shown.size)),
									fontWeight: shown.bold ? 650 : 400,
									fontStyle: style.italic ? "italic" : undefined,
									textDecoration: style.underline ? "underline" : undefined,
								}}
							>
								{style.name || style.id}
							</span>
							<span className="muted">{shown.size}</span>
						</summary>
						<label className="prop">
							<span>{t("mockupTitle")}</span>
							<input
								value={style.name ?? ""}
								maxLength={LIMITS.name}
								onChange={(event) => set({ name: event.currentTarget.value }, "name")}
							/>
						</label>
						<div className="pair">
							<NumberField
								label={t("shapeSize")}
								value={shown.size}
								min={1}
								max={400}
								onChange={(size) => set({ size }, "size")}
							/>
							<Select
								label={t("shapeFont")}
								value={style.font ?? "sans"}
								options={fontNames()}
								onChange={(font) => set({ font: font === "sans" ? undefined : font })}
							/>
							<NumberField
								label={t("lineHeight")}
								value={shown.lineHeight}
								min={0.5}
								max={5}
								step={0.05}
								onChange={(lineHeight) => set({ lineHeight }, "lineHeight")}
							/>
							<NumberField
								label={t("letterSpacing")}
								value={style.spacing ?? 0}
								min={-20}
								max={100}
								step={0.1}
								onChange={(spacing) => set({ spacing: spacing || undefined }, "spacing")}
							/>
						</div>
						<div className="row">
							<Marks bold={shown.bold} italic={style.italic} underline={style.underline} set={set} />
							<span className="grow" />
							<ToolButton
								icon="trash"
								label="deleteShape"
								onClick={() => setDesign({ styles: styles.filter((s) => s.id !== style.id) })}
							/>
						</div>
					</details>
				);
			})}
		</section>
	);
}

/** Colors that a change here changes everywhere. */
function SharedColors({ design, setDesign }: { design: Design; setDesign: Doing["setDesign"] }) {
	const colors = design.colors ?? [];
	const change = (id: string, next: Partial<Swatch>) =>
		setDesign({ colors: colors.map((c) => (c.id === id ? { ...c, ...next } : c)) }, "colors " + id);
	return (
		<section className="shared-colors">
			<div className="row">
				<h2 className="grow">{t("sharedColors")}</h2>
				<ToolButton
					icon="plus"
					label="addColor"
					onClick={() =>
						setDesign({
							colors: [
								...colors,
								{ id: newId(), name: t("colorN", { n: colors.length + 1 }), value: "#2563eb" },
							],
						})
					}
				/>
			</div>
			{colors.length > 0 && (
				<ul>
					{colors.map((c) => (
						<li key={c.id}>
							<input
								type="color"
								value={six(c.value)}
								aria-label={c.name || c.id}
								title={t("lightColor")}
								onChange={(event) => change(c.id, { value: event.currentTarget.value })}
							/>
							<input
								type="color"
								className={c.dark ? "" : "none"}
								value={six(c.dark || c.value)}
								aria-label={`${c.name || c.id}: ${t("darkColors")}`}
								title={t("darkColors")}
								onChange={(event) => change(c.id, { dark: event.currentTarget.value })}
							/>
							<input
								className="grow"
								value={c.name ?? ""}
								maxLength={LIMITS.name}
								aria-label={t("mockupTitle")}
								onChange={(event) => change(c.id, { name: event.currentTarget.value })}
							/>
							<ToolButton
								icon="close"
								label="deleteShape"
								onClick={() => setDesign({ colors: colors.filter((other) => other.id !== c.id) })}
							/>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

const six = (color: string) => {
	const digits = color.slice(1);
	return "#" + (digits.length < 6 ? [...digits.slice(0, 3)].map((d) => d + d).join("") : digits.slice(0, 6));
};

// ---------- what it does ----------

const WHENS = {
	click: "whenClick",
	hover: "whenHover",
	press: "whenPress",
	delay: "whenDelay",
	key: "whenKey",
} as const;
const DOES = {
	open: "doOpen",
	overlay: "doOverlay",
	change: "doChange",
	back: "doBack",
	close: "doClose",
	scroll: "doScroll",
	url: "doUrl",
} as const;
const MOTIONS = {
	none: "motionNone",
	fade: "motionFade",
	left: "motionLeft",
	right: "motionRight",
	up: "motionUp",
	down: "motionDown",
	smart: "motionSmart",
} as const;
const SPOTS = {
	center: "spotCenter",
	top: "spotTop",
	bottom: "spotBottom",
	left: "spotLeft",
	right: "spotRight",
	under: "spotUnder",
} as const;
const choices = <T extends string>(all: Record<T, TextKey>, keep: (key: T) => boolean = () => true) =>
	(Object.keys(all) as T[]).filter(keep).map((key) => [key, t(all[key])] as const);

/** Such as “Open a screen: Home”. */
export function describe(design: Design, action: Action): string {
	const { do: deed = "open", to } = action;
	const target = design.screens.flatMap((s) => [s, ...s.elements]).find((item) => item.id === to);
	const name = deed === "url" ? to : target?.name || (target && "text" in target ? target.text : "");
	return t(DOES[deed]) + (name ? `: ${name}` : "");
}

/** Everything that does something, by screen. */
function AllActions({ design, pick }: { design: Design; pick: (id: string) => void }) {
	const screens = design.screens.flatMap((screen) => {
		const items = [screen, ...screen.elements].filter((item) => actionsOf(item).length > 0);
		return items.length > 0 ? [{ screen, items }] : [];
	});
	if (screens.length === 0) return null;
	return (
		<section className="all-actions">
			{screens.map(({ screen, items }) => (
				<div key={screen.id}>
					<h2>{screen.name || t("toolScreen")}</h2>
					<ul>
						{items.map((item) => (
							<li key={item.id}>
								<button type="button" className="nav-item" onClick={() => pick(item.id)}>
									<span className="grow">
										<span className="strong">
											{item === screen
												? t(screen.component ? "toolInstance" : "toolScreen")
												: item.name || (item as Shape).text || labelOf((item as Shape).type)}
										</span>
										{actionsOf(item).map((action, i) => (
											<span key={i} className="muted">
												{action.when && action.when !== "click" ? `${t(WHENS[action.when])}. ` : ""}
												{describe(design, action)}
											</span>
										))}
									</span>
								</button>
							</li>
						))}
					</ul>
				</div>
			))}
		</section>
	);
}

/** What a click, a hover or the time does to it in the preview. */
export function Prototype(props: Picked & { pick: (id: string) => void }) {
	const { design, shapes, screens, doing } = props;
	const [item, second] = [...shapes, ...screens];
	if (!item || second) {
		return (
			<>
				<p className="muted">{t(item ? "prototypeOne" : "prototypeHint")}</p>
				<AllActions design={design} pick={props.pick} />
			</>
		);
	}
	const shape = shapes[0];
	const home = design.screens.find((s) => s === item || s.elements.some((e) => e.id === item.id))!;
	const actions = actionsOf(item);
	const instance = shape?.type === "instance" || home.component;
	const save = (next: Action[], label = "") =>
		doing.set(
			{ actions: next.length > 0 ? next : undefined, ...(shape?.link ? { link: undefined } : {}) },
			label,
		);
	const change = (at: number, next: Partial<Action>, label = "") =>
		save(
			actions.map((action, i) => (i === at ? { ...action, ...next } : action)),
			label && `${label} ${at}`,
		);
	const plain = design.screens.filter((s) => !s.component && s !== home);
	const targets = (deed: NonNullable<Action["do"]>): (readonly [string, string])[] => {
		if (deed === "change") {
			return design.screens.filter((s) => s.component).map((s) => [s.id, s.name || s.id] as const);
		}
		if (deed === "scroll") {
			return home.elements.map((e) => [e.id, e.name || e.text?.slice(0, 40) || labelOf(e.type)] as const);
		}
		return plain.map((s) => [s.id, s.name || t("toolScreen")] as const);
	};
	return (
		<section className="properties prototype">
			{!shape && !home.component && (
				<Check
					label={t("startsHere")}
					checked={design.start === home.id}
					onChange={(on) => doing.setDesign({ start: on ? home.id : undefined })}
				/>
			)}
			{actions.map((action, i) => {
				const { when = "click", do: deed = "open" } = action;
				const goes = deed === "open" || deed === "overlay" || deed === "change";
				const usual = deed === "open" ? "none" : deed === "change" ? "smart" : "fade";
				const options = targets(deed);
				const known = options.some(([id]) => id === action.to);
				return (
					<fieldset key={i}>
						<div className="row">
							<Select
								label={t("actionWhen")}
								value={when}
								options={choices(WHENS, (key) => key !== "delay" || !shape || !!instance)}
								onChange={(when) =>
									change(i, {
										when,
										key: when === "key" ? (action.key ?? "Enter") : undefined,
										delay: when === "delay" ? (action.delay ?? 1000) : undefined,
									})
								}
							/>
							<ToolButton
								icon="close"
								label="removeAction"
								onClick={() => save(actions.filter((_, at) => at !== i))}
							/>
						</div>
						{when === "delay" && (
							<NumberField
								label={t("actionDelay")}
								value={action.delay ?? 1000}
								min={0}
								max={600_000}
								onChange={(delay) => change(i, { delay }, "delay")}
							/>
						)}
						{when === "key" && (
							<label className="prop">
								<span>{t("actionKey")}</span>
								<input
									value={action.key === " " ? "Space" : (action.key ?? "")}
									readOnly
									onKeyDown={(event) => {
										if (event.key === "Tab" || /^(Shift|Control|Alt|Meta|Dead)$/.test(event.key)) return;
										event.preventDefault();
										if (/^([A-Za-z0-9 ]|[A-Z][A-Za-z]{1,15})$/.test(event.key)) change(i, { key: event.key });
									}}
								/>
							</label>
						)}
						<Select
							label={t("actionDo")}
							value={deed}
							options={choices(DOES, (key) => key !== "change" || !!instance)}
							onChange={(deed) => {
								const to = targets(deed)[0]?.[0];
								const lone = deed === "back" || deed === "close";
								if (!lone && deed !== "url" && !to) return showToast(t("noTarget"));
								change(i, {
									do: deed,
									to: lone ? undefined : deed === "url" ? "https://example.com" : to,
									motion: undefined,
									at: undefined,
								});
							}}
						/>
						{deed === "url" ? (
							<UrlField value={action.to ?? ""} onChange={(to) => change(i, { to }, "url")} />
						) : (
							deed !== "back" &&
							deed !== "close" && (
								<Select
									label={t("actionTo")}
									value={known ? action.to! : ""}
									options={known ? options : [["", t("chooseTarget")], ...options]}
									onChange={(to) => to && change(i, { to })}
								/>
							)
						)}
						{deed === "overlay" && (
							<Select
								label={t("overlayPlace")}
								value={action.at ?? "center"}
								options={choices(SPOTS)}
								onChange={(at) => change(i, { at })}
							/>
						)}
						{goes && (
							<div className="pair">
								<Select
									label={t("motion")}
									value={action.motion ?? usual}
									options={choices(MOTIONS, (key) => deed !== "change" || key === "none" || key === "smart")}
									onChange={(motion) => change(i, { motion })}
								/>
								<NumberField
									label={t("motionTime")}
									value={action.ms ?? 300}
									min={0}
									max={10_000}
									onChange={(ms) => change(i, { ms }, "ms")}
								/>
							</div>
						)}
					</fieldset>
				);
			})}
			<div className="buttons">
				<button
					type="button"
					disabled={actions.length >= 10}
					onClick={() => {
						const change = !shape && home.component;
						const to = targets(change ? "change" : "open")[0]?.[0];
						save([...actions, change && to ? { do: "change", to } : to ? { to } : { do: "back" }]);
					}}
				>
					{t("addAction")}
				</button>
				{!home.component && (
					<button type="button" onClick={() => doing.play(home.id)}>
						{t("tryIt")}
					</button>
				)}
			</div>
			{shape && !home.component && (
				<Check
					label={t("staysInPlace")}
					checked={!!shape.fixed}
					onChange={(fixed) => doing.set({ fixed: fixed || undefined })}
				/>
			)}
			<p className="muted">{t("prototypeDrag")}</p>
		</section>
	);
}

/** Saves an address once it is one. */
function UrlField({ value, onChange }: { value: string; onChange: (url: string) => void }) {
	const [typed, setTyped] = useState<string | null>(null);
	return (
		<label className="prop">
			<span>{t("actionUrl")}</span>
			<input
				value={typed ?? value}
				maxLength={2000}
				spellCheck={false}
				onChange={(event) => {
					const next = event.currentTarget.value.trim();
					setTyped(next);
					if (/^https?:\/\/[^\s/?#]+\S*$/.test(next) && URL.canParse(next)) onChange(next);
				}}
				onBlur={() => setTyped(null)}
			/>
		</label>
	);
}

// ---------- what is in it ----------

export function Layers(props: {
	design: Design;
	picked: ReadonlySet<string>;
	current: MockupScreen | undefined;
	pick: (id: string, add: boolean) => void;
	change: (id: string, change: Change) => void;
	/** Puts an element right above or below another. */
	move?: (id: string, other: string, above: boolean) => void;
}) {
	const { design, picked, current, pick, change, move } = props;
	const [naming, setNaming] = useState<string | null>(null);
	const list = useRef<HTMLUListElement>(null);
	const dragged = useRef<string | null>(null);
	const [over, setOver] = useState<string | null>(null);
	const [last] = [...picked].slice(-1);
	useEffect(() => {
		// Only the list scrolls. scrollIntoView would also scroll the properties out of view.
		const box = list.current;
		const row = box?.querySelector(`[aria-pressed="true"]`)?.getBoundingClientRect();
		if (!box || !row) return;
		const { top, bottom } = box.getBoundingClientRect();
		if (row.top < top) box.scrollTop -= top - row.top;
		else if (row.bottom > bottom) box.scrollTop += row.bottom - bottom;
	}, [last]);
	const row = (item: Shape | MockupScreen, icon: IconName, name: string, shape?: Shape) => (
		<li
			key={item.id}
			className={`${over === item.id ? "over" : ""} ${shape?.hidden ? "off" : ""}`}
			draggable={!!shape && !!move && naming !== item.id}
			onDragStart={() => (dragged.current = item.id)}
			onDragEnd={() => {
				dragged.current = null;
				setOver(null);
			}}
			onDragOver={(event) => {
				if (!dragged.current || !shape) return;
				event.preventDefault();
				setOver(item.id);
			}}
			onDrop={(event) => {
				event.preventDefault();
				// The list goes from top to bottom.
				const box = event.currentTarget.getBoundingClientRect();
				if (dragged.current) move?.(dragged.current, item.id, event.clientY < box.top + box.height / 2);
			}}
		>
			{naming === item.id ? (
				<input
					autoFocus
					defaultValue={name}
					maxLength={LIMITS.title}
					aria-label={t("mockupTitle")}
					onFocus={(event) => event.currentTarget.select()}
					onKeyDown={(event) => {
						if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
					}}
					onBlur={(event) => {
						const next = event.currentTarget.value.trim();
						if (next && next !== name) change(item.id, { name: next });
						setNaming(null);
					}}
				/>
			) : (
				<button
					type="button"
					className={`nav-item ${shape ? "nested" : ""} ${shape?.group ? "grouped" : ""}`}
					aria-pressed={picked.has(item.id)}
					onClick={(event) => pick(item.id, event.shiftKey || event.ctrlKey || event.metaKey)}
					onDoubleClick={() => setNaming(item.id)}
				>
					<Icon name={icon} />
					<span className="grow">{name}</span>
				</button>
			)}
			{shape && (
				<>
					<button
						type="button"
						className={`quiet square mark ${shape.locked ? "on" : ""}`}
						aria-label={t(shape.locked ? "unlock" : "lock")}
						title={t(shape.locked ? "unlock" : "lock")}
						onClick={() => change(item.id, { locked: shape.locked ? undefined : true })}
					>
						<Icon name="lock" />
					</button>
					<button
						type="button"
						className={`quiet square mark ${shape.hidden ? "on" : ""}`}
						aria-label={t(shape.hidden ? "show" : "hide")}
						title={t(shape.hidden ? "show" : "hide")}
						onClick={() => change(item.id, { hidden: shape.hidden ? undefined : true })}
					>
						<Icon name="eye" />
					</button>
				</>
			)}
		</li>
	);
	return (
		<section className="layers">
			<h2>{t("layers")}</h2>
			<ul ref={list}>
				{design.screens.flatMap((screen) => [
					row(screen, screen.component ? "component" : "screen", screen.name || t("toolScreen")),
					// The one on top comes first, as on the canvas.
					...(screen === current
						? screen.elements
								.toReversed()
								.map((e) =>
									row(
										e,
										LAYER_ICONS[e.type] ?? (e.type as IconName),
										e.name ||
											e.text?.trim() ||
											e.icon ||
											(e.type === "instance" && componentOf(design, e)?.name) ||
											labelOf(e.type),
										e,
									),
								)
						: []),
				])}
			</ul>
		</section>
	);
}

// ---------- adding ----------

export function MockupIcon({ name }: { name: string }) {
	return (
		<svg className="mockup-icon" viewBox="0 0 24 24" aria-hidden="true">
			<path d={MOCKUP_ICONS[name]} />
		</svg>
	);
}

export function IconPicker({ onPick }: { onPick: (name: string) => void }) {
	const [search, setSearch] = useState("");
	const words = search.trim().toLowerCase().replace(/\s+/g, "-");
	return (
		<>
			<input
				type="search"
				className="wide-input"
				value={search}
				placeholder={t("searchIcons")}
				aria-label={t("searchIcons")}
				onChange={(event) => setSearch(event.currentTarget.value)}
			/>
			<div className="icon-grid">
				{Object.keys(MOCKUP_ICONS)
					.filter((name) => name.includes(words))
					.map((name) => (
						<button
							key={name}
							type="button"
							className="quiet square"
							aria-label={name}
							title={name}
							onClick={() => onPick(name)}
						>
							<MockupIcon name={name} />
						</button>
					))}
			</div>
		</>
	);
}

export function AddDialog(props: {
	design: Design;
	accent: string;
	/** Only the icons, to change one. */
	icons?: boolean;
	onBlock: (block: Block) => void;
	onComponent: (component: MockupScreen) => void;
	onIcon: (name: string) => void;
	onClose: () => void;
}) {
	const { design, accent } = props;
	const components = design.screens.filter((s) => s.component);
	const [tab, setTab] = useState<"blocks" | "components" | "icons">(props.icons ? "icons" : "blocks");
	const small = (screen: MockupScreen) => (
		<span className="cover">
			<Thumbnail design={design} screen={screen} width={122} height={92} />
		</span>
	);
	return (
		<Dialog title={t(props.icons ? "chooseIcon" : "insert")} className="adding" onClose={props.onClose}>
			{!props.icons && (
				<Segments
					label={t("insert")}
					value={tab}
					options={(["blocks", "components", "icons"] as const).map(
						(name) => [name, t(name), t(name)] as const,
					)}
					onPick={setTab}
				/>
			)}
			{tab === "icons" && <IconPicker onPick={props.onIcon} />}
			{tab === "blocks" && (
				<div className="block-grid">
					{BLOCKS.map((block) => (
						<button key={block.name} type="button" onClick={() => props.onBlock(block)}>
							{small({
								id: block.name,
								name: "",
								w: block.w,
								h: block.h,
								fill: TRANSPARENT,
								elements: placed(block, 0, 0, accent),
							})}
							{t(block.name)}
						</button>
					))}
				</div>
			)}
			{tab === "components" &&
				(components.length === 0 ? (
					<p className="muted">{t("noComponents")}</p>
				) : (
					<div className="block-grid">
						{components.map((component) => (
							<button key={component.id} type="button" onClick={() => props.onComponent(component)}>
								{small(component)}
								{component.name}
							</button>
						))}
					</div>
				))}
		</Dialog>
	);
}
