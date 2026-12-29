import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useFetch } from "../hooks/useFetch";
import { API_URL } from "../config";
import { Button, ErrorState, Skeleton } from "../ui/kit";
import ServiceCard from "../ui/ServiceCard";

const SHOWN = 9;
// The first look leads with everyday jobs from different trades, not the alphabet.
const FEATURED = ["house-cleaning", "plumbing", "electrical-repair", "appliance-repair", "cooking-help", "womens-haircut", "babysitting", "pest-control", "mens-haircut"];

export function CategoryTabs({ categories, value, onChange }) {
	return (
		<div role="group" aria-label="Filter services by category" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-3 sm:mx-0 sm:flex-wrap sm:px-0">
			{categories.map((name) => (
				<button key={name} type="button" aria-pressed={value === name} onClick={() => onChange(name)}
					className={`min-h-11 shrink-0 rounded-full px-4 text-[15px] font-semibold ${value === name ? "jelly bg-genie text-white" : "puff text-ink"}`}>
					{name}
				</button>
			))}
		</div>
	);
}

export default function ServicesSection() {
	const { data, loading, error, retry } = useFetch(`${API_URL}/api/services/v1`);
	const services = useMemo(() => (Array.isArray(data) ? data : data?.data || []), [data]);
	const [category, setCategory] = useState("All");

	const categories = useMemo(() => ["All", ...new Set(services.map((s) => s.category || "General"))], [services]);
	const visible = useMemo(() => {
		if (category !== "All") return services.filter((s) => (s.category || "General") === category).slice(0, SHOWN);
		const picked = FEATURED.map((slug) => services.find((s) => s.slug === slug)).filter(Boolean);
		return [...picked, ...services.filter((s) => !picked.includes(s))].slice(0, SHOWN);
	}, [services, category]);

	return (
		<section aria-labelledby="services-heading" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
			<div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
				<h2 id="services-heading" className="max-w-xl font-display text-4xl leading-[1.1] text-ink sm:text-6xl">Find the right pro for every job</h2>
				{categories.length > 2 && <CategoryTabs categories={categories} value={category} onChange={setCategory} />}
			</div>

			<div className="mt-8">
				{loading && <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">{Array.from({ length: SHOWN }, (_, i) => <Skeleton key={i} className="h-64" />)}</div>}
				{error && <ErrorState title="We couldn't load services" onRetry={retry}>The catalogue isn't responding. Try again in a moment.</ErrorState>}
				{!loading && !error && services.length === 0 && <p className="text-ink-2">No services are listed yet.</p>}
				{!loading && !error && visible.length > 0 && (
					<ul className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
						{visible.map((service, i) => <li key={service.slug || service.id} className={i === 0 ? "col-span-2 lg:row-span-2" : ""}><ServiceCard service={service} large={i === 0} /></li>)}
					</ul>
				)}
			</div>

			{!loading && !error && services.length > 0 && (
				<div className="mt-8 flex justify-center">
					<Button to="/services" variant="secondary" size="lg">Browse all services<ArrowRight size={18} aria-hidden="true" /></Button>
				</div>
			)}
		</section>
	);
}
