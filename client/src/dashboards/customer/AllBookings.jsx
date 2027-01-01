import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { CalendarClock, ChevronLeft, ChevronRight, ListFilter, Plus, Repeat, Search, Star, X } from "lucide-react";
import BookingDetailsSheet from "./BookingDetailsSheet";
import BookingPaymentRecovery from "./BookingPaymentRecovery";
import BookingReplacementRecovery from "./BookingReplacementRecovery";
import RescheduleSheet from "./RescheduleSheet";
import ConfirmModal from "../../ui/ConfirmModal";
import api from "../../api/axiosInstance";
import ServicePicture from "../../ui/ServicePicture";
import ChatButton from "../../chat/ChatButton";
import { bookingStart, formatDay, formatINR, formatTime, relativeDay } from "../../utils/format";
import { activeCode, displayStatus } from "../../utils/bookingStatus";
import { canChangeTime } from "../../utils/slots";
import { Button, EmptyState, ErrorState, PageHeader, Skeleton, StatusPill } from "../../ui/kit";


const PAGE_SIZE = 5;

const DATE_RANGES = ["All Time", "This Month", "Last 3 Months"];
const DEFAULT_FILTERS = {
	dateRange: "All Time",
	serviceName: "",
	minPrice: "",
};

const TABS = [
	{ key: "upcoming", label: "Upcoming" },
	{ key: "history", label: "History" },
	{ key: "recovery", label: "Payments & refunds" },
];

/** Groups an already-ordered page of bookings under day (upcoming) or month (history) headings. */
function groupBookings(items, tab) {
	const groups = [];
	items.forEach((item) => {
		const label = tab === "upcoming" ? relativeDay(item.date) : formatDay(item.date, { month: "long", year: "numeric" }) || "No date";
		const last = groups[groups.length - 1];
		if (last && last.label === label) last.items.push(item);
		else groups.push({ label, items: [item] });
	});
	return groups;
}

const fieldCls =
	"w-full h-10 rounded-lg border border-line bg-sheet px-3 text-sm text-ink placeholder:text-ink-3 transition-colors hover:border-line-2 focus:outline-none focus:border-genie/25 focus:ring-2 focus:ring-genie/20";

const primaryBtn = "bg-genie text-white font-semibold hover:bg-genie-deep transition-colors";

function BookingRow({ item, tab, busy, onOpen, onCancel, onChangeTime, onRebook }) {
	const status = displayStatus(item);
	const start = bookingStart(item);
	const started = start ? start.getTime() < Date.now() : false;
	const code = activeCode(item);
	const canCancel = !started && ["pending", "booked", "confirmed"].includes(item.status);
	const canRebook = item.custom_id && ["completed", "cancelled", "expired"].includes(status) && !item.replacement_offered;
	const provider = item.provider_name || "Provider";

	return (
		<li className="rounded-3xl glass">
			<button type="button" onClick={() => onOpen(item)} aria-label={`Open details for ${item.service_name || "booking"}`}
				className="group flex w-full items-start gap-4 rounded-2xl p-4 text-left sm:p-5">
				<ServicePicture service={{ name: item.service_name }} className="h-14 w-14 shrink-0 rounded-2xl sm:h-18 sm:w-24" />
				<span className="min-w-0 flex-1">
					<span className="block text-lg font-bold leading-snug text-ink group-hover:text-genie-deep">{item.service_name || "Service"}</span>
					<span className="block text-[15px] text-ink-2">{tab === "history" ? `${formatDay(item.date)}, ` : ""}{formatTime(item.start_time)} with {provider}</span>
					<span className="mt-2.5 flex flex-wrap items-center gap-2">
						<StatusPill booking={item} />
						{code && <span className="rounded-md bg-lamp-tint px-2 py-0.5 text-sm text-lamp-ink">{code.label} <span className="font-bold tracking-wider text-ink">{code.code}</span></span>}
					</span>
				</span>
				<span className="shrink-0 text-right font-bold text-ink">{formatINR(item.price)}</span>
			</button>
			{item.booking_id && (
				<div className="flex flex-wrap gap-2 border-t border-line px-4 py-3 sm:px-5">
					<ChatButton booking={item} />
					{item.status === "completed" && <Button variant="secondary" size="sm" icon={Star} onClick={() => onOpen(item)}>Review</Button>}
					{item.replacement_offered && <Button size="sm" to={`?tab=recovery&replacement=${item.booking_id}`}>Replacement options</Button>}
					{canRebook && <Button variant="secondary" size="sm" icon={Repeat} onClick={() => onRebook(item)}>Book again</Button>}
					{canChangeTime(item) && <Button variant="secondary" size="sm" icon={CalendarClock} onClick={() => onChangeTime(item)}>Change time</Button>}
					{canCancel && <Button variant="quiet" size="sm" className="ml-auto !text-rust hover:!bg-rust-tint" loading={busy} onClick={() => onCancel(item.booking_id)}>Cancel</Button>}
				</div>
			)}
		</li>
	);
}

