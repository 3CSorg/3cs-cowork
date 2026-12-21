import { it } from "node:test";
import assert from "node:assert/strict";
import { fitPicture, webpName } from "../web/compress.ts";

it("shrinks only large pictures and keeps their proportions", () => {
	assert.deepEqual(fitPicture(1920, 1080), { width: 1920, height: 1080 });
	const photo = fitPicture(8000, 6000);
	assert.ok(photo.width * photo.height <= 8_000_000);
	assert.ok(Math.abs(photo.width / photo.height - 4 / 3) < 0.01);
	assert.ok(fitPicture(100, 40_000).height <= 16_383);
	assert.equal(fitPicture(1, 100_000).width, 1);
});

it("names compressed pictures", () => {
	assert.equal(webpName("IMG 1.JPG"), "IMG 1.webp");
	assert.equal(webpName("v1.2 screen.png"), "v1.2 screen.webp");
	assert.equal(webpName("photo"), "photo.webp");
	assert.equal(webpName(".png"), "image.webp");
});
