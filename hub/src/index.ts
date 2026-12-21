import { env, exports } from "cloudflare:workers";
import { HubError, SPACE_ID, errorResponse, randomId, spaceOf } from "./util.ts";

export { Hub } from "./hub.ts";

const COOKIE = "cowork_session";
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

export default {
	async fetch(request): Promise<Response> {
		try {
			return await route(request);
		} catch (error) {
			return errorResponse(error);
		}
	},
} satisfies ExportedHandler;

async function route(request: Request): Promise<Response> {
	const url = new URL(request.url);

	// Browsers send Origin; another site must not act with this one's cookie. Agents and webhooks send none.
	const origin = request.headers.get("origin");
	if (origin && origin !== url.origin && origin !== env.DEV_WEB_ORIGIN) {
		throw new HubError("bad_origin", 403);
	}

	const hook = /^\/hooks\/([a-z2-9]{12})\/\d+$/.exec(url.pathname);
	if (hook?.[1] && request.method === "POST") {
		return forward(request, hook[1], "");
	}

	if (url.pathname === "/mcp") {
		const key = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
		const space = spaceOf(key);
		if (!space) {
			throw new HubError("unauthorized", 401, "Send your agent key as a Bearer token.");
		}
		return forward(request, space, key);
	}

	if (!url.pathname.startsWith("/api/")) {
		throw new HubError("not_found", 404);
	}
	switch (`${request.method} ${url.pathname}`) {
		case "POST /api/spaces": {
			await checkSetupCode(request, url);
			return signIn(request, randomId(12), "");
		}
		case "POST /api/join": {
			const { space } = await peek(request);
			if (typeof space !== "string" || !SPACE_ID.test(space)) {
				throw new HubError("bad_invite", 403);
			}
			return signIn(request, space, "");
		}
		case "POST /api/login": {
			const { key } = await peek(request);
			const space = typeof key === "string" ? spaceOf(key.trim()) : null;
			if (!space) {
				throw new HubError("bad_key", 401);
			}
			return signIn(request, space, String(key).trim());
		}
		default: {
			const session = readCookie(request);
			const space = spaceOf(session);
			if (!space) {
				throw new HubError("unauthorized", 401);
			}
			if (url.pathname === "/api/projects" && request.method === "POST") await checkSetupCode(request, url);
			const response = await forward(request, space, session);
			if (url.pathname !== "/api/logout" || !response.ok) {
				return response;
			}
			return withCookie(await response.json(), url, "", 0);
		}
	}
}

function forward(request: Request, space: string, key: string): Promise<Response> {
	const headers = new Headers(request.headers);
	// Only an authenticated account hub may delegate a request to another project.
	headers.delete("x-cowork-account");
	headers.set("x-space", space);
	headers.set("x-key", key);
	return exports.Hub.getByName(space).fetch(new Request(request, { headers }));
}

/** Runs a request that opens a session, and moves the session key into a cookie scripts cannot read. */
async function signIn(request: Request, space: string, key: string): Promise<Response> {
	const response = await forward(request, space, key);
	if (!response.ok) {
		return response;
	}
	const { session, ...rest } = await response.json<{ session: string; key?: string }>();
	return withCookie({ ok: true, ...rest }, new URL(request.url), session, 180 * 24 * 60 * 60);
}

function withCookie(body: unknown, url: URL, value: string, maxAge: number): Response {
	const secure = url.protocol === "https:" ? "; Secure" : "";
	return Response.json(body, {
		headers: {
			"set-cookie": `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
		},
	});
}

function readCookie(request: Request): string {
	for (const part of (request.headers.get("cookie") ?? "").split(";")) {
		const [name, value] = part.trim().split("=");
		if (name === COOKIE) {
			return value ?? "";
		}
	}
	return "";
}

async function peek(request: Request): Promise<Record<string, unknown>> {
	const body: unknown = await request
		.clone()
		.json()
		.catch(() => null);
	if (typeof body !== "object" || body === null) {
		throw new HubError("bad_request");
	}
	return body as Record<string, unknown>;
}

/** Online, only someone with the setup code can create a space. On this computer, anyone can. */
async function checkSetupCode(request: Request, url: URL): Promise<void> {
	if (LOCAL.has(url.hostname)) {
		return;
	}
	const { setupCode } = await peek(request);
	if (!env.SETUP_CODE || setupCode !== env.SETUP_CODE) {
		throw new HubError("setup_code", 403);
	}
}
