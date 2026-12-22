import { describe, it } from "node:test";
import { closeUp, fitted, maxZoom, moved, WHOLE, zoomed } from "../web/zoom.ts";
import { expect } from "./expect.ts";

describe("looking at a picture up close", () => {
	const stage = { width: 1000, height: 500 };
	const picture = { width: 4000, height: 2000 };
	const base = fitted(picture, stage);

	it("shows all of the picture first, and enlarges a small one a little", () => {
		expect(base).toEqual({ width: 1000, height: 500 });
		expect(fitted({ width: 100, height: 50 }, stage)).toEqual({ width: 200, height: 100 });
	});

	it("keeps what is under the pointer in place", () => {
		expect(zoomed(WHOLE, 2, { x: 100, y: -50 }, picture, stage)).toEqual({ zoom: 2, x: -100, y: 50 });
	});

	it("stays within its limits", () => {
		expect(zoomed(WHOLE, 999, { x: 0, y: 0 }, picture, stage).zoom).toBe(maxZoom(picture, base));
		const back = zoomed({ zoom: 2, x: 500, y: 250 }, 0.1, { x: 400, y: 200 }, picture, stage);
		expect([back.zoom, Math.abs(back.x), Math.abs(back.y)]).toEqual([1, 0, 0]);
	});

	it("does not move past the edges", () => {
		expect(moved({ zoom: 2, x: 0, y: 0 }, 9999, -9999, base, stage)).toEqual({ zoom: 2, x: 500, y: -250 });
	});

	it("goes to the real size on a click", () => {
		expect(closeUp(picture, base)).toBe(4);
		expect(closeUp(stage, stage)).toBe(2);
	});
});
