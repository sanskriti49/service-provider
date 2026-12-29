import { useState } from "react";
import { Button, Slip } from "../ui/kit";
import Shop from "../ui/Shop";
import { formatINR } from "../utils/format";
import { estimateFee, estimateNet, PLATFORM_FEE_LABEL } from "../utils/platform";

const EXAMPLE = 800;
const TRADES = [["plumbing", "Plumbing"], ["house-cleaning", "House Cleaning"], ["electrical-repair", "Electrical Repair"], ["cooking-help", "Cooking Help"], ["womens-haircut", "Women's Haircut"], ["child-tutoring", "Child Tutoring"], ["mehndi", "Mehndi"], ["painting", "Painting"]];
const REASONS = [
	["bg-mint", "Your hours", "Set the days and times you work. Customers can only book inside them."],
	["bg-coral", "Your call", "Every job arrives as a request with the service, time and address. Accept it or decline it."],
	["bg-butter", "Your price", "Charge what the work is worth for each service, and change it whenever you like."],
	["bg-lilac", "Your record", "Only customers with a completed booking can review you, so ratings reflect real jobs."],
];

export default function WorkWUs() {
	const [name, setName] = useState("");
	const [trade, setTrade] = useState("plumbing");
	return (
		<section aria-labelledby="work-with-us-heading" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
			<div className="grid items-end gap-8 overflow-hidden rounded-[2.500rem] glass-deep px-6 pt-10 text-white sm:px-12 sm:pt-14 lg:grid-cols-[1fr_1.05fr]">
				<div className="self-center lg:pb-14">
					<h2 id="work-with-us-heading" className="font-display text-4xl leading-[1.1] text-balance sm:text-6xl">Good at what you do? Open your shop.</h2>
					<p className="mt-5 max-w-lg text-lg">List your services, set your prices and hours, and take the jobs you want near you. Joining is free.</p>
					<div className="mt-7 grid max-w-lg gap-3 sm:grid-cols-2">
						<label className="font-semibold">Name on the sign
							<input value={name} onChange={(event) => setName(event.target.value)} maxLength={28} placeholder="Your name" autoComplete="off" className="mt-1.5 min-h-12 w-full rounded-full border border-white bg-white px-5 font-normal text-ink placeholder:text-ink-3 focus-visible:outline-butter" />
						</label>
						<label className="font-semibold">Your trade
							<select value={trade} onChange={(event) => setTrade(event.target.value)} className="mt-1.5 min-h-12 w-full rounded-full border border-white bg-white px-4 font-normal text-ink focus-visible:outline-butter">
								{TRADES.map(([slug, label]) => <option key={slug} value={slug}>{label}</option>)}
							</select>
						</label>
					</div>
					<div className="mt-5 flex flex-wrap items-center gap-3">
						<Button to="/apply-now" state={{ name: name.trim(), service: trade }} variant="secondary" size="lg">Apply now</Button>
						<Button to="/help" size="lg" className="!border-white/50 !bg-white/10 !shadow-none backdrop-blur-sm hover:!bg-white/20">Ask a question</Button>
					</div>
					<p className="mt-4 text-[15px]">Have your ID document ready. An admin reviews it before your profile goes live.</p>
				</div>
				<Shop name={name} service={{ slug: trade }} className="w-full" />
			</div>

			<div className="mt-6 grid gap-6 lg:grid-cols-[1fr_22rem]">
				<dl className="grid gap-3 sm:grid-cols-2 sm:gap-5">
					{REASONS.map(([panel, title, text]) => (
						<div key={title} className={`rounded-3xl glass-tint p-5 sm:p-7 ${panel}`}><dt className="font-display text-2xl text-ink">{title}</dt><dd className="mt-1.5 text-ink">{text}</dd></div>
					))}
				</dl>
				<Slip className="w-full self-center" stub={
					<div className="flex items-baseline justify-between"><span className="font-bold text-ink">You keep</span><span className="font-display text-4xl text-leaf">{formatINR(estimateNet(EXAMPLE))}</span></div>
				}>
					<p className="font-display text-2xl text-ink">What a job pays</p>
					<dl className="mt-4 space-y-2.5 text-[15px]">
						<div className="flex justify-between"><dt className="text-ink-2">Example job price</dt><dd className="font-semibold text-ink">{formatINR(EXAMPLE)}</dd></div>
						<div className="flex justify-between"><dt className="text-ink-2">Standard platform fee, {PLATFORM_FEE_LABEL}</dt><dd className="font-semibold text-ink">−{formatINR(estimateFee(EXAMPLE))}</dd></div>
					</dl>
				</Slip>
			</div>
		</section>
	);
}
