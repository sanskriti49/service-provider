import { useCallback, useEffect, useState } from "react";
import { ListFilter, Search } from "lucide-react";
import api from "../../api/axiosInstance";
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from "../../ui/kit";
import { relativeDay } from "../../utils/format";
import JobSlip from "./JobSlip";
import useBookingActions from "./useBookingActions";

const TABS = [["upcoming", "To do"], ["history", "Past jobs"]];
const NO_FILTERS = { dateRange: "All Time", customerName: "", minPrice: "" };
const fieldCls = "mt-1 min-h-11 w-full rounded-xl border border-line-2 bg-sheet px-3 text-[15px] font-normal text-ink placeholder:text-ink-3";

export default function ProviderBookings() {
	const [activeTab, setActiveTab] = useState("upcoming");
	const [bookings, setBookings] = useState([]);
	const [reloadKey, setReloadKey] = useState(0);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [searchTerm, setSearchTerm] = useState("");
	const [search, setSearch] = useState("");
	const [showFilters, setShowFilters] = useState(false);
	const [draft, setDraft] = useState(NO_FILTERS);
	const [filters, setFilters] = useState(NO_FILTERS);
	const [page, setPage] = useState(1);
	const [meta, setMeta] = useState({ total_pages: 1, has_next_page: false });

	const onUpdated = useCallback((updated) => {
		setBookings((prev) => prev.map((b) => (b.booking_id === updated.booking_id ? { ...b, ...updated } : b)));
		if (["cancelled", "completed"].includes(updated.status)) setReloadKey((key) => key + 1);
	}, []);
	const onStale = useCallback(() => setReloadKey((key) => key + 1), []);
	const actions = useBookingActions({ onUpdated, onStale });

	useEffect(() => {
		const timer = setTimeout(() => { setSearch(searchTerm); setPage(1); }, 400);
		return () => clearTimeout(timer);
	}, [searchTerm]);

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setLoadError(false);
		api.get("/api/bookings/provider/list", {
			signal: controller.signal,
			params: { page, limit: 10, type: activeTab, search, date_filter: filters.dateRange, min_price: filters.minPrice, customer_filter: filters.customerName },
		}).then((res) => {
			setBookings(res.data?.data || []);
			setMeta(res.data?.meta || { total_pages: 1, has_next_page: false });
		}).catch(() => {
			if (!controller.signal.aborted) setLoadError(true);
		}).finally(() => {
			if (!controller.signal.aborted) setLoading(false);
		});
		return () => controller.abort();
	}, [page, activeTab, search, filters, reloadKey]);

	useEffect(() => {
		const onNotification = ({ detail }) => {
			if (["booking_created", "booking_status"].includes(detail?.type)) setReloadKey((key) => key + 1);
		};
		window.addEventListener("app:notification", onNotification);
		return () => window.removeEventListener("app:notification", onNotification);
	}, []);

	const apply = (next) => { setDraft(next); setFilters(next); setPage(1); setShowFilters(false); };
	const filterCount = Object.keys(NO_FILTERS).filter((key) => filters[key] !== NO_FILTERS[key]).length;
	const narrowed = filterCount > 0 || Boolean(search);

	const pending = activeTab === "upcoming" ? bookings.filter((b) => b.status === "pending") : [];
	const rest = bookings.filter((b) => !pending.includes(b));
	const days = [];
	rest.forEach((booking) => {
		const label = activeTab === "upcoming" ? relativeDay(booking.date) : null;
		if (days.at(-1)?.label === label) days.at(-1).items.push(booking);
		else days.push({ label, items: [booking] });
	});
	const slips = (items) => <div className="mt-3 grid items-start gap-4 md:grid-cols-2">{items.map((b) => <JobSlip key={b.booking_id} booking={b} actions={actions} />)}</div>;

	return (
		<div className="space-y-7">
			<PageHeader title="Bookings">Answer new requests, start jobs with the arrival code and finish them with the completion code.</PageHeader>

			<div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
				<div role="tablist" aria-label="Bookings" className="inline-flex self-start rounded-full well p-1">
					{TABS.map(([key, label]) => (
						<button key={key} type="button" role="tab" aria-selected={activeTab === key} onClick={() => { if (key !== activeTab) { setBookings([]); setActiveTab(key); setPage(1); } }}
							className={`min-h-10 rounded-full px-5 text-[15px] font-semibold transition-colors ${activeTab === key ? "chosen" : "text-ink-2 hover:text-ink"}`}>{label}</button>
					))}
				</div>
				<div className="flex gap-2">
					<label className="relative flex-1 md:w-72"><span className="sr-only">Search bookings</span>
						<Search size={16} aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" />
						<input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Service or customer" className="min-h-11 w-full rounded-xl border border-line-2 bg-sheet pl-10 pr-3 text-[15px] text-ink placeholder:text-ink-3" />
					</label>
					<Button variant="secondary" size="sm" icon={ListFilter} className="!min-h-11" aria-expanded={showFilters} onClick={() => { setDraft(filters); setShowFilters((open) => !open); }}>Filters{filterCount > 0 && ` (${filterCount})`}</Button>
				</div>
			</div>

			{showFilters && (
				<form onSubmit={(event) => { event.preventDefault(); apply(draft); }} className="grid gap-4 rounded-3xl glass p-5 sm:grid-cols-3">
					<label className="text-sm font-semibold text-ink-2">When
						<select value={draft.dateRange} onChange={(event) => setDraft({ ...draft, dateRange: event.target.value })} className={fieldCls}>
							<option value="All Time">Any time</option><option value="This Month">This month</option><option value="Last 3 Months">Since 3 months ago</option>
						</select>
					</label>
					<label className="text-sm font-semibold text-ink-2">Customer name<input value={draft.customerName} onChange={(event) => setDraft({ ...draft, customerName: event.target.value })} className={fieldCls} /></label>
					<label className="text-sm font-semibold text-ink-2">Lowest price (₹)<input type="number" min="0" inputMode="numeric" value={draft.minPrice} onChange={(event) => setDraft({ ...draft, minPrice: event.target.value })} className={fieldCls} /></label>
					<div className="flex gap-2 sm:col-span-3"><Button type="submit" size="sm">Apply filters</Button><Button variant="quiet" size="sm" onClick={() => apply(NO_FILTERS)}>Clear</Button></div>
				</form>
			)}

			{loadError ? <ErrorState title="Your bookings didn't load" onRetry={() => setReloadKey((key) => key + 1)} />
				: loading && bookings.length === 0 ? <div role="status" aria-label="Loading bookings" className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-60" />)}</div>
					: bookings.length === 0 ? (
						<EmptyState scene={narrowed ? "search" : "calendar"} title={narrowed ? "No bookings match" : activeTab === "upcoming" ? "No jobs waiting" : "No past jobs yet"}
							action={narrowed ? <Button variant="secondary" onClick={() => { setSearchTerm(""); apply(NO_FILTERS); }}>Clear search and filters</Button>
								: activeTab === "upcoming" && <Button variant="secondary" to="/provider/dashboard/services">Check your prices and hours</Button>}>
							{narrowed ? "Try a different search or loosen the filters." : activeTab === "upcoming" ? "New requests show up here as soon as a customer books." : "Finished and cancelled jobs collect here."}
						</EmptyState>
					) : (
						<div className={`space-y-9 transition-opacity ${loading ? "opacity-60" : ""}`}>
							{pending.length > 0 && <section><h2 className="text-xl font-bold text-ink">Waiting for your answer</h2>{slips(pending)}</section>}
							{days.map((group) => <section key={group.label || "past"} aria-label={group.label || "Past jobs"}>{group.label && <h2 className="text-xl font-bold text-ink">{group.label}</h2>}{slips(group.items)}</section>)}
						</div>
					)}

			{meta.total_pages > 1 && (
				<nav aria-label="Pages" className="flex items-center justify-between">
					<Button variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
					<p className="text-sm text-ink-2">Page {page} of {meta.total_pages}</p>
					<Button variant="secondary" size="sm" disabled={!meta.has_next_page || loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
				</nav>
			)}
			{actions.dialogs}
		</div>
	);
}
