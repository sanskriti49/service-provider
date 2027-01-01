import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Search, LifeBuoy, ChevronRight } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import KycVerificationModal from "../ui/KycVerificationModal";
import SupportTicketModal from "../ui/SupportTicketModal";
import CustomerTicketDrawer from "../ui/CustomerTicketDrawer";
import SupportBanner from "./SupportBanner";
import useKeyboardShortcut from "../hooks/useKeyboardShortcut";
import ServiceIllustration from "../ui/ServiceIllustration";

const RetroGrid = () => {
	return (
		<div className="absolute top-0 inset-x-0 h-[500px] overflow-hidden pointer-events-none select-none -z-10">
			<div className="absolute inset-0 bg-genie-tint" />
			<div className="absolute inset-0 [perspective:1000px] [transform-style:preserve-3d]">
				<div
					className="absolute inset-0 h-[200%] w-full origin-top"
					style={{
						backgroundImage: `
                            linear-gradient(to right, rgba(139, 92, 246, 0.12) 1px, transparent 1px),
                            linear-gradient(to bottom, rgba(139, 92, 246, 0.12) 1px, transparent 1px)
                        `,
						backgroundSize: "60px 60px",
						transform: "rotateX(60deg) translateY(-100px) scale(1.5)",
						maskImage:
							"linear-gradient(to bottom, rgba(0,0,0,1) 0%, transparent 60%)",
						WebkitMaskImage:
							"linear-gradient(to bottom, rgba(0,0,0,1) 0%, transparent 60%)",
					}}
				/>
			</div>
		</div>
	);
};

