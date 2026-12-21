/** The part of a picture to keep, in its own pixels. */
export interface Crop {
	left: number;
	top: number;
	width: number;
	height: number;
}

interface Size {
	width: number;
	height: number;
}

export const MAX_ZOOM = 4;

/** At zoom 1, the largest part of this shape (width / height) that fits, in the centre. */
export function centredCrop(size: Size, shape = 1): Crop {
	const width = Math.min(size.width, size.height * shape);
	const height = width / shape;
	return { left: (size.width - width) / 2, top: (size.height - height) / 2, width, height };
}

export function zoomOf(size: Size, crop: Crop): number {
	return centredCrop(size, crop.width / crop.height).width / crop.width;
}

/** Moves the crop by some of the picture's pixels, then zooms around its centre. It never leaves the picture. */
export function adjustCrop(size: Size, crop: Crop, change: { x?: number; y?: number; zoom?: number }): Crop {
	const largest = centredCrop(size, crop.width / crop.height);
	const zoom = Math.min(Math.max(change.zoom ?? largest.width / crop.width, 1), MAX_ZOOM);
	const width = largest.width / zoom;
	const height = largest.height / zoom;
	const place = (start: number, room: number) => Math.max(Math.min(start, room), 0);
	return {
		left: place(crop.left + (change.x ?? 0) + (crop.width - width) / 2, size.width - width),
		top: place(crop.top + (change.y ?? 0) + (crop.height - height) / 2, size.height - height),
		width,
		height,
	};
}
