import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import { formatTime } from "../../utils/format";

export const problem = (error, fallback = "That didn't work. Check your connection and try again.") => error?.response?.data?.error || fallback;

/** Shown at the top, because the buttons in an open sheet sit at the bottom. */
export const told = (message) => toast.success(message, { position: "top-center" });
export const warned = (message) => toast.error(message, { position: "top-center" });

/** Stops a decision with a message, the same way a refusal from the server does. */
export const refuse = (message) => Object.assign(new Error(message), { response: { data: { error: message } } });

/** "12 Mar 2026", with the time too when it matters. */
export function when(value, withTime = false) {
	const date = value ? new Date(value) : null;
	if (!date || Number.isNaN(date.getTime())) return "";
	const day = date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
	return withTime ? `${day}, ${formatTime(date.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata" }))}` : day;
}

/**
 * One admin list. Filters, search and page live in the address, so refresh, Back and shared
 * links all land on the same view. A newer request always replaces an older one.
 */
export function useAdminList(url, defaults = {}) {
	const [params, setParams] = useSearchParams();
	const [state, setState] = useState({ data: null, loading: true, error: null });
	const [reloadKey, setReloadKey] = useState(0);
	const reload = useCallback(() => setReloadKey((key) => key + 1), []);
	const filters = { ...defaults };
	for (const key of Object.keys(defaults)) if (params.get(key)) filters[key] = params.get(key);
	const page = Math.max(1, parseInt(params.get("page"), 10) || 1);
	const query = JSON.stringify({ ...filters, page });

	useEffect(() => {
		const controller = new AbortController();
		setState((current) => ({ ...current, loading: true, error: null }));
		api.get(url, { signal: controller.signal, params: JSON.parse(query) })
			.then(({ data }) => { if (!controller.signal.aborted) setState({ data, loading: false, error: null }); })
			.catch((error) => { if (!controller.signal.aborted) setState({ data: null, loading: false, error }); });
		return () => controller.abort();
	}, [url, query, reloadKey]);

	const change = useCallback((changes) => {
		setParams((current) => {
			const next = new URLSearchParams(current);
			if (!("page" in changes)) next.delete("page");
			for (const [key, value] of Object.entries(changes)) {
				if (!value || value === defaults[key] || (key === "page" && value === 1)) next.delete(key);
				else next.set(key, value);
			}
			return next;
		}, { replace: true });
		// `defaults` are constants in each page.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [setParams]);

	return { ...state, filters, page, change, reload };
}

/** The item in the open sheet, kept fresh from the list but not lost when a decision moves it out of the filter. */
export function useOpenItem(items, idKey) {
	const [open, setOpen] = useState(null);
	useEffect(() => {
		setOpen((current) => (current && items.find((item) => item[idKey] === current[idKey])) || current);
	}, [items, idKey]);
	return [open, setOpen];
}
