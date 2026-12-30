import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Search, X } from "lucide-react";
import { useFetch } from "../hooks/useFetch";
import { API_URL } from "../config";
import ServicePicture from "./ServicePicture";
import { formatINR } from "../utils/format";
import { matchServices } from "../utils/serviceSearch";

// The examples only fit beside the button on wider screens.
const wide = () => window.matchMedia("(min-width: 640px)").matches;

export const SearchBar = () => {
	const navigate = useNavigate();
	const listId = useId();
	const boxRef = useRef(null);
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState(false);
	const [activeIndex, setActiveIndex] = useState(-1);
	const { data, loading, waking, error, retry } = useFetch(`${API_URL}/api/services/v1`);

	const services = useMemo(() => (Array.isArray(data) ? data : data?.services || data?.data || []), [data]);
	const text = query.trim();
	const suggestions = useMemo(
		() => (text.length > 1 ? matchServices(services, text).slice(0, 6) : []),
		[services, text],
	);
	const ready = !loading && !error;
	const noMatch = ready && services.length > 0 && text.length > 1 && suggestions.length === 0;
	const showList = open && ready && suggestions.length > 0;

	useEffect(() => {
		const close = (event) => {
			if (!boxRef.current?.contains(event.target)) setOpen(false);
		};
		document.addEventListener("mousedown", close);
		return () => document.removeEventListener("mousedown", close);
	}, []);

	const go = (service) => {
		setOpen(false);
		navigate(`/services/${service.slug}`);
	};

	const submit = (event) => {
		event.preventDefault();
		if (!text || !ready) return;
		const pick = suggestions[activeIndex] || suggestions[0];
		if (pick) go(pick);
	};

	const onKeyDown = (event) => {
		if (event.key === "Escape") return setOpen(false);
		if (!suggestions.length || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
		event.preventDefault();
		setOpen(true);
		const step = event.key === "ArrowDown" ? 1 : -1;
		setActiveIndex((i) => (i + step + suggestions.length) % suggestions.length);
	};

	return (
		<form ref={boxRef} onSubmit={submit} autoComplete="off" className="relative z-30 w-full text-left">
			<div className={`relative flex h-16 items-center rounded-full glass-strong ${noMatch ? "!border-lamp" : "focus-within:!border-genie"}`}>
				<Search size={20} aria-hidden="true" className="pointer-events-none absolute left-4 text-ink-3" />
				<input
					type="text"
					value={query}
					onChange={(event) => { setQuery(event.target.value); setActiveIndex(-1); setOpen(true); }}
					onFocus={() => setOpen(true)}
					onKeyDown={onKeyDown}
					placeholder={wide() ? "Search for a service (e.g. cleaning, plumbing...)" : "Search for a service"}
					aria-label="Search services"
					aria-describedby="service-search-status"
					aria-controls={showList ? listId : undefined}
					aria-activedescendant={showList && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
					className={`h-full w-full rounded-full bg-transparent !shadow-none pl-12 ${text ? "pr-28 sm:pr-40" : "pr-16 sm:pr-32"} text-lg text-ink outline-none placeholder:text-ink-3 placeholder:text-ellipsis`}
				/>
				{query && (
					<button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setActiveIndex(-1); }}
						className="absolute right-16 rounded-lg p-2 text-ink-3 hover:bg-mist hover:text-ink sm:right-32">
						<X size={18} />
					</button>
				)}
				<button type="submit" aria-label="Search" disabled={!text || !ready}
					className={`absolute bottom-1.5 right-1.5 top-1.5 inline-flex min-w-12 items-center justify-center gap-2 rounded-full px-3.5 font-semibold sm:px-6 ${!text || !ready ? "well cursor-not-allowed text-ink-3" : "jelly bg-genie text-white hover:bg-genie-deep"}`}>
					<span className="hidden sm:inline">Search</span>
					<ArrowRight size={18} className="sm:hidden" aria-hidden="true" />
				</button>
			</div>

			<div id="service-search-status" role="status" className="min-h-9 pt-2 text-center text-sm text-ink-2 [&>span]:inline-block [&>span]:rounded-2xl [&>span]:bg-white/90 [&>span]:px-3 [&>span]:py-1">
				{loading && <span>{waking ? "Waking up our server. This can take up to a minute." : "Loading services. You can keep typing."}</span>}
				{error && <span>Services are temporarily unavailable. <button type="button" onClick={retry} className="font-semibold text-genie underline underline-offset-4">Retry</button></span>}
				{noMatch && <span>Nothing matches “{text}”. Try a simpler word, or <Link to="/services" className="font-semibold text-genie underline underline-offset-4">see the full list</Link>.</span>}
			</div>

			{showList && (
				<ul id={listId} role="listbox" aria-label="Matching services" className="absolute inset-x-0 top-[4.4rem] z-50 overflow-hidden rounded-3xl glass-strong p-1.5">
					{suggestions.map((service, i) => (
						<li key={service.id || service.slug} id={`${listId}-${i}`} role="option" aria-selected={i === activeIndex}
							onClick={() => go(service)}
							onMouseEnter={() => setActiveIndex(i)}
							className={`flex cursor-pointer items-center justify-between gap-4 rounded-xl px-3 py-2 ${i === activeIndex ? "bg-genie-tint" : ""}`}>
							<span className="flex items-center gap-3 font-semibold text-ink"><ServicePicture service={service} className="h-10 w-13 shrink-0 rounded-lg" />{service.name}</span>
							{service.price && <span className="shrink-0 text-sm text-ink-2">from {formatINR(service.price)}</span>}
						</li>
					))}
				</ul>
			)}
		</form>
	);
};
