// Remembers the page that asked someone to sign in, so they land back on it afterwards.
const KEY = "taskgenie:return-to";
const MAX_AGE = 30 * 60 * 1000;
const HOMES = { admin: "/admin", provider: "/provider/dashboard", customer: "/dashboard" };
const PAGES = { admin: /^\/admin(\/|\?|$)/, provider: /^\/provider\/dashboard(\/|\?|$)/, customer: /^\/(book\/|booking-success|dashboard|account\/)/ };

export function rememberReturn({ pathname, search = "", state = null }) {
	try { sessionStorage.setItem(KEY, JSON.stringify({ path: pathname + search, state, at: Date.now() })); } catch { /* Signing in still works without it. */ }
}

export function forgetReturn() {
	try { sessionStorage.removeItem(KEY); } catch { /* Nothing to clear. */ }
}

/** Where to go after signing in: the remembered page if this role can open it, otherwise their dashboard. */
export function destinationFor(role) {
	if (!role) return { to: "/choose-role" };
	const home = { to: HOMES[role] || HOMES.customer };
	try {
		const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
		if (!saved || Date.now() - saved.at > MAX_AGE || !PAGES[role]?.test(saved.path)) return home;
		return { to: saved.path, state: saved.state };
	} catch {
		return home;
	}
}

export function hasProviderApplicationDraft() {
	try { return Boolean(sessionStorage.getItem("taskgenie:provider-application")); } catch { return false; }
}

/** A provider with a half-finished application goes back to it first. */
export function signedInDestination(role) {
	return role === "provider" && hasProviderApplicationDraft() ? { to: "/apply-now" } : destinationFor(role);
}
