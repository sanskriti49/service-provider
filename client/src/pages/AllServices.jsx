import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, X } from "lucide-react";
import { useFetch } from "../hooks/useFetch";
import { API_URL } from "../config";
import { matchServices } from "../utils/serviceSearch";
import { Button, EmptyState, ErrorState, Skeleton } from "../ui/kit";
import ServiceCard from "../ui/ServiceCard";
import { CategoryTabs } from "./ServicesSection";

export default function AllServices() {
	const { data, loading, error, retry } = useFetch(`${API_URL}/api/services/v1`);
	const services = useMemo(() => (Array.isArray(data) ? data : data?.data || []), [data]);
	const [params, setParams] = useSearchParams();
	const [query, setQuery] = useState(params.get("q") || "");
	const category = params.get("category") || "All";

	const categories = useMemo(() => ["All", ...new Set(services.map((s) => s.category || "General"))], [services]);
	const setCategory = (name) => setParams((prev) => {
		const next = new URLSearchParams(prev);
		if (name === "All") next.delete("category"); else next.set("category", name);
		return next;
	}, { replace: true });

	const groups = useMemo(() => {
		const inCategory = category === "All" ? services : services.filter((s) => (s.category || "General") === category);
		const found = matchServices(inCategory, query);
		if (query.trim() || category !== "All") return found.length ? [{ name: null, items: found }] : [];
		return categories.slice(1).map((name) => ({ name, items: found.filter((s) => (s.category || "General") === name) }));
	}, [services, categories, category, query]);
	const count = groups.reduce((sum, group) => sum + group.items.length, 0);

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
			<h1 className="text-3xl text-ink sm:text-5xl">All services</h1>
			<p className="mt-3 text-lg text-ink-2">Starting prices are shown here. Each provider sets their own.</p>

			<div className="mt-7 flex flex-col gap-4">
				<div className="relative max-w-xl">
					<Search size={19} aria-hidden="true" className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-3" />
					<input type="text" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Filter services" placeholder="Try “leak”, “cook” or “haircut”"
						className="min-h-13 w-full rounded-xl border border-line-2 bg-sheet pl-12 pr-12 text-lg text-ink placeholder:text-ink-3 focus:border-genie" />
					{query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-2.5 text-ink-3 hover:bg-mist hover:text-ink"><X size={18} /></button>}
				</div>
				{categories.length > 2 && <CategoryTabs categories={categories} value={category} onChange={setCategory} />}
			</div>

			<p role="status" className="sr-only">{!loading && !error && `${count} services shown`}</p>
			<div className="mt-9">
				{loading && <div className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-72" />)}</div>}
				{error && <ErrorState title="We couldn't load services" onRetry={retry}>The catalogue isn't responding. Try again in a moment.</ErrorState>}
				{!loading && !error && count === 0 && (
					<EmptyState scene="search" title={query.trim() ? `Nothing matches “${query.trim()}”` : "No services listed yet"}
						action={<><Button variant="secondary" onClick={() => { setQuery(""); setCategory("All"); }}>Show all services</Button><Button variant="quiet" to="/#contact">Ask for a service</Button></>}>
						Try a simpler word, or look through the full list.
					</EmptyState>
				)}
				<div className="space-y-12">
					{!loading && !error && groups.map((group) => (
						<section key={group.name || "results"}>
							{group.name && <h2 className="mb-4 text-2xl text-ink font-display">{group.name}</h2>}
							<ul className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
								{group.items.map((service) => <li key={service.id}><ServiceCard service={service} showDescription /></li>)}
							</ul>
						</section>
					))}
				</div>
			</div>
		</div>
	);
}
