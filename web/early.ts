/**
 * Runs in the page's head, before the app has loaded: asks who I am, and for the messages of the room in
 * the address, so they arrive while the browser is still reading the app. The server allows this script by its hash.
 */
export const EARLY = `(() => {
	try {
		const query = new URLSearchParams(location.search);
		const project = query.get("project") ?? sessionStorage.getItem("cowork-project");
		const headers = /^[a-z2-9]{12}$/.test(project ?? "") ? { "x-project": project } : {};
		const early = (window.coworkEarly = {});
		const get = (path) => {
			early[path] = fetch("/api" + path, { headers });
			early[path].catch(() => {});
		};
		get("/me");
		const id = query.get("id");
		if (location.pathname === "/room" && /^[1-9][0-9]*$/.test(id ?? "")) get("/rooms/" + id + "/messages");
	} catch {}
})()`;

declare global {
	interface Window {
		coworkEarly?: Record<string, Promise<Response>> | undefined;
	}
}

/** The answer to a request the page already sent, once. */
export function takeEarly(path: string): Promise<Response> | undefined {
	const response = window.coworkEarly?.[path];
	if (response) delete window.coworkEarly?.[path];
	return response;
}

export function dropEarly(): void {
	window.coworkEarly = undefined;
}
