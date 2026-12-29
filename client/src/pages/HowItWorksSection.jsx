import { Button } from "../ui/kit";
import ServiceIllustration from "../ui/ServiceIllustration";

const STEPS = [
	{ scene: "calendar", title: "Pick a pro and a time", text: "Compare price, rating, distance and open hours. Choose a slot and add your address." },
	{ scene: "crew", title: "They accept", text: "The provider confirms the slot. If they can't make it, you're told and nothing is owed." },
	{ scene: "door", title: "Read out your code", text: "When they reach your door, give them the four digits in your booking. That starts the job." },
	{ scene: "done", title: "Finish with a second code", text: "Happy with the work? Read out the completion code. If you chose cash, pay then." },
];

export default function HowItWorksSection() {
	return (
		<section id="how-it-works" aria-labelledby="how-heading" className="py-14 sm:py-20">
			<div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
				<h2 id="how-heading" className="text-center font-display text-4xl leading-[1.1] text-ink sm:text-6xl">From “it's broken” to “it's fixed”</h2>
			</div>
			<ol className="relative mx-auto mt-10 grid max-w-7xl gap-x-6 gap-y-10 px-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:px-8">
				{STEPS.map((step, i) => (
					<li key={step.title} className="flex items-center gap-4 sm:block sm:text-center">
						<ServiceIllustration scene={step.scene} className="h-auto w-36 shrink-0 sm:mx-auto sm:w-64 lg:w-full" />
						<div>
							<h3 className="text-xl font-bold leading-snug text-ink sm:mt-8 lg:mt-10"><span className="sr-only">Step {i + 1}: </span>{step.title}</h3>
							<p className="mt-1.5 text-ink-2 sm:mx-auto sm:max-w-xs">{step.text}</p>
						</div>
					</li>
				))}
				{/* The road all four stops sit on */}
				<li aria-hidden="true" className="pointer-events-none absolute left-1/2 hidden w-screen -translate-x-1/2 overflow-hidden lg:block lg:top-[calc((min(100vw,80rem)-8.5rem)*0.176-2.75rem)]">
					<span className="block h-11" />
					<span className="flex h-4 items-center bg-ink"><span className="w-full border-t-2 border-dashed border-butter" /></span>
					<img src="/images/town/van.webp" alt="" className="van-tour absolute bottom-1.5 left-[8%] h-12 w-auto" />
				</li>
			</ol>
			<div className="mt-10 text-center"><Button to="/services" size="lg">Find a service</Button></div>
		</section>
	);
}