const allFaqs = {
	customer: [
		{
			id: "bookings",
			audience: "customer",
			category: "Bookings & Service Scheduling",
			blurb: "Choosing a provider, cancelling, and your codes.",
			questions: [
				{
					q: "How does TaskGenie match me with local professionals?",
					a: "Pick a service and add your location. You see approved providers near you with their price, rating and distance, and you choose who to book.",
				},
				{
					q: "Can I cancel my booking?",
					a: "Yes, from 'My bookings' before the job starts. If you paid online, cancelling a confirmed booking at least 2 hours before the start refunds the full amount. Later than that, 80% is refunded.",
				},
				{
					q: "Can I change the time of my booking?",
					a: "Yes. Open 'My bookings', press 'Change time' and pick any open time in the next two weeks. The price and your codes stay the same. You can reschedule a booking twice, up to 2 hours before a confirmed job.",
				},
				{
					q: "Can I tell the provider something before they come?",
					a: "Yes. Add a note when you book, such as a gate code or what exactly needs doing. After that, use the chat on your booking.",
				},
				{
					q: "How do the arrival code and Completion OTP work?",
					a: "Your booking shows a 4-digit arrival code once the provider accepts. Share it when they arrive so the job can start. The Completion OTP appears after that. Share it only when you are happy the work is done.",
				},
			],
		},
		{
			id: "payments",
			audience: "customer",
			category: "Payments & Refunds",
			blurb: "Payment methods and refund timelines.",
			questions: [
				{
					q: "What payment methods are supported?",
					a: "Pay in cash after the job, or online at checkout with UPI, cards or wallets.",
				},
				{
					q: "Where do I find a receipt or invoice?",
					a: "Open the finished booking in 'My bookings' and press 'View receipt'. You can print it or save it as a PDF. It is a record of your payment. For a GST tax invoice, ask your provider.",
				},
				{
					q: "How do refunds work?",
					a: "Refunds go back to the payment method you used. You can follow each one under 'Payments & refunds' in My bookings. How long it takes to appear depends on your bank.",
				},
			],
		},
		{
			id: "trust",
			audience: "customer",
			category: "Trust & Safety",
			blurb: "How providers are checked and what to do if something goes wrong.",
			questions: [
				{
					q: "How are providers checked?",
					a: "An administrator reviews each provider application, including the ID or trade certificate, before the profile is listed. Providers whose document was approved show an 'ID verified' mark.",
				},
				{
					q: "What if I am not happy with the work?",
					a: "Hold on to your Completion OTP and message the provider in the booking chat first. If that does not sort it out, open a support ticket with your booking ID so the team can review it.",
				},
			],
		},
	],
	provider: [
		{
			id: "kyc",
			audience: "provider",
			category: "KYC & Identity Verification",
			blurb: "Accepted documents, review and the ID verified mark.",
			questions: [
				{
					q: "How long does KYC verification take?",
					a: "Submitted documents require review before a provider can be marked verified. Check your KYC status for updates.",
				},
				{
					q: "Which identification documents are accepted?",
					a: "We accept valid Indian government-issued documents: Aadhaar Card (front and back, masked Aadhaar accepted), Indian Driving License and Trade Certificates.",
				},
				{
					q: "What if my KYC submission was rejected?",
					a: "If rejected, click 'KYC Verification' above to view the specific reason the reviewer gave. The most common issues are blurry photos or name mismatches. You can upload clear new photos and re-submit immediately.",
				},
				{
					q: "What does the ID verified mark do?",
					a: "It tells customers that your document was reviewed and approved. It shows next to your name in search results and on your profile.",
				},
			],
		},
		{
			id: "earnings",
			audience: "provider",
			category: "Earnings & Commission",
			blurb: "Tracking what you earn, the commission and setting your rates.",
			questions: [
				{
					q: "Where can I see what I have earned?",
					a: "The Earnings page shows finished jobs by month, an estimate after commission, and your payment history as a CSV. Customers who choose cash pay you directly. For questions about online payments, open a ticket.",
				},
				{
					q: "What is TaskGenie's platform commission?",
					a: "The standard commission is 15% of the price of a completed job.",
				},
				{
					q: "Can I set custom pricing per service?",
					a: "Yes. In your Provider Dashboard under 'Services', you can toggle between Fixed Rates and Hourly Rates for each trade you offer.",
				},
			],
		},
		{
			id: "schedules",
			audience: "provider",
			category: "Schedules, Cancellations & Disputes",
			blurb: "Availability, late cancellations and on-site disputes.",
			questions: [
				{
					q: "How do I manage my weekly availability?",
					a: "Go to Settings and hours. Set working hours for each day of the week and switch off the days you never work.",
				},
				{
					q: "How do I take a day off or a holiday?",
					a: "In Settings, under 'Days off', choose the first and last day. Customers can't book those days, and your weekly hours stay as they are. Jobs you already have on those days stay booked until you cancel them.",
				},
				{
					q: "Can a customer change the time of a job?",
					a: "Yes, twice, and only to a time you have open. You're notified each time. Once you've accepted, they can't move it in the last 2 hours or give you less than 2 hours' notice. If the new time doesn't suit you, cancel at least 2 hours before.",
				},
				{
					q: "What happens if a customer cancels late?",
					a: "For online payments, a customer who cancels a confirmed booking within 2 hours of the start is refunded 80% instead of the full amount.",
				},
				{
					q: "What should I do if a dispute arises on-site?",
					a: "Open a Support Ticket selecting 'Booking Dispute' and include the booking details so the support team can review it.",
				},
			],
		},
	],
};

const HERO = {
	guest: {
		title: "What do you need help with?",
		sub: "Search the answers below or open a support ticket for help.",
	},
	customer: {
		title: "Help with your bookings, payments and account",
		sub: "Search the answers below or open a support ticket for help.",
	},
	provider: {
		title: "Help with KYC, earnings and your jobs",
		sub: "Search the answers below or open a ticket about your provider account.",
	},
};

const PLACEHOLDER = {
	guest: "Try “refund”",
	customer: "Try “refund”",
	provider: "Try “fees”",
};

const POPULAR = {
	guest: ["Refund", "KYC", "Earnings", "Cancellation"],
	customer: ["Refund", "Reschedule", "OTP", "Invoice"],
	provider: ["KYC", "Earnings", "Commission", "Holiday"],
};

const TABS = [
	{ key: "customer", label: "Homeowners" },
	{ key: "provider", label: "Service providers" },
];

const AUDIENCE_LABEL = {
	customer: "For homeowners",
	provider: "For service providers",
};


const focusRing =
	"focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie";
const rowFocusRing =
	"focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-genie";

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Search matches get a highlighter-pen swipe
const Highlight = ({ text, terms }) => {
	if (!terms.length) return text;
	const re = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
	return text.split(re).map((part, i) =>
		i % 2 === 1 ? (
			<mark key={i} className="bg-lamp text-ink rounded-sm">
				{part}
			</mark>
		) : (
			part
		),
	);
};

const STATUS_TEXT = {
	good: "text-leaf",
	wait: "text-lamp-ink",
	todo: "text-genie",
};

