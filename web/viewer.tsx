"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { t } from "./i18n.ts";
import { Icon, useBackFallback } from "./ui.tsx";
import { closeUp, fitted, maxZoom, moved, WHOLE, zoomed } from "./zoom.ts";
import type { Size, View } from "./zoom.ts";

export interface Picture {
	url: string;
	name: string;
}

/** Shows pictures over the page. They can be zoomed with the wheel, a click, two fingers or the buttons. */
export function Viewer(props: { pictures: Picture[]; start: number; onClose: () => void }) {
	const { pictures, onClose } = props;
	const [index, setIndex] = useState(props.start);
	const [view, setView] = useState(WHOLE);
	const [smooth, setSmooth] = useState(false);
	const [size, setSize] = useState<Size | null>(null);
	const [stage, setStage] = useState<Size | null>(null);
	const dialog = useRef<HTMLDialogElement>(null);
	const area = useRef<HTMLDivElement>(null);
	const fingers = useRef(new Map<number, { x: number; y: number }>());
	/** Since the first finger went down: where, and whether it was more than a tap. */
	const press = useRef({ x: 0, y: 0, dragged: false, pinched: false });
	const lastTap = useRef(0);
	useBackFallback(onClose);

	const picture = pictures[index]!;
	const ready = size && stage && { size, stage, base: fitted(size, stage) };

	useEffect(() => {
		const element = dialog.current!;
		element.showModal();
		element.focus();
		const observer = new ResizeObserver(() => {
			const { clientWidth: width, clientHeight: height } = area.current!;
			if (!width || !height) return;
			setStage({ width, height });
			setView(WHOLE);
		});
		observer.observe(area.current!);
		return () => {
			observer.disconnect();
			element.close();
		};
	}, []);

	const fromMiddle = (event: { clientX: number; clientY: number }) => {
		const box = area.current!.getBoundingClientRect();
		return {
			x: event.clientX - box.left - box.width / 2,
			y: event.clientY - box.top - box.height / 2,
		};
	};
	const zoom = (to: (view: View) => number, at = { x: 0, y: 0 }, eased = true) => {
		if (!size || !stage) return;
		setSmooth(eased);
		setView((from) => zoomed(from, to(from), at, size, stage));
	};
	const show = (next: number) => {
		if (next < 0 || next >= pictures.length || next === index) return;
		setIndex(next);
		setSize(null);
		setSmooth(false);
		setView(WHOLE);
	};

	useEffect(() => {
		const element = area.current!;
		// React cannot stop the page from zooming, as its wheel listeners are passive.
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			const dy = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
			// Two fingers on a trackpad come as small steps with Ctrl.
			const factor = Math.exp(-Math.max(-100, Math.min(100, dy)) / (event.ctrlKey ? 100 : 400));
			zoom((from) => from.zoom * factor, fromMiddle(event), false);
		};
		element.addEventListener("wheel", wheel, { passive: false });
		return () => element.removeEventListener("wheel", wheel);
	}, [size, stage]);

	const down = (event: PointerEvent) => {
		if (event.button !== 0) return;
		const at = fromMiddle(event);
		area.current!.setPointerCapture(event.pointerId);
		if (fingers.current.size === 0) press.current = { ...at, dragged: false, pinched: false };
		else press.current.pinched = true;
		fingers.current.set(event.pointerId, at);
	};
	const move = (event: PointerEvent) => {
		const before = fingers.current.get(event.pointerId);
		if (!before) return;
		const at = fromMiddle(event);
		const start = press.current;
		if (Math.hypot(at.x - start.x, at.y - start.y) > 6) start.dragged = true;
		const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
		fingers.current.set(event.pointerId, at);
		if (!ready || !(start.dragged || start.pinched)) return;
		setSmooth(false);
		if (!other) {
			setView((from) => moved(from, at.x - before.x, at.y - before.y, ready.base, ready.stage));
			return;
		}
		const apart = (a: typeof at) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y));
		const factor = apart(at) / apart(before);
		const middle = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
		setView((from) =>
			moved(
				zoomed(from, from.zoom * factor, middle, ready.size, ready.stage),
				(at.x - before.x) / 2,
				(at.y - before.y) / 2,
				ready.base,
				ready.stage,
			),
		);
	};
	const up = (event: PointerEvent) => {
		if (!fingers.current.delete(event.pointerId) || fingers.current.size > 0) return;
		const { x, y, dragged, pinched } = press.current;
		if (pinched || event.type === "pointercancel") return;
		const at = fromMiddle(event);
		if (dragged) {
			const [dx, dy] = [at.x - x, at.y - y];
			const swiped = event.pointerType === "touch" && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5;
			if (view.zoom === 1 && swiped) show(index + (dx < 0 ? 1 : -1));
			return;
		}
		// The second tap of a double one would undo the first.
		if (event.timeStamp - lastTap.current < 350) return;
		lastTap.current = event.timeStamp;
		const { width, height } = ready ? ready.base : { width: 0, height: 0 };
		const outside =
			Math.abs(at.x - view.x) > (width * view.zoom) / 2 || Math.abs(at.y - view.y) > (height * view.zoom) / 2;
		if (outside) onClose();
		else if (ready) zoom((from) => (from.zoom > 1 ? 1 : closeUp(ready.size, ready.base)), at);
	};
	const keys = (event: KeyboardEvent) => {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === "ArrowLeft") show(index - 1);
		else if (event.key === "ArrowRight") show(index + 1);
		else if (event.key === "+" || event.key === "=") zoom((from) => from.zoom * 1.5);
		else if (event.key === "-") zoom((from) => from.zoom / 1.5);
		else if (event.key === "0") zoom(() => 1);
		else return;
		event.preventDefault();
	};

	return (
		<dialog
			ref={dialog}
			className="preview viewer"
			tabIndex={-1}
			aria-label={picture.name}
			onKeyDown={keys}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
		>
			<header className="row">
				<p className="grow file-name">
					{picture.name}{" "}
					{pictures.length > 1 && (
						<span className="muted">
							{index + 1} / {pictures.length}
						</span>
					)}
				</p>
				<button
					type="button"
					className="quiet square"
					aria-label={t("zoomOut")}
					title={t("zoomOut")}
					disabled={!ready || view.zoom <= 1}
					onClick={() => zoom((from) => from.zoom / 1.5)}
				>
					<Icon name="minus" />
				</button>
				<button
					type="button"
					className="quiet viewer-zoom"
					aria-label={t("zoomFit")}
					title={t("zoomFit")}
					disabled={!ready}
					onClick={() => zoom(() => 1)}
				>
					{ready ? `${Math.round(((ready.base.width * view.zoom) / ready.size.width) * 100)} %` : "…"}
				</button>
				<button
					type="button"
					className="quiet square"
					aria-label={t("zoomIn")}
					title={t("zoomIn")}
					disabled={!ready || view.zoom >= maxZoom(ready.size, ready.base)}
					onClick={() => zoom((from) => from.zoom * 1.5)}
				>
					<Icon name="plus" />
				</button>
				<a
					className="square viewer-download"
					href={picture.url}
					download={picture.name}
					aria-label={t("downloadPicture")}
					title={t("downloadPicture")}
				>
					<Icon name="down" />
				</a>
				<button
					type="button"
					className="quiet square"
					aria-label={t("close")}
					title={t("close")}
					onClick={onClose}
				>
					<Icon name="close" />
				</button>
			</header>
			<div className="viewer-body">
				<div
					ref={area}
					className={`viewer-stage ${view.zoom > 1 ? "close-up" : ""}`}
					onPointerDown={down}
					onPointerMove={move}
					onPointerUp={up}
					onPointerCancel={up}
				>
					<img
						key={index}
						src={picture.url}
						alt={picture.name}
						draggable={false}
						className={smooth ? "smooth" : ""}
						style={
							ready
								? {
										width: ready.base.width,
										height: ready.base.height,
										transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
									}
								: undefined
						}
						onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
							if (width && height) setSize({ width, height });
						}}
					/>
				</div>
				{index > 0 && (
					<button
						type="button"
						className="square viewer-turn"
						aria-label={t("previousPicture")}
						title={t("previousPicture")}
						onClick={() => show(index - 1)}
					>
						<Icon name="back" />
					</button>
				)}
				{index < pictures.length - 1 && (
					<button
						type="button"
						className="square viewer-turn after"
						aria-label={t("nextPicture")}
						title={t("nextPicture")}
						onClick={() => show(index + 1)}
					>
						<Icon name="next" />
					</button>
				)}
			</div>
		</dialog>
	);
}
