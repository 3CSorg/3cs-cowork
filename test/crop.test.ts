import { describe, it } from "node:test";
import { adjustCrop, centredCrop, MAX_ZOOM, zoomOf } from "../web/crop.ts";
import { expect } from "./expect.ts";

describe("cropping a profile picture", () => {
	const wide = { width: 400, height: 200 };
	const start = centredCrop(wide);

	it("starts with the largest centred square", () => {
		expect(start).toEqual({ left: 100, top: 0, width: 200, height: 200 });
		expect(centredCrop({ width: 200, height: 400 })).toEqual({ left: 0, top: 100, width: 200, height: 200 });
	});

	it("moves without leaving the picture", () => {
		expect(adjustCrop(wide, start, { x: 50, y: 50 })).toEqual({ left: 150, top: 0, width: 200, height: 200 });
		expect(adjustCrop(wide, start, { x: 999 })).toEqual({ left: 200, top: 0, width: 200, height: 200 });
		expect(adjustCrop(wide, start, { x: -999 })).toEqual({ left: 0, top: 0, width: 200, height: 200 });
	});

	it("zooms around the centre, within limits", () => {
		const close = adjustCrop(wide, start, { zoom: 2 });
		expect(close).toEqual({ left: 150, top: 50, width: 100, height: 100 });
		expect(adjustCrop(wide, close, { zoom: 1 })).toEqual(start);
		expect(adjustCrop(wide, start, { zoom: 99 }).width).toBe(200 / MAX_ZOOM);
		expect(adjustCrop(wide, start, { zoom: 0.1 })).toEqual(start);
	});

	it("stays inside when zooming out near an edge", () => {
		const corner = adjustCrop(wide, adjustCrop(wide, start, { zoom: 4 }), { x: 999, y: 999 });
		expect(corner).toEqual({ left: 350, top: 150, width: 50, height: 50 });
		expect(adjustCrop(wide, corner, { zoom: 1 })).toEqual({ left: 200, top: 0, width: 200, height: 200 });
	});

	it("keeps the shape of a banner", () => {
		const tall = { width: 300, height: 400 };
		const banner = centredCrop(tall, 3);
		expect(banner).toEqual({ left: 0, top: 150, width: 300, height: 100 });
		expect(centredCrop({ width: 800, height: 100 }, 3)).toEqual({
			left: 250,
			top: 0,
			width: 300,
			height: 100,
		});
		expect(adjustCrop(tall, banner, { x: 50, y: 999 })).toEqual({
			left: 0,
			top: 300,
			width: 300,
			height: 100,
		});
		const close = adjustCrop(tall, banner, { zoom: 2 });
		expect(close).toEqual({ left: 75, top: 175, width: 150, height: 50 });
		expect(zoomOf(tall, close)).toBe(2);
	});
});