const STATUS_BADGE = {
	good: "bg-leaf-tint text-leaf border border-leaf/25",
	wait: "bg-lamp-tint text-lamp-ink border border-lamp/60",
	todo: "bg-genie-tint text-genie-deep border border-genie/25",
};

// The one thing worth doing next, per topic
const ACTIONS = {
	bookings: { label: "Open my bookings", to: "/dashboard/bookings" },
	payments: { label: "Ask about a payment", ticket: "booking" },
	trust: { label: "Report a problem", ticket: "booking" },
	kyc: { label: "Check my KYC status", kyc: true },
	earnings: { label: "See my earnings", to: "/provider/dashboard/earnings" },
	schedules: {
		label: "Update my availability",
		to: "/provider/dashboard/settings",
	},
};


const HelpCenter = () => {
	const navigate = useNavigate();
	const { user } = useAuth();

	const [searchParams] = useSearchParams();
	const [activeTab, setActiveTab] = useState("customer");
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedKey, setSelectedKey] = useState(null);

	// Modals & Drawers
	const [showKycModal, setShowKycModal] = useState(false);
	const [showTicketModal, setShowTicketModal] = useState(false);
	const [ticketCategory, setTicketCategory] = useState("general");
	const [showTicketDrawer, setShowTicketDrawer] = useState(false);
	const [drawerTicketNumber, setDrawerTicketNumber] = useState(null);
	const [drawerToken, setDrawerToken] = useState(null);

	const searchInputRef = useRef(null);


	const userRole = user?.role || null;
	// Anything that isn't a customer or provider (e.g. admin) is treated as a guest for FAQ purposes
	const roleKey =
		userRole === "customer" || userRole === "provider" ? userRole : null;
	const heroKey = roleKey || "guest";

	useEffect(() => {
		if (roleKey) setActiveTab(roleKey);
	}, [roleKey]);

	useEffect(() => {
		const ticketParam = searchParams.get("ticket");
		const viewParam = searchParams.get("view");
		if (ticketParam) {
			setDrawerTicketNumber(ticketParam);
			setDrawerToken(null);
			setShowTicketDrawer(true);
		} else if (viewParam === "tickets") {
			setShowTicketDrawer(true);
		}
	}, [searchParams]);

	useEffect(() => {
		const handleOpenTicketEvent = (e) => {
			if (e.detail?.ticketNumber) {
				setDrawerTicketNumber(e.detail.ticketNumber);
				setDrawerToken(e.detail.token || null);
			}
			setShowTicketDrawer(true);
		};
		window.addEventListener("open:support-ticket", handleOpenTicketEvent);
		return () => {
			window.removeEventListener("open:support-ticket", handleOpenTicketEvent);
		};
	}, []);

	const handleKycClick = useCallback(() => {
		if (!user) {
			navigate("/login");
			return;
		}
		if (user.role === "provider") {
			setShowKycModal(true);
		} else {
			navigate("/apply-now");
		}
	}, [user, navigate]);

	const handleOpenTicket = (category = "general") => {
		setTicketCategory(category);
		setShowTicketModal(true);
	};

	useKeyboardShortcut(
		["ctrl+k", "cmd+k", "/"],
		() => {
			searchInputRef.current?.focus();
			searchInputRef.current?.select();
		},
		{ ignoreWhenModalOpen: true },
	);

	useKeyboardShortcut(
		"escape",
		() => {
			if (searchQuery) {
				setSearchQuery("");
				searchInputRef.current?.blur();
			}
		},
		{ ignoreWhenModalOpen: true, enableInInputs: true },
	);

	useKeyboardShortcut(
		"t",
		() => {
			handleOpenTicket(userRole === "provider" ? "kyc" : "booking");
		},
		{ ignoreWhenModalOpen: true },
	);

	useKeyboardShortcut(
		"k",
		() => {
			handleKycClick();
		},
		{ ignoreWhenModalOpen: true },
	);

	useKeyboardShortcut(
		"s",
		() => {
			setShowTicketDrawer(true);
		},
		{ ignoreWhenModalOpen: true },
	);

	// Common tasks, tailored to who's signed in
	const quickLinks = useMemo(() => {
		if (userRole === "provider") {
			const kyc = user?.is_verified
				? { label: "Verified", tone: "good" }
				: user?.kyc_status === "pending"
					? { label: "Under review", tone: "wait" }
					: { label: "Not verified", tone: "todo" };
			return [
				{
					title: "KYC verification",
					sub: "Documents and status",
					status: kyc,
					shortcut: "K",
					onClick: handleKycClick,
				},
				{
					title: "Open a ticket",
					sub: "Partner support",
					shortcut: "T",
					onClick: () => handleOpenTicket("kyc"),
				},
				{
					title: "My tickets",
					sub: "Thread & staff replies",
					shortcut: "S",
					onClick: () => setShowTicketDrawer(true),
				},
				{
					title: "Earnings",
					sub: "What you have made so far",
					to: "/provider/dashboard/earnings",
				},
			];
		}

		if (userRole === "customer") {
			return [
				{
					title: "My bookings",
					sub: "Codes, chat and cancellations",
					to: "/dashboard/bookings",
				},
				{
					title: "Open a ticket",
					sub: "Refunds and other questions",
					shortcut: "T",
					onClick: () => handleOpenTicket("booking"),
				},
				{
					title: "Support tickets",
					sub: "View replies & status",
					shortcut: "S",
					onClick: () => setShowTicketDrawer(true),
				},
				{
					title: "Account settings",
					sub: "Profile and addresses",
					to: "/account/settings",
				},
			];
		}

		return [
			{
				title: "Open a ticket",
				sub: "Send us a question",
				shortcut: "T",
				onClick: () => handleOpenTicket("general"),
			},
			{
				title: "Track ticket",
				sub: "Look up ticket replies",
				shortcut: "S",
				onClick: () => setShowTicketDrawer(true),
			},
			{
				title: "Provider KYC",
				sub: "Sign in to verify your identity",
				shortcut: "K",
				onClick: handleKycClick,
			},
			{
				title: "Join as a provider",
				sub: "List your services and take bookings",
				to: "/apply-now",
			},
		];
	}, [userRole, user, handleKycClick]);

	// Search: every word must appear in the question, answer or category name
	const terms = useMemo(
		() => searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
		[searchQuery],
	);
	const isSearching = terms.length > 0;

	const sections = useMemo(() => {
		const base = roleKey
			? allFaqs[roleKey]
			: isSearching
				? [...allFaqs.customer, ...allFaqs.provider]
				: allFaqs[activeTab];

		if (!isSearching) return base;

		return base
			.map((cat) => {
				const catText = cat.category.toLowerCase();
				if (terms.every((t) => catText.includes(t))) return cat;
				return {
					...cat,
					questions: cat.questions.filter((item) => {
						const hay = `${item.q} ${item.a} ${cat.category}`.toLowerCase();
						return terms.every((t) => hay.includes(t));
					}),
				};
			})
			.filter((cat) => cat.questions.length > 0);
	}, [roleKey, activeTab, isSearching, terms]);

	// Flat list so one question is always selected (falls back to the first)
	const entries = useMemo(
		() =>
			sections.flatMap((cat) =>
				cat.questions.map((item) => ({
					key: `${cat.id}:${item.q}`,
					cat,
					item,
				})),
			),
		[sections],
	);
	const active = entries.find((e) => e.key === selectedKey) || entries[0];

	const resultCount = entries.length;
	const showTabs = !roleKey && !isSearching;

	return (
		<MotionConfig reducedMotion="user">
			<div className="bricolage-grotesque min-h-screen text-ink ">
				<RetroGrid />
				<div className="relative max-w-6xl mx-auto px-5 sm:px-6 pt-14 pb-24 z-10">
					{/* Hero: big headline and search, with the docket beside it */}
					<div className="grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-12 lg:gap-20 items-start mb-24">
						<div>
							<h1 className="font-display text-5xl sm:text-6xl leading-[1.05] text-ink max-w-2xl">
								{HERO[heroKey].title}
							</h1>
							<p className="bricolage-grotesque mt-5 text-lg sm:text-xl text-ink max-w-xl leading-relaxed font-normal">
								{HERO[heroKey].sub}
							</p>

							<div className="relative mt-10 max-w-2xl">
								<label htmlFor="help-search" className="sr-only">
									Search help
								</label>
								<div className="relative flex items-center rounded-full glass-strong pl-5 focus-within:!border-genie">
									<Search className="w-6 h-6 text-ink-3 mr-3 shrink-0" />
									<input
										id="help-search"
										ref={searchInputRef}
										type="text"
										autoComplete="off"
										placeholder={PLACEHOLDER[heroKey]}
										value={searchQuery}
										onChange={(e) => setSearchQuery(e.target.value)}
										className="bricolage-grotesque w-full bg-transparent py-3.5 pr-20 !shadow-none text-lg sm:text-xl font-medium text-ink placeholder:text-ink-3 outline-none"
									/>
									<div className="absolute right-5">
										{searchQuery ? (
											<button
												type="button"
												onClick={() => setSearchQuery("")}
												className={`px-2.5 py-1 text-xs font-semibold text-ink bg-mist hover:bg-mist rounded-md cursor-pointer transition-colors ${focusRing}`}
											>
												Clear
											</button>
										) : (
											<kbd className="hidden sm:inline-flex items-center justify-center px-2 py-0.5 text-xs font-mono font-semibold text-ink-2 bg-mist border border-line-2 rounded shadow-soft">
												/
											</kbd>
										)}
									</div>
								</div>

								<div
									className="mt-4 min-h-[1.75rem] text-sm text-ink-2"
									aria-live="polite"
								>
									{isSearching ? (
										<p className="font-medium text-ink">
											{resultCount === 0
												? "No matching answers"
												: `${resultCount} ${resultCount === 1 ? "answer" : "answers"}`}{" "}
											for “<span className="text-genie font-semibold">{searchQuery.trim()}</span>”
										</p>
									) : (
										<p className="flex flex-wrap items-center gap-x-3 gap-y-2">
											<span className="font-semibold text-xs text-ink-3">Popular:</span>
											{POPULAR[heroKey].map((term) => (
												<button
													key={term}
													type="button"
													onClick={() => setSearchQuery(term)}
													className={`bricolage-grotesque px-2.5 py-1 text-xs font-semibold rounded-md bg-sheet border border-line text-ink hover:border-genie/50 hover:text-genie-deep hover:bg-genie-tint shadow-2xs transition-all cursor-pointer ${focusRing}`}
												>
													{term}
												</button>
											))}
										</p>
									)}
								</div>
							</div>
						</div>

						{/* Docket: a typeset list with dotted leaders, like an index page */}
						<section
							aria-labelledby="common-tasks"
							className="glass  rounded-3xl overflow-hidden"
						>
							<div className="px-6 pt-5 pb-3 border-b border-line flex items-center justify-between">
								<h2
									id="common-tasks"
									className="font-display text-xl sm:text-2xl font-bold text-ink"
								>
									Common tasks
								</h2>
							</div>
							<ul className="divide-y divide-line">
								{quickLinks.map((link) => (
									<li key={link.title}>
										<TaskRow link={link} />
									</li>
								))}
							</ul>
						</section>
					</div>

					{/* Answers: an index of every question, one answer read large beside it */}
					{sections.length === 0 ? (
						<div className="mb-24 max-w-xl border-l-4 border-genie/50 pl-6 bg-sheet p-6 rounded-r-2xl border border-line shadow-soft">
							<ServiceIllustration scene="search" className="mb-5 w-40 h-auto" />
							<h2 className="font-display text-3xl font-bold text-ink">
								No answers for “{searchQuery.trim()}”
							</h2>
							<p className="bricolage-grotesque mt-3 text-ink leading-relaxed">
								Try a shorter word like “refund” or “KYC”. Or send us the
								question and a person will reply.
							</p>
							<div className="mt-6 flex flex-wrap gap-3">
								<button
									type="button"
									onClick={() => setSearchQuery("")}
									className={`bricolage-grotesque px-4 py-2.5 rounded-xl border border-line-2 text-sm font-bold text-ink hover:bg-mist transition-colors cursor-pointer ${focusRing}`}
								>
									Clear search
								</button>
								<button
									type="button"
									onClick={() => handleOpenTicket("general")}
									className={`bricolage-grotesque px-4 py-2.5 rounded-xl bg-ink text-sm font-bold text-white hover:bg-genie-deep transition-colors cursor-pointer shadow-soft ${focusRing}`}
								>
									Open a ticket
								</button>
							</div>
						</div>
					) : (
						<div className="grid lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] gap-x-20 gap-y-10 mb-24">
							<div className="min-w-0">
								{showTabs && (
									<div
										role="tablist"
										aria-label="Help for"
										className="mb-8 flex flex-wrap items-center gap-3"
									>
										<span className="bricolage-grotesque text-xs font-bold text-ink-3 mr-2">
											Audience:
										</span>
										<div className="inline-flex p-1 rounded-full well">
											{TABS.map((tab) => {
												const on = activeTab === tab.key;
												return (
													<button
														key={tab.key}
														type="button"
														role="tab"
														aria-selected={on}
														onClick={() => setActiveTab(tab.key)}
														className={`bricolage-grotesque text-sm sm:text-base font-bold px-5 py-2 rounded-full cursor-pointer transition-all ${focusRing} ${
															on
																? "chosen"
																: "text-ink-2 hover:text-ink hover:bg-mist"
														}`}
													>
														{tab.label}
													</button>
												);
											})}
										</div>
									</div>
								)}

								<div>
									{sections.map((cat) => (
										<section
											key={cat.id}
											id={cat.id}
											aria-labelledby={`${cat.id}-title`}
											className="border-t border-line pt-7 pb-9 first:border-t-0 first:pt-0"
										>
											{!roleKey && isSearching && (
												<span className="bricolage-grotesque inline-block text-xs font-bold text-ink-3 mb-1">
													{AUDIENCE_LABEL[cat.audience]}
												</span>
											)}
											<h2
												id={`${cat.id}-title`}
												className="font-display text-2xl font-bold text-ink tracking-tight"
											>
												{cat.category}
											</h2>
											<p className="bricolage-grotesque mt-1 mb-4 text-sm text-ink-2">
												{cat.blurb}
											</p>
											<ul className="space-y-1 -mx-2">
												{cat.questions.map((item) => {
													const key = `${cat.id}:${item.q}`;
													const on = active?.key === key;
													const panelId = `${cat.id}-${cat.questions.indexOf(item)}-panel`;
													return (
														<li key={key}>
															<button
																type="button"
																onClick={() => setSelectedKey(key)}
																aria-expanded={on}
																aria-controls={panelId}
																className={`bricolage-grotesque w-full text-left rounded-xl px-3.5 py-3 text-[15px] sm:text-base leading-snug transition-all cursor-pointer flex items-center justify-between gap-3 ${focusRing} ${
																	on
																		? "chosen font-semibold"
																		: "text-ink font-medium hover:bg-genie-tint hover:text-ink"
																}`}
															>
																<span className="flex-1">
																	<Highlight text={item.q} terms={terms} />
																</span>
																<ChevronRight className={`w-4 h-4 shrink-0 transition-transform ${on ? "text-genie rotate-90 lg:rotate-0" : "text-ink-3"}`} />
															</button>
															{/* On small screens the answer opens right under its question */}
															<AnimatePresence initial={false}>
																{on && (
																	<motion.div
																		id={panelId}
																		role="region"
																		aria-label={item.q}
																		initial={{ height: 0, opacity: 0 }}
																		animate={{ height: "auto", opacity: 1 }}
																		exit={{ height: 0, opacity: 0 }}
																		transition={{ duration: 0.2 }}
																		className="overflow-hidden lg:hidden"
																	>
																		<div className="px-3.5 pt-3 pb-5">
																			<p className="bricolage-grotesque text-ink text-base leading-relaxed">
																				<Highlight
																					text={item.a}
																					terms={terms}
																				/>
																			</p>
																			<AnswerActions
																				action={ACTIONS[cat.id]}
																				onKyc={handleKycClick}
																				onTicket={handleOpenTicket}
																			/>
																		</div>
																	</motion.div>
																)}
															</AnimatePresence>
														</li>
													);
												})}
											</ul>
										</section>
									))}
								</div>
							</div>

							{/* Reading pane (desktop) */}
							<div className="hidden lg:block lg:sticky lg:top-28 lg:self-start glass  rounded-3xl p-6 sm:p-8 min-h-[22rem]">
								<AnimatePresence mode="wait" initial={false}>
									{active && (
										<motion.div
											key={active.key}
											initial={{ opacity: 0, y: 8 }}
											animate={{ opacity: 1, y: 0 }}
											exit={{ opacity: 0 }}
											transition={{ duration: 0.18 }}
										>
											<span className="bricolage-grotesque inline-block text-xs font-bold text-genie-deep bg-genie-tint px-3 py-1 rounded-full border border-genie/25 mb-4">
												{active.cat.category}
											</span>
											<h2 className="font-display mt-2 max-w-xl text-3xl xl:text-4xl font-bold tracking-tight leading-[1.18] text-ink">
												<Highlight text={active.item.q} terms={terms} />
											</h2>
											<p className="bricolage-grotesque mt-6 max-w-[60ch] text-lg leading-[1.8] text-ink font-normal">
												<Highlight text={active.item.a} terms={terms} />
											</p>
											<AnswerActions
												action={ACTIONS[active.cat.id]}
												onKyc={handleKycClick}
												onTicket={handleOpenTicket}
											/>
										</motion.div>
									)}
								</AnimatePresence>
							</div>
						</div>
					)}

					<div id="contact" className="scroll-mt-28">
						<SupportBanner
							userRole={userRole}
							onOpenTicket={handleOpenTicket}
						/>
					</div>
				</div>

				<KycVerificationModal
					isOpen={showKycModal}
					onClose={() => setShowKycModal(false)}
				/>

				<SupportTicketModal
					isOpen={showTicketModal}
					onClose={() => setShowTicketModal(false)}
					defaultRole={roleKey || activeTab}
					defaultCategory={ticketCategory}
					onViewTicket={(ticketRes) => {
						setDrawerTicketNumber(ticketRes.ticket_number);
						setDrawerToken(ticketRes.ticket_token || null);
						setShowTicketDrawer(true);
					}}
				/>

				<CustomerTicketDrawer
					isOpen={showTicketDrawer}
					onClose={() => {
						setShowTicketDrawer(false);
						setDrawerTicketNumber(null);
						setDrawerToken(null);
					}}
					initialTicketNumber={drawerTicketNumber}
					initialToken={drawerToken}
				/>
			</div>
		</MotionConfig>
	);
};


