import type { ErrorCode } from "./shared.ts";

/** An error the caller can act on. `detail` is English, for agents and logs; the web app translates `code`. */
export class HubError extends Error {
	readonly code: ErrorCode;
	readonly status: number;
	constructor(code: ErrorCode, status = 400, detail: string = code) {
		super(detail);
		this.code = code;
		this.status = status;
	}
}

export function errorResponse(error: unknown): Response {
	if (error instanceof HubError) {
		return Response.json({ error: error.code, detail: error.message }, { status: error.status });
	}
	console.error("unexpected error", error);
	return Response.json({ error: "server_error" }, { status: 500 });
}

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // 32 characters, no look-alikes

export function randomId(length: number): string {
	let id = "";
	for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
		id += ALPHABET[byte % 32];
	}
	return id;
}

function toHex(buffer: ArrayBuffer): string {
	return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text: string): Promise<string> {
	return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Checks a GitHub-style `sha256=<hex>` signature in constant time. */
export async function validSignature(secret: string, body: string, header: string | null): Promise<boolean> {
	const match = /^sha256=([0-9a-f]{64})$/.exec(header ?? "");
	if (!match?.[1]) {
		return false;
	}
	const signature = Uint8Array.from(match[1].match(/../g) ?? [], (h) => Number.parseInt(h, 16));
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	);
	return crypto.subtle.verify("HMAC", key, signature, encoder.encode(body));
}

export const SPACE_ID = /^[a-z2-9]{12}$/;

/** Keys look like `3cs_<space>_<secret>`, so a request can be routed to its space without a lookup. */
export function newKey(spaceId: string): string {
	return `3cs_${spaceId}_${randomId(32)}`;
}

export function spaceOf(key: string): string | null {
	return /^3cs_([a-z2-9]{12})_[a-z2-9]{32}$/.exec(key)?.[1] ?? null;
}

export function slug(name: string): string {
	return name
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/g, "")
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-+|-+$/g, "")
		.slice(0, 30)
		.replace(/-+$/, "");
}

export function text(value: unknown, max: number, required = true): string {
	if (value === undefined || value === null) {
		if (required) {
			throw new HubError("empty", 400, "A required text value is missing.");
		}
		return "";
	}
	if (typeof value !== "string") {
		throw new HubError("bad_request");
	}
	const trimmed = value.trim();
	if (required && !trimmed) {
		throw new HubError("empty", 400, "The text is empty.");
	}
	if (trimmed.length > max) {
		throw new HubError("too_long", 400, `The text is too long (${max} characters at most).`);
	}
	return trimmed;
}
