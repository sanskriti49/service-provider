import ServiceIllustration from "../ui/ServiceIllustration";
import { SearchBar } from "../ui/SearchBar";
import { Button } from "../ui/kit";

export default function NotFound() {
	return (
		<section className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center px-4 py-14 text-center sm:py-20">
			<ServiceIllustration scene="search" priority className="h-auto w-56 sm:w-64" />
			<h1 className="mt-6 text-4xl text-ink sm:text-5xl">There's nothing at this address</h1>
			<p className="mt-3 text-lg text-ink-2">The link may be old or mistyped. Search for a service, or head back home.</p>
			<div className="relative z-10 mt-7 w-full text-left"><SearchBar /></div>
			<div className="mt-2 flex flex-wrap justify-center gap-3">
				<Button to="/services" variant="secondary">See all services</Button>
				<Button to="/" variant="quiet">Go home</Button>
			</div>
		</section>
	);
}