const TaskRow = ({ link }) => {
	const className = `group block w-full px-6 py-3.5 text-left transition-colors hover:bg-genie-tint cursor-pointer ${rowFocusRing}`;

	const content = (
		<>
			<span className="flex items-baseline gap-3">
				<span className="bricolage-grotesque font-semibold text-ink group-hover:text-genie-deep transition-colors text-[15px]">
					{link.title}
				</span>
				<span
					aria-hidden="true"
					className="flex-1 border-b border-dotted border-line-2 group-hover:border-genie/50 transition-colors"
				/>
				{link.status ? (
					<span
						className={`bricolage-grotesque text-xs font-bold px-2.5 py-0.5 rounded-full ${STATUS_BADGE[link.status.tone] || "text-ink"}`}
					>
						{link.status.label}
					</span>
				) : link.shortcut ? (
					<kbd className="bricolage-grotesque hidden sm:inline-block px-1.5 py-0.5 text-xs font-mono font-medium text-ink-2 bg-mist border border-line-2 rounded">
						{link.shortcut}
					</kbd>
				) : null}
			</span>
			<span className="bricolage-grotesque block mt-0.5 text-xs sm:text-sm text-ink-2 group-hover:text-ink">{link.sub}</span>
		</>
	);

	if (link.onClick) {
		return (
			<button type="button" onClick={link.onClick} className={className}>
				{content}
			</button>
		);
	}
	return (
		<Link to={link.to} className={className}>
			{content}
		</Link>
	);
};

const AnswerActions = ({ action, onKyc, onTicket }) => {
	const btn = `bricolage-grotesque inline-flex items-center rounded-xl bg-ink px-5 py-2.5 text-sm font-bold text-white transition-all hover:bg-genie-deep shadow-soft hover:shadow active:scale-[0.98] cursor-pointer ${focusRing}`;

	return (
		<div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 pt-4 border-t border-line">
			{action?.to && (
				<Link to={action.to} className={btn}>
					{action.label}
				</Link>
			)}
			{action?.kyc && (
				<button type="button" onClick={onKyc} className={btn}>
					{action.label}
				</button>
			)}
			{action?.ticket && (
				<button
					type="button"
					onClick={() => onTicket(action.ticket)}
					className={btn}
				>
					{action.label}
				</button>
			)}
			<button
				type="button"
				onClick={() => onTicket("general")}
				className={`bricolage-grotesque text-sm font-semibold text-ink underline decoration-line-2 underline-offset-4 hover:text-genie-deep hover:decoration-genie cursor-pointer rounded ${focusRing}`}
			>
				Not what you needed? Open a ticket
			</button>
		</div>
	);
};

export default HelpCenter;
