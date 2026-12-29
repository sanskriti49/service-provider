import React, { useState, useEffect, useRef } from "react";
import { MessageCircle, Mail, Copy, Check, CheckCircle2 } from "lucide-react";
import ServiceIllustration from "../ui/ServiceIllustration";

const WHATSAPP_DIGITS = "919876543201";
const WHATSAPP_DISPLAY = "+91 98765 43201";

// Only uses ticket categories your page already passes around ("booking", "kyc", "general").
// Add more here if SupportTicketModal supports them (e.g. "payment", "payout").
const TOPICS = {
	customer: [
		{ label: "Booking or reschedule", category: "booking" },
		{ label: "Refund or payment", category: "booking" },
		{ label: "Something else", category: "general" },
	],
	provider: [
		{ label: "KYC verification", category: "kyc" },
		{ label: "Payout or dispute", category: "booking" },
		{ label: "Something else", category: "general" },
	],
};

const HANDY = {
	customer: [
		"Booking ID (from My Bookings)",
		"Photos of the issue, if there are any",
		"The phone number on your account",
	],
	provider: [
		"Booking ID, if it's about a job",
		"Your name as it appears on your KYC document",
		"The phone number on your account",
	],
};

const focusRing =
	"focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie";

const SupportBanner = ({ userRole, onOpenTicket }) => {
	const [copied, setCopied] = useState(false);
	const timer = useRef(null);

	const roleKey = userRole === "provider" ? "provider" : "customer";
	const defaultCategory = userRole === "provider" ? "kyc" : "booking";

	useEffect(() => () => clearTimeout(timer.current), []);

	const copyNumber = async () => {
		try {
			await navigator.clipboard.writeText(`+${WHATSAPP_DIGITS}`);
			setCopied(true);
			clearTimeout(timer.current);
			timer.current = setTimeout(() => setCopied(false), 2000);
		} catch {
			// Clipboard blocked (older browsers / insecure context): the number is still visible to copy by hand.
		}
	};

	return (
		<section
			aria-labelledby="support-heading"
			className="bricolage-grotesque bg-sheet text-ink rounded-2xl overflow-hidden border border-line grid lg:grid-cols-[1.35fr_1fr]"
		>
			{/* Left: message, topics, actions */}
			<div className="p-8 md:p-12">
				<div className="mb-6 flex items-center justify-between gap-4">
					<p className="flex items-center gap-2.5 text-sm font-medium text-ink-2">
						Ticket support
					</p>
					<ServiceIllustration scene="support" className="w-28 sm:w-36 h-auto shrink-0" />
				</div>

				<h3
					id="support-heading"
					className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight mb-4"
				>
					Didn't find your answer?
					<br className="hidden sm:block" /> Talk to a person.
				</h3>

				<p className="bricolage-grotesque text-ink-2 text-base sm:text-lg leading-relaxed max-w-md mb-8">
					Send us the details in a ticket and check the ticket for replies.
				</p>

				<div className="mb-8">
					<p className="text-sm font-semibold text-ink mb-3">
						Start a ticket about
					</p>
					<div className="flex flex-wrap gap-2">
						{TOPICS[roleKey].map((t) => (
							<button
								key={t.label}
								type="button"
								onClick={() => onOpenTicket(t.category)}
								className={`bricolage-grotesque cursor-pointer px-4 py-2 rounded-full border border-line-2 text-sm text-ink-2 hover:border-genie hover:text-genie-deep transition-colors ${focusRing}`}
							>
								{t.label}
							</button>
						))}
					</div>
				</div>

				<div className="flex flex-wrap gap-3">
					<a
						href={`https://wa.me/${WHATSAPP_DIGITS}`}
						target="_blank"
						rel="noreferrer"
						className={`flex items-center gap-2 border border-line-2 bg-sheet text-ink px-5 py-3 rounded-xl font-bold hover:border-genie transition-colors active:scale-[0.98] ${focusRing}`}
					>
						<MessageCircle className="w-5 h-5 text-leaf" />
						Chat on WhatsApp
					</a>

					<button
						type="button"
						onClick={() => onOpenTicket(defaultCategory)}
						className={`flex items-center gap-2 bg-genie text-white px-5 py-3 rounded-xl font-bold hover:bg-genie-deep transition-colors active:scale-[0.98] cursor-pointer ${focusRing}`}
					>
						<Mail className="w-5 h-5" />
						Open a ticket
					</button>
				</div>
			</div>

			{/* Right: what to expect, what to have ready */}
			<div className="bg-mist border-t lg:border-t-0 lg:border-l border-line-2 p-8 md:p-10 flex flex-col gap-8">
				<div>
					<h4 className="text-sm font-semibold text-ink mb-3">
						What to expect
					</h4>
					<dl className="divide-y divide-line-2 border-y border-line-2 text-sm">
						<div className="flex items-baseline justify-between gap-4 py-3">
							<dt className="text-ink-2">WhatsApp</dt>
							<dd className="font-semibold text-ink">
								Availability varies
							</dd>
						</div>
						<div className="flex items-baseline justify-between gap-4 py-3">
							<dt className="text-ink-2">Support ticket</dt>
							<dd className="font-semibold text-ink text-right">
								Check for replies
							</dd>
						</div>
					</dl>
					<p className="bricolage-grotesque text-xs text-ink-2 leading-relaxed mt-3">
						Every ticket gets a tracking number. Open it to check its status and replies.
					</p>
				</div>

				<div>
					<h4 className="text-sm font-semibold text-ink mb-3">
						Have these ready to get a faster answer
					</h4>
					<ul className="space-y-2.5">
						{HANDY[roleKey].map((item) => (
							<li
								key={item}
								className="bricolage-grotesque flex items-start gap-2.5 text-sm text-ink-2"
							>
								<CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-leaf" />
								{item}
							</li>
						))}
					</ul>
				</div>

				<div className="mt-auto flex items-center justify-between gap-3 rounded-xl border border-line-2 px-4 py-3">
					<div className="min-w-0">
						<p className="text-xs text-ink-2">WhatsApp number</p>
						<p className="text-sm font-semibold text-ink tabular-nums">
							{WHATSAPP_DISPLAY}
						</p>
					</div>
					<button
						type="button"
						onClick={copyNumber}
						aria-label="Copy WhatsApp number"
						className={`flex items-center gap-1.5 text-xs font-semibold text-genie hover:text-genie-deep px-2.5 py-1.5 rounded-lg hover:bg-sheet transition-colors cursor-pointer ${focusRing}`}
					>
						{copied ? (
							<Check className="w-4 h-4 text-leaf" />
						) : (
							<Copy className="w-4 h-4" />
						)}
						<span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
					</button>
				</div>
			</div>
		</section>
	);
};

export default SupportBanner;

