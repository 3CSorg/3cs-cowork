/** The square part of a picture to keep, in its own pixels. */
export interface Crop {
	left: number;
	top: number;
	side: number;
}

interface Size {
	width: number;
	height: number;
}

export const MAX_ZOOM = 4;

/** At zoom 1, the largest square that fits, in the centre. */
export function centredCrop({ width, height }: Size): Crop {
	const side = Math.min(width, height);
	return { left: (width - side) / 2, top: (height - side) / 2, side };
}

/** Moves the crop by some of the picture's pixels, then zooms around its centre. It never leaves the picture. */
export function adjustCrop(size: Size, crop: Crop, change: { x?: number; y?: number; zoom?: number }): Crop {
	const largest = Math.min(size.width, size.height);
	const zoom = Math.min(Math.max(change.zoom ?? largest / crop.side, 1), MAX_ZOOM);
	const side = largest / zoom;
	const place = (start: number, move: number, length: number) =>
		Math.min(Math.max(start + move + (crop.side - side) / 2, 0), length - side);
	return {
		left: place(crop.left, change.x ?? 0, size.width),
		top: place(crop.top, change.y ?? 0, size.height),
		side,
	};
}
