import { useMemo } from "react";
import { Link } from "react-router-dom";
import BackgroundPattern from "../ui/BackgroundPattern";
import { SearchBar } from "../ui/SearchBar";
import { useFetch } from "../hooks/useFetch";
import { API_URL } from "../config";
import { formatINR } from "../utils/format";

const POPULAR = ["house-cleaning", "plumbing", "electrical-repair", "mens-haircut"];

/** Shortcuts to common services, priced from the live catalogue. */
function PopularServices() {
	const { data } = useFetch(`${API_URL}/api/services/v1`);
	const popular = useMemo(() => {
		const services = Array.isArray(data) ? data : data?.data || [];
		return POPULAR.map((slug) => services.find((service) => service.slug === slug)).filter(Boolean);
	}, [data]);

	return (
		<ul className="flex min-h-[6.25rem] flex-wrap content-start justify-center gap-2 sm:min-h-12">
			{popular.map((service) => (
				<li key={service.slug}>
					<Link to={`/services/${service.slug}`}
						className="inline-flex min-h-11 items-center gap-1.5 rounded-full puff px-4 text-[15px] font-semibold text-ink">
						{service.name}
						{service.price && <span className="font-normal text-ink-2">{formatINR(service.price)}</span>}
					</Link>
				</li>
			))}
		</ul>
	);
}

export const HeroSection = () => (
	<section className="relative w-full pb-60 pt-12 sm:pt-20 md:pb-40">
		{/* The art fades into the page's sky instead of ending on a hard line. */}
		<div aria-hidden="true"
			className="pointer-events-none absolute inset-x-0 bottom-0 h-80 overflow-hidden opacity-85 md:h-full [mask-image:linear-gradient(to_bottom,transparent,#000_30%,#000_82%,transparent)] md:[mask-image:linear-gradient(to_bottom,#000_82%,transparent)]">
			<BackgroundPattern />
		</div>
		{/* Clears the sky behind the words so the drawing never competes with them. */}
		<div aria-hidden="true"
			className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_46rem_24rem_at_50%_42%,rgb(255_255_255/0.94)_35%,rgb(255_255_255/0)_72%)]" />

		<img src="/images/town/balloon-1.webp" alt="" aria-hidden="true" width="120" height="170" className="drift absolute left-[7%] top-16 hidden w-28 lg:block" />
		<img src="/images/town/balloon-3.webp" alt="" aria-hidden="true" width="120" height="170" className="drift absolute right-[9%] top-44 hidden w-20 [animation-delay:-4s] lg:block" />
		<div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-4 text-center sm:px-6">
			<h1 className="hero-title text-[2.6rem] leading-[1.08] text-ink text-balance sm:text-6xl md:text-[4.75rem]">
				From burst pipes to makeovers, <span className="text-genie">get any task done.</span>
			</h1>
			<p className="mt-5 max-w-lg text-lg leading-relaxed text-ink-2 text-pretty">
				Compare local professionals by price, rating and distance, then book a time that suits you.
			</p>
			<div className="mt-8 w-full max-w-2xl"><SearchBar /></div>
			<div className="mt-3"><PopularServices /></div>
		</div>
	</section>
);