const ListSkeleton = () => <div role="status" aria-label="Loading bookings" className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>;

function EmptyBookings({ tab, filtered, onClear }) {
	if (filtered) return <EmptyState scene="search" title="No bookings match" action={<Button variant="secondary" onClick={onClear}>Clear search and filters</Button>}>Try a different search or loosen your filters.</EmptyState>;
	return tab === "upcoming"
		? <EmptyState title="Nothing booked yet" action={<Button to="/services">Find a service</Button>}>Your upcoming jobs, codes and chats will be here.</EmptyState>
		: <EmptyState title="No past bookings">Finished and cancelled jobs collect here.</EmptyState>;
}

export default function AllBookings() {
	const navigate = useNavigate();
	const filterRef = useRef(null);
	const listTopRef = useRef(null);
	const shownPage = useRef(null);

	const outlet = useOutletContext() || {};

	const [confirmConfig, setConfirmConfig] = useState({
		isOpen: false,
		bookingId: null,
		newStatus: null,
	});

	const [searchParams, setSearchParams] = useSearchParams();
	const [activeTab, setActiveTab] = useState("upcoming");

	const initialRecoveryCount = useMemo(() => {
		if (!outlet.recoverySummary) return 0;
		return (
			(outlet.recoverySummary.active_holds_count || 0) +
			(outlet.recoverySummary.failed_refunds_count || 0) +
			(outlet.recoverySummary.uncertain_refunds_count || 0)
		);
	}, [outlet.recoverySummary]);

	const [recoveryCount, setRecoveryCount] = useState(initialRecoveryCount);

	useEffect(() => {
		if (initialRecoveryCount > 0) {
			setRecoveryCount(initialRecoveryCount);
		}
	}, [initialRecoveryCount]);

	const [history, setHistory] = useState([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [searchTerm, setSearchTerm] = useState("");
	const [debouncedSearch, setDebouncedSearch] = useState("");
	const [actionLoading, setActionLoading] = useState(null);
	const [selectedBooking, setSelectedBooking] = useState(null);
	const [movingBooking, setMovingBooking] = useState(null);
	const [showFilters, setShowFilters] = useState(false);

	const [meta, setMeta] = useState({
		current_page: 1,
		total_pages: 1,
		has_next_page: false,
	});
	const [tempFilters, setTempFilters] = useState(DEFAULT_FILTERS);
	const [activeFilters, setActiveFilters] = useState(DEFAULT_FILTERS);

	useEffect(() => {
		const tabParam = searchParams.get("tab");
		if (tabParam && ["upcoming", "history", "recovery"].includes(tabParam)) {
			setActiveTab(tabParam);
		}
	}, [searchParams]);

	useEffect(() => {
		const onNotification = ({ detail }) => {
			if (detail?.type === "booking_status") setReloadKey((key) => key + 1);
		};
		window.addEventListener("app:notification", onNotification);
		return () => window.removeEventListener("app:notification", onNotification);
	}, []);

	// Fetch recovery badge count
	useEffect(() => {
		api.get("/api/bookings/recovery/items")
			.then((res) => {
				if (res.data?.summary) {
					const count =
						(res.data.summary.active_holds_count || 0) +
						(res.data.summary.failed_refunds_count || 0) +
						(res.data.summary.uncertain_refunds_count || 0);
					setRecoveryCount(count);
				}
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		const timer = setTimeout(() => {
			setDebouncedSearch(searchTerm);
			setMeta((prev) => ({ ...prev, current_page: 1 }));
		}, 500);
		return () => clearTimeout(timer);
	}, [searchTerm]);

	useEffect(() => {
		if (activeTab === "recovery") {
			setLoading(false);
			return;
		}
		const controller = new AbortController();
		const fetchHistory = async () => {
			setLoading(true);
			setLoadError(false);
			try {
				const res = await api.get("/api/bookings/user/history", {
					params: {
						page: meta.current_page,
						limit: PAGE_SIZE,
						type: activeTab,
						search: debouncedSearch,
						date_filter: activeFilters.dateRange,
						min_price: activeFilters.minPrice,
						service_filter: activeFilters.serviceName,
					},
					signal: controller.signal,
				});
				if (res.data) {
					setHistory(res.data.data || []);
					setMeta(
						res.data.meta || {
							current_page: 1,
							total_pages: 1,
							has_next_page: false,
						},
					);
				}
			} catch (err) {
				if (err.name !== "CanceledError" && err.name !== "AbortError") {
					console.error("Error fetching history", err);
					setLoadError(true);
					toast.error("Couldn't load your bookings");
				}
			} finally {
				if (!controller.signal.aborted) setLoading(false);
			}
		};
		fetchHistory();
		return () => controller.abort();
	}, [meta.current_page, activeTab, debouncedSearch, activeFilters, reloadKey]);

	// Bring the top of the list back into view when the page changes (not on first load).
	useEffect(() => {
		const previous = shownPage.current;
		shownPage.current = meta.current_page;
		if (previous === null || previous === meta.current_page) return;
		listTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
	}, [meta.current_page]);

	// Close the filter popover on outside click or Escape.
	useEffect(() => {
		if (!showFilters) return;
		const onDown = (e) => {
			if (filterRef.current && !filterRef.current.contains(e.target)) {
				setShowFilters(false);
			}
		};
		const onKey = (e) => e.key === "Escape" && setShowFilters(false);
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [showFilters]);

	const goToFirstPage = () => setMeta((p) => ({ ...p, current_page: 1 }));

	const toggleFilters = () => {
		if (!showFilters) setTempFilters(activeFilters);
		setShowFilters((v) => !v);
	};

	const applyFilters = () => {
		setActiveFilters(tempFilters);
		goToFirstPage();
		setShowFilters(false);
	};

	const clearFilters = () => {
		setTempFilters(DEFAULT_FILTERS);
		setActiveFilters(DEFAULT_FILTERS);
		goToFirstPage();
		setShowFilters(false);
	};

	const clearEverything = () => {
		setSearchTerm("");
		setDebouncedSearch("");
		clearFilters();
	};

	const removeFilter = (key) => {
		setActiveFilters((p) => ({ ...p, [key]: DEFAULT_FILTERS[key] }));
		setTempFilters((p) => ({ ...p, [key]: DEFAULT_FILTERS[key] }));
		goToFirstPage();
	};

	const changeTab = (tab) => {
		if (tab === activeTab) return;
		setHistory([]); // don't show the other tab's rows while the new ones load
		setActiveTab(tab);
		setSearchParams({ tab });
		goToFirstPage();
	};

	const filterChips = useMemo(() => {
		const chips = [];
		if (activeFilters.dateRange !== DEFAULT_FILTERS.dateRange)
			chips.push({ key: "dateRange", label: activeFilters.dateRange });
		if (activeFilters.serviceName)
			chips.push({ key: "serviceName", label: activeFilters.serviceName });
		if (activeFilters.minPrice)
			chips.push({
				key: "minPrice",
				label: `From ${formatINR(activeFilters.minPrice)}`,
			});
		return chips;
	}, [activeFilters]);

	const isFiltered = filterChips.length > 0 || Boolean(debouncedSearch);
	const groups = useMemo(
		() => groupBookings(history, activeTab),
		[history, activeTab],
	);
	const executeApiUpdate = async (bookingId, newStatus) => {
		setActionLoading(bookingId);
		try {
			const response = await api.put(`/api/bookings/${bookingId}/status`, { status: newStatus });
			if (response.data.code === "PAYMENT_CHECK_PENDING") {
				toast.warning(response.data.message);
				return;
			}
			setHistory((prev) =>
				prev.map((item) =>
					item.booking_id === bookingId ? { ...item, ...response.data.booking } : item,
				),
			);
			setSelectedBooking((prev) =>
				prev && prev.booking_id === bookingId
					? { ...prev, ...response.data.booking }
					: prev,
			);
			setConfirmConfig((c) => ({ ...c, isOpen: false }));
			toast.success(`Booking ${newStatus.replace(/_/g, " ")}`);
		} catch (err) {
			toast.error(
				err.response?.data?.message ||
					err.message ||
					"Couldn't update the booking",
			);
			console.error("Error updating status:", err);
		} finally {
			setActionLoading(null);
		}
	};

	const handleStatusUpdate = (bookingId, newStatus) => {
		if (newStatus === "cancelled") {
			setConfirmConfig({ isOpen: true, bookingId, newStatus });
			return;
		}
		executeApiUpdate(bookingId, newStatus);
	};

	const handleRebook = (item) =>
		navigate(`/book/${item.custom_id}${item.service_id ? `?service_id=${item.service_id}` : ""}`, {
			state: { serviceName: item.service_name },
		});

	const showSkeleton = loading && history.length === 0;

	return (
		<motion.div
			initial={{ opacity: 0, y: 10 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ duration: 0.35, ease: "easeOut" }}
			className="space-y-7"
		>
			<PageHeader title="My bookings" actions={<Button to="/services" icon={Plus}>Book a service</Button>} />

			{/* Toolbar: tabs on the left, search and filters on the right */}
			<div className="space-y-3">
				<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
					<div
						role="tablist"
						aria-label="Booking type"
						className="inline-flex w-full max-w-full self-start p-1 rounded-full well sm:w-auto"
					>
						{TABS.map((t) => {
							const on = activeTab === t.key;
							return (
								<button
									key={t.key}
									type="button"
									role="tab"
									aria-selected={on}
									onClick={() => changeTab(t.key)}
									className={`relative h-10 flex-1 whitespace-nowrap px-2 rounded-full text-xs sm:flex-none sm:px-5 sm:text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie ${
										on
											? "text-genie-deep font-semibold"
											: "text-ink-2 hover:text-ink"
									}`}
								>
									{on && (
										<motion.span
											layoutId="bookings-tab-pill"
											className="absolute inset-0 rounded-full chosen"
											transition={{
												type: "spring",
												stiffness: 500,
												damping: 40,
											}}
										/>
									)}
									<span className="relative flex items-center gap-1.5">
										{t.label}
										{t.key === "recovery" && recoveryCount > 0 && (
											<span className="px-1.5 py-0.5 rounded-full text-xs font-bold bg-lamp text-ink">
												{recoveryCount}
											</span>
										)}
									</span>
								</button>
							);
						})}
					</div>

					{activeTab !== "recovery" && (
						<div ref={filterRef} className="relative flex items-center gap-2">
						<div className="relative flex-1 lg:flex-none">
							<Search
								size={15}
								aria-hidden
								className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none"
							/>
							<input
								type="text"
								value={searchTerm}
								onChange={(e) => setSearchTerm(e.target.value)}
								placeholder="Search by service or provider"
								aria-label="Search bookings"
								className={`${fieldCls} pl-9 pr-8 lg:w-72`}
							/>
							{searchTerm && (
								<button
									type="button"
									onClick={() => setSearchTerm("")}
									aria-label="Clear search"
									className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-ink-3 hover:text-ink"
								>
									<X size={14} />
								</button>
							)}
						</div>

						<button
							type="button"
							onClick={toggleFilters}
							aria-expanded={showFilters}
							aria-label="Filters"
							className={`relative h-10 w-10 shrink-0 rounded-lg border flex items-center justify-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie ${
								showFilters || filterChips.length
									? "border-genie/25 bg-genie-tint text-genie"
									: "puff text-ink-2 hover:text-ink"
							}`}
						>
							<ListFilter size={17} />
							{filterChips.length > 0 && (
								<span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-genie text-xs font-bold text-white flex items-center justify-center tabular-nums">
									{filterChips.length}
								</span>
							)}
						</button>

						<AnimatePresence>
							{showFilters && (
								<motion.div
									initial={{ opacity: 0, y: -6 }}
									animate={{ opacity: 1, y: 0 }}
									exit={{ opacity: 0, y: -6 }}
									transition={{ duration: 0.15 }}
									className="absolute right-0 top-full mt-2 z-30 w-[min(20rem,calc(100vw-2rem))] rounded-3xl glass p-4"
								>
									<div className="space-y-4">
										<div>
											<p className="text-xs text-ink-2">Date</p>
											<div className="mt-2 flex flex-wrap gap-1.5">
												{DATE_RANGES.map((range) => {
													const on = tempFilters.dateRange === range;
													return (
														<button
															key={range}
															type="button"
															aria-pressed={on}
															onClick={() =>
																setTempFilters((p) => ({
																	...p,
																	dateRange: range,
																}))
															}
															className={`h-8 px-3 rounded-lg border text-xs transition-colors ${
																on
																	? "border-genie/25 bg-genie-tint text-ink"
																	: "border-line text-ink-2 hover:text-ink hover:border-line-2"
															}`}
														>
															{range}
														</button>
													);
												})}
											</div>
										</div>

										<div>
											<label
												htmlFor="bk-service"
												className="text-xs text-ink-2"
											>
												Service
											</label>
											<input
												id="bk-service"
												type="text"
												value={tempFilters.serviceName}
												placeholder="Cleaning"
												onChange={(e) =>
													setTempFilters((p) => ({
														...p,
														serviceName: e.target.value,
													}))
												}
												className={`${fieldCls} mt-1.5`}
											/>
										</div>

										<div>
											<label
												htmlFor="bk-price"
												className="text-xs text-ink-2"
											>
												Minimum price
											</label>
											<div className="relative mt-1.5">
												<span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-3">
													₹
												</span>
												<input
													id="bk-price"
													type="number"
													min="0"
													inputMode="numeric"
													value={tempFilters.minPrice}
													placeholder="500"
													onChange={(e) =>
														setTempFilters((p) => ({
															...p,
															minPrice: e.target.value,
														}))
													}
													className={`${fieldCls} pl-7`}
												/>
											</div>
										</div>

										<div className="flex gap-2 pt-1">
											<button
												type="button"
												onClick={clearFilters}
												className="flex-1 h-9 rounded-lg border border-line-2 text-sm text-ink-2 hover:bg-mist transition-colors"
											>
												Clear
											</button>
											<button
												type="button"
												onClick={applyFilters}
												className={`flex-1 h-9 rounded-full text-sm ${primaryBtn}`}
											>
												Apply
											</button>
										</div>
									</div>
								</motion.div>
							)}
						</AnimatePresence>
					</div>
					)}
				</div>

				{activeTab !== "recovery" && filterChips.length > 0 && (
					<div className="flex flex-wrap items-center gap-2">
						{filterChips.map((c) => (
							<span
								key={c.key}
								className="inline-flex items-center gap-1 h-7 pl-3 pr-1.5 rounded-full border border-genie/25 bg-genie-tint text-xs text-genie-deep"
							>
								{c.label}
								<button
									type="button"
									onClick={() => removeFilter(c.key)}
									aria-label={`Remove filter ${c.label}`}
									className="w-4 h-4 rounded-full flex items-center justify-center text-genie hover:text-ink hover:bg-mist"
								>
									<X size={11} />
								</button>
							</span>
						))}
						<button
							type="button"
							onClick={clearFilters}
							className="text-xs text-ink-3 hover:text-ink transition-colors"
						>
							Clear all
						</button>
					</div>
				)}
			</div>

			{/* List */}
			<section
				ref={listTopRef}
				aria-live="polite"
				role="tabpanel"
				className="min-h-[280px] scroll-mt-24"
			>
				{activeTab === "recovery" ? (
					<>
						<BookingReplacementRecovery selectedId={searchParams.get("replacement")} />
						<BookingPaymentRecovery
							initialData={outlet.recoveryData}
							onRecoveryCountChange={setRecoveryCount}
						/>
					</>
				) : (
					<>
						{activeTab === "upcoming" && recoveryCount > 0 && (
							<div className="mb-6 p-4 rounded-2xl bg-lamp-tint border border-lamp/60 flex flex-wrap items-center justify-between gap-3 shadow-soft">
								<div className="flex items-center gap-2.5 text-[15px] text-lamp-ink">
									<span>
										You have <strong>{recoveryCount}</strong> unfinished checkout or refund to look at.
									</span>
								</div>
								<button
									type="button"
									onClick={() => changeTab("recovery")}
									className="min-h-10 px-4 rounded-lg bg-sheet border border-lamp text-ink text-sm font-bold transition-all cursor-pointer flex items-center gap-1.5"
								>
									Sort it out
								</button>
							</div>
						)}

						{showSkeleton ? (
							<ListSkeleton />
						) : loadError && history.length === 0 ? (
							<ErrorState title="Your bookings didn't load" onRetry={() => setReloadKey((k) => k + 1)} />
						) : history.length === 0 ? (
							<EmptyBookings
								tab={activeTab}
								filtered={isFiltered}
								onClear={clearEverything}
							/>
						) : (
							<div
								className={`space-y-7 transition-opacity duration-200 ${
									loading ? "opacity-50 pointer-events-none" : ""
								}`}
							>
								{groups.map((g) => (
									<div key={g.label}>
										<h2 className="mb-3 text-xl font-bold text-ink">{g.label}</h2>
										<ul className="space-y-3">
											{g.items.map((item) => (
												<BookingRow
													key={item.booking_id}
													item={item}
													tab={activeTab}
													busy={actionLoading === item.booking_id}
													onOpen={setSelectedBooking}
													onCancel={(id) => handleStatusUpdate(id, "cancelled")}
													onChangeTime={setMovingBooking}
													onRebook={handleRebook}
												/>
											))}
										</ul>
									</div>
								))}
							</div>
						)}
					</>
				)}

				{!showSkeleton && activeTab !== "recovery" && meta.total_pages > 1 && (
					<nav
						aria-label="Pagination"
						className="mt-6 flex items-center justify-between"
					>
						<p className="text-xs text-ink-3 tabular-nums">
							Page {meta.current_page} of {meta.total_pages}
						</p>
						<div className="flex gap-2">
							<button
								type="button"
								onClick={() =>
									setMeta((p) => ({ ...p, current_page: p.current_page - 1 }))
								}
								disabled={meta.current_page === 1 || loading}
								className="h-9 pl-2.5 pr-3.5 inline-flex items-center gap-1 rounded-lg border border-line text-sm text-ink-2 hover:bg-mist hover:text-ink transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
							>
								<ChevronLeft size={15} />
								Previous
							</button>
							<button
								type="button"
								onClick={() =>
									setMeta((p) => ({ ...p, current_page: p.current_page + 1 }))
								}
								disabled={!meta.has_next_page || loading}
								className="h-9 pl-3.5 pr-2.5 inline-flex items-center gap-1 rounded-lg border border-line text-sm text-ink-2 hover:bg-mist hover:text-ink transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
							>
								Next
								<ChevronRight size={15} />
							</button>
						</div>
					</nav>
				)}
			</section>

			<AnimatePresence>
				{selectedBooking && (
					<BookingDetailsSheet
						booking={selectedBooking}
						onClose={() => setSelectedBooking(null)}
						onCancelBooking={handleStatusUpdate}
						onChangeTime={(booking) => { setSelectedBooking(null); setMovingBooking(booking); }}
						actionLoading={actionLoading}
					/>
				)}
			</AnimatePresence>
			<AnimatePresence>
				{movingBooking && (
					<RescheduleSheet
						booking={movingBooking}
						onClose={() => setMovingBooking(null)}
						onMoved={() => { setMovingBooking(null); setReloadKey((key) => key + 1); }}
					/>
				)}
			</AnimatePresence>

			<ConfirmModal
				isOpen={confirmConfig.isOpen}
				onClose={() => setConfirmConfig((c) => ({ ...c, isOpen: false }))}
				onConfirm={() =>
					executeApiUpdate(confirmConfig.bookingId, confirmConfig.newStatus)
				}
				title="Cancel this booking?"
				message="The service comes off your schedule and the provider is notified."
				confirmText="Cancel booking"
				cancelText="Keep booking"
				variant="danger"
				loading={actionLoading === confirmConfig.bookingId}
			/>
		</motion.div>
	);
}
