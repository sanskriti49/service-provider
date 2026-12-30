import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import api from "../api/axiosInstance";
import { createPublicResource } from "../utils/publicResource.js";

// All consumers load the same public catalogue; share requests and a short cache.
const catalogue = createPublicResource({
	request: async (url, options) => (await api.get(url, options)).data,
});
const empty = { data: null, loading: false, error: null };
const RETRY_MS = [5000, 10000, 20000, 30000];

export const useFetch = (url) => {
	const subscribe = useCallback(listener => url ? catalogue.subscribe(url, listener) : () => {}, [url]);
	const getSnapshot = useCallback(() => url ? catalogue.getSnapshot(url) : empty, [url]);
	const state = useSyncExternalStore(subscribe, getSnapshot);
	const retry = useCallback(() => {
		if (url) catalogue.read(url, { force: true }).catch(() => {});
	}, [url]);

	useEffect(() => {
		if (!url) return;
		const controller = new AbortController();
		catalogue.read(url, { signal: controller.signal }).catch(() => {});
		return () => controller.abort();
	}, [url]);

	// Recover without a click: keep trying quietly while the page is open and visible.
	const failures = useRef(0);
	useEffect(() => {
		if (state.data) failures.current = 0;
		if (!state.error || !url) return;
		const wait = RETRY_MS[Math.min(failures.current++, RETRY_MS.length - 1)];
		const again = () => { if (!document.hidden) catalogue.read(url, { force: true, quiet: true }).catch(() => {}); };
		const timer = setTimeout(again, wait);
		window.addEventListener("online", again);
		document.addEventListener("visibilitychange", again);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("online", again);
			document.removeEventListener("visibilitychange", again);
		};
	}, [state.error, state.data, url]);

	return {
		...state,
		error: state.error ? "Services are temporarily unavailable. Please try again." : null,
		retry,
	};
};
