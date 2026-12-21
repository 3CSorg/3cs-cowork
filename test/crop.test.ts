import { describe, it } from "node:test";
import { adjustCrop, centredCrop, MAX_ZOOM } from "../web/crop.ts";
import { expect } from "./expect.ts";

describe("cropping a profile picture", () => {
	const wide = { width: 400, height: 200 };
	const start = centredCrop(wide);

	it("starts with the largest centred square", () => {
		expect(start).toEqual({ left: 100, top: 0, side: 200 });
		expect(centredCrop({ width: 200, height: 400 })).toEqual({ left: 0, top: 100, side: 200 });
	});

	it("moves without leaving the picture", () => {
		expect(adjustCrop(wide, start, { x: 50, y: 50 })).toEqual({ left: 150, top: 0, side: 200 });
		expect(adjustCrop(wide, start, { x: 999 })).toEqual({ left: 200, top: 0, side: 200 });
		expect(adjustCrop(wide, start, { x: -999 })).toEqual({ left: 0, top: 0, side: 200 });
	});

	it("zooms around the centre, within limits", () => {
		const close = adjustCrop(wide, start, { zoom: 2 });
		expect(close).toEqual({ left: 150, top: 50, side: 100 });
		expect(adjustCrop(wide, close, { zoom: 1 })).toEqual(start);
		expect(adjustCrop(wide, start, { zoom: 99 }).side).toBe(200 / MAX_ZOOM);
		expect(adjustCrop(wide, start, { zoom: 0.1 })).toEqual(start);
	});

	it("stays inside when zooming out near an edge", () => {
		const corner = adjustCrop(wide, adjustCrop(wide, start, { zoom: 4 }), { x: 999, y: 999 });
		expect(corner).toEqual({ left: 350, top: 150, side: 50 });
		expect(adjustCrop(wide, corner, { zoom: 1 })).toEqual({ left: 200, top: 0, side: 200 });
	});
});
