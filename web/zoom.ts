export interface Size {
	width: number;
	height: number;
}

/** How a picture is shown: 1 is all of it, and x and y are how far its centre is from the middle. */
export interface View {
	zoom: number;
	x: number;
	y: number;
}

export const WHOLE: View = { zoom: 1, x: 0, y: 0 };

/** The size at which all of a picture shows. A small one is enlarged a little. */
export function fitted(picture: Size, stage: Size): Size {
	const scale = Math.min(stage.width / picture.width, stage.height / picture.height, 2);
	return { width: picture.width * scale, height: picture.height * scale };
}

/** Enough to see the pixels of even a very long screenshot. */
export const maxZoom = (picture: Size, base: Size) => Math.max(4, (picture.width / base.width) * 4);

/** What a click zooms to: the picture's real size, unless that would hardly change anything. */
export const closeUp = (picture: Size, base: Size) => Math.max(2, picture.width / base.width);

/** Moves the picture, without pulling its edges inside the stage. */
export function moved(view: View, x: number, y: number, base: Size, stage: Size): View {
	const within = (value: number, size: number, room: number) => {
		const most = Math.max(0, (size * view.zoom - room) / 2);
		return Math.max(-most, Math.min(most, value));
	};
	return {
		zoom: view.zoom,
		x: within(view.x + x, base.width, stage.width),
		y: within(view.y + y, base.height, stage.height),
	};
}

/** Zooms while keeping what is at this point, counted from the middle of the stage, in place. */
export function zoomed(
	view: View,
	to: number,
	at: { x: number; y: number },
	picture: Size,
	stage: Size,
): View {
	const base = fitted(picture, stage);
	const zoom = Math.max(1, Math.min(maxZoom(picture, base), to));
	const ratio = zoom / view.zoom;
	const next = { zoom, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
	return moved(next, 0, 0, base, stage);
}
