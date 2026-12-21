/** Pictures are compressed here, on the sender's device. The server stores what it receives. */

const QUALITY = 0.85;
/** Larger pictures are shrunk. Counting pixels rather than width keeps long screenshots readable. */
const MAX_PIXELS = 8_000_000;
/** The WebP format allows no more on one side. */
const MAX_SIDE = 16_383;

/** The size to draw a picture at, with the same proportions. */
export function fitPicture(width: number, height: number): { width: number; height: number } {
	const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)), MAX_SIDE / Math.max(width, height));
	return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export function webpName(name: string): string {
	return `${name.replace(/\.[^./\\]{1,5}$/, "") || "image"}.webp`;
}

/** Drawing an animation would only keep its first image. APNG says it is one near its start. */
async function canCompress(file: File): Promise<boolean> {
	if (!file.type.startsWith("image/") || /gif|webp|svg/.test(file.type)) return false;
	return file.type !== "image/png" || !(await file.slice(0, 4096).text()).includes("acTL");
}

const encode = (canvas: HTMLCanvasElement, type: string) =>
	new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));

async function compress(file: File): Promise<File> {
	if (!(await canCompress(file))) return file;
	const source = await createImageBitmap(file).catch(() => null);
	if (!source) return file; // This browser cannot read it, so it goes as a plain file.
	const canvas = Object.assign(document.createElement("canvas"), fitPicture(source.width, source.height));
	const pen = canvas.getContext("2d");
	if (pen) {
		pen.imageSmoothingQuality = "high";
		pen.drawImage(source, 0, 0, canvas.width, canvas.height);
	}
	source.close();
	if (!pen) return file;
	const webp = await encode(canvas, "image/webp");
	if (webp?.type === "image/webp") return new File([webp], webpName(file.name), { type: webp.type });
	// Safari cannot write WebP. JPEG has no transparency, so a PNG stays as it is there.
	const jpeg = file.type === "image/png" ? null : await encode(canvas, "image/jpeg");
	return jpeg ? new File([jpeg], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: jpeg.type }) : file;
}

let last: Promise<unknown> = Promise.resolve();

/** One at a time: ten photos opened together can fill a phone's memory. */
export function compressPicture(file: File): Promise<File> {
	const next = last.then(() => compress(file));
	last = next.catch(() => {});
	return next;
}

/** The canvas as base64, for profile pictures. */
export function canvasData(canvas: HTMLCanvasElement): string {
	const webp = canvas.toDataURL("image/webp", QUALITY);
	const data = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", QUALITY);
	return data.split(",")[1];
}
