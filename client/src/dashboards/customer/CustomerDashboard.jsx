import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { CalendarCheck, ChevronRight, LayoutDashboard, MapPin, RefreshCw, Repeat, Search, Settings, Star, TimerReset, User } from "lucide-react";
import api from "../../api/axiosInstance";
import { useAuth } from "../../contexts/AuthContext";
import ChatButton from "../../chat/ChatButton";
import { formatDay, formatINR, formatTime, bookingStart, relativeDay } from "../../utils/format";
import { activeCode, ACTIVE_STATUSES, displayStatus } from "../../utils/bookingStatus";
import DashboardShell from "../../ui/DashboardShell";
import CodeBlock from "../../ui/CodeBlock";
import ServiceIllustration from "../../ui/ServiceIllustration";
import { SearchBar } from "../../ui/SearchBar";
import { Avatar, BookingTrack, Button, ErrorState, Skeleton, Slip, StatusPill } from "../../ui/kit";

const bookingsOf = (payload) => (Array.isArray(payload) ? payload : payload?.bookings || payload?.data || []);

export default function CustomerDashboard() {
	const { user } = useAuth();
	const { pathname } = useLocation();
	const [isLoading, setIsLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [bookings, setBookings] = useState([]);
	const [past, setPast] = useState([]);
	const [stats, setStats] = useState(null);
	const [recoveryData, setRecoveryData] = useState(null);
	const isOverview = /^\/dashboard\/?$/.test(pathname);

	useEffect(() => {
		let alive = true;
		Promise.allSettled([
			api.get("/api/bookings/my-bookings"),
			api.get("/api/dashboard/customer"),
			api.get("/api/bookings/recovery/items"),
			api.get("/api/bookings/user/history", { params: { type: "history", page: 1, limit: 12 } }),
		]).then(([current, dashboard, recovery, history]) => {
			if (!alive) return;
			setLoadError(current.status === "rejected");
			if (current.status === "fulfilled") setBookings(bookingsOf(current.value.data));
			if (dashboard.status === "fulfilled") setStats(dashboard.value.data?.stats || null);
			if (recovery.status === "fulfilled") setRecoveryData(recovery.value.data || null);
			if (history.status === "fulfilled") setPast(bookingsOf(history.value.data));
			setIsLoading(false);
		});
		return () => { alive = false; };
	}, [user?.id, reloadKey]);

	useEffect(() => {
		const onNotification = ({ detail }) => {
			if (detail?.type === "booking_status") setReloadKey((key) => key + 1);
		};
		window.addEventListener("app:notification", onNotification);
		return () => window.removeEventListener("app:notification", onNotification);
	}, []);

	const recoverySummary = recoveryData?.summary || null;
	const totalSpent = stats?.total_spent || 0;
	const upcoming = useMemo(
		() => bookings
			.filter((b) => ACTIVE_STATUSES.includes(b.status) && displayStatus(b) !== "expired")
			.sort((a, b) => (b.status === "in_progress") - (a.status === "in_progress") || (bookingStart(a) ?? 0) - (bookingStart(b) ?? 0)),
		[bookings],
	);

	const nav = [
		{ to: "/dashboard", end: true, icon: LayoutDashboard, label: "Overview", short: "Home" },
		{ to: "/dashboard/bookings", icon: CalendarCheck, label: "My bookings", short: "Bookings", badge: upcoming.length },
		{ to: "/services", icon: Search, label: "Find a service", short: "Services" },
		{ to: "/account/profile", icon: User, label: "Profile" },
	];

	return (
		<DashboardShell nav={nav} accountNav={[{ to: "/account/settings", icon: Settings, label: "Settings" }]} label="Customer navigation">
			{isOverview ? (
				isLoading ? <OverviewSkeleton />
					: loadError ? <ErrorState title="Your bookings didn't load" onRetry={() => { setIsLoading(true); setReloadKey((key) => key + 1); }} />
						: <Overview user={user} upcoming={upcoming} past={past} stats={stats} recovery={recoverySummary} />
			) : (
				<Outlet context={{ user, bookings, totalSpent, recoverySummary, recoveryData }} />
			)}
		</DashboardShell>
	);
}

const OverviewSkeleton = () => (
	<div role="status" aria-label="Loading your dashboard" className="space-y-6">
		<Skeleton className="h-28" /><Skeleton className="h-72" /><Skeleton className="h-40" />
	</div>
);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Overview({ user, upcoming, past, stats, recovery }) {
	const firstName = user?.name?.split(" ")[0];
	const [next, ...later] = upcoming;
	const completed = past.filter((b) => b.status === "completed");
	const rebook = completed.filter((b, i) => b.custom_id && completed.findIndex((x) => x.custom_id === b.custom_id && x.service_id === b.service_id) === i).slice(0, 4);

	const holds = recovery?.active_holds_count || 0;
	const refundIssues = (recovery?.failed_refunds_count || 0) + (recovery?.uncertain_refunds_count || 0);
	const attention = [
		holds > 0 && { icon: TimerReset, title: `${plural(holds, "checkout")} not finished`, hint: "Your time is held for a short while. Finish paying or let it go.", to: "/dashboard/bookings?tab=recovery" },
		refundIssues > 0 && { icon: RefreshCw, title: `${plural(refundIssues, "refund")} ${refundIssues === 1 ? "needs" : "need"} a look`, hint: "See what happened and what to do next.", to: "/dashboard/bookings?tab=recovery" },
		!refundIssues && recovery?.pending_refunds_count > 0 && { icon: RefreshCw, title: `${formatINR(recovery.total_refund_amount_pending)} refund on its way`, hint: "Track its progress.", to: "/dashboard/bookings?tab=recovery" },
	].filter(Boolean);

	const summary = !next ? "Nothing booked right now."
		: next.status === "in_progress" ? `${next.provider_name} is working on your ${next.service_name?.toLowerCase()} job.`
			: next.status === "pending" ? `Waiting for ${next.provider_name} to accept your request.`
				: `${next.service_name} is ${relativeDay(next.date).toLowerCase() === "today" ? "today" : relativeDay(next.date) === "Tomorrow" ? "tomorrow" : `on ${relativeDay(next.date)}`} at ${formatTime(next.start_time)}.`;

	return (
		<div className="space-y-10">
			<header className="grid items-end gap-x-6 overflow-hidden rounded-[2rem] glass-tint bg-azure px-6 pt-7 sm:grid-cols-[1fr_auto] sm:px-10 sm:pt-6">
				<div className="self-center sm:pb-6">
					<h1 className="text-4xl leading-tight text-ink sm:text-5xl">Hello{firstName ? `, ${firstName}` : ""}</h1>
					<p className="mt-2 text-lg text-ink">{summary}</p>
				</div>
				<ServiceIllustration scene="home" priority className="-mb-5 h-auto w-56 shrink-0 justify-self-end sm:w-72" />
			</header>

			{attention.length > 0 && (
				<ul className="space-y-2" aria-label="Needs your attention">
					{attention.map(({ icon: Icon, title, hint, to }) => (
						<li key={title}>
							<Link to={to} className="group flex items-center gap-4 rounded-2xl border border-lamp bg-lamp-tint p-4">
								<Icon size={20} aria-hidden="true" className="shrink-0 text-lamp-ink" />
								<span className="flex-1"><span className="block font-bold text-ink">{title}</span><span className="text-sm text-ink-2">{hint}</span></span>
								<ChevronRight size={18} aria-hidden="true" className="text-lamp-ink transition-transform group-hover:translate-x-0.5" />
							</Link>
						</li>
					))}
				</ul>
			)}

			{next ? <NextBooking booking={next} /> : (
				<section className="rounded-3xl glass p-5 sm:p-8">
					<h2 className="text-2xl text-ink font-display">What needs doing?</h2>
					<div className="mt-4 max-w-xl"><SearchBar /></div>
					<Button to="/services" variant="quiet" className="-ml-5">See all services and prices</Button>
				</section>
			)}

			{later.length > 0 && (
				<section aria-labelledby="later-heading">
					<div className="flex items-center justify-between"><h2 id="later-heading" className="font-display text-2xl text-ink">Also booked</h2><Button to="/dashboard/bookings" variant="quiet" size="sm">See all</Button></div>
					<ul className="mt-2 divide-y divide-line rounded-3xl glass">
						{later.slice(0, 4).map((b) => (
							<li key={b.booking_id}>
								<Link to="/dashboard/bookings" className="flex min-h-18 items-center gap-4 px-4 py-3 hover:bg-mist/60 sm:px-5">
									<span className="w-24 shrink-0 text-sm text-ink-2"><span className="block font-bold text-ink">{relativeDay(b.date)}</span>{formatTime(b.start_time)}</span>
									<span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{b.service_name}</span><span className="block truncate text-sm text-ink-2">{b.provider_name}</span></span>
									<StatusPill booking={b} />
								</Link>
							</li>
						))}
					</ul>
				</section>
			)}

			{rebook.length > 0 && (
				<section aria-labelledby="again-heading">
					<h2 id="again-heading" className="font-display text-2xl text-ink">Book someone again</h2>
					<ul className="mt-3 grid gap-3 sm:grid-cols-2">
						{rebook.map((b) => (
							<li key={b.booking_id} className="flex items-center gap-3 rounded-3xl glass p-4">
								<Avatar name={b.provider_name} />
								<div className="min-w-0 flex-1">
									<p className="truncate font-bold text-ink">{b.provider_name}</p>
									<p className="truncate text-sm text-ink-2">{b.service_name}, {formatDay(b.date, { day: "numeric", month: "short" })}</p>
								</div>
								<Button to={`/book/${b.custom_id}?service_id=${b.service_id}`} state={{ serviceName: b.service_name }} variant="secondary" size="sm" icon={Repeat}>Book again</Button>
							</li>
						))}
					</ul>
				</section>
			)}

			{stats?.total_completed > 0 && (
				<Link to="/dashboard/bookings?tab=history" className="group flex flex-wrap items-center justify-between gap-3 rounded-3xl glass p-5">
					<span className="text-ink-2"><span className="font-bold text-ink">{plural(stats.total_completed, "job")}</span> done, <span className="font-bold text-ink">{formatINR(stats.total_spent)}</span> spent so far</span>
					<span className="inline-flex items-center gap-1.5 font-semibold text-genie group-hover:underline group-hover:underline-offset-4"><Star size={15} aria-hidden="true" />Past jobs and reviews</span>
				</Link>
			)}
		</div>
	);
}

function NextBooking({ booking }) {
	const code = activeCode(booking);
	return (
		<section aria-labelledby="next-heading">
			<h2 id="next-heading" className="sr-only">Your next booking</h2>
			<Slip topClassName="p-5 sm:p-7" stubClassName="p-5 sm:px-7 sm:py-6" stub={code ? <CodeBlock booking={booking} /> : (
				<p className="text-ink-2">Your arrival code appears here once {booking.provider_name || "the provider"} accepts.</p>
			)}>
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div>
						<p className="font-display text-3xl text-ink sm:text-4xl">{relativeDay(booking.date)}, {formatTime(booking.start_time)}</p>
						<p className="mt-1 text-lg text-ink-2">{booking.service_name}, {formatINR(booking.price)}{booking.payment_method === "cod" ? " in cash after the job" : ""}</p>
					</div>
					<StatusPill booking={booking} />
				</div>
				<div className="mt-6"><BookingTrack status={booking.status} /></div>
				<div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
					<div className="flex min-w-0 items-center gap-3">
						<Avatar name={booking.provider_name || "?"} />
						<div className="min-w-0">
							<p className="font-bold text-ink">{booking.provider_name}</p>
							{booking.address && <p className="flex items-center gap-1 text-sm text-ink-2"><MapPin size={13} aria-hidden="true" className="shrink-0" /><span className="line-clamp-1">{booking.address}</span></p>}
						</div>
					</div>
					<div className="flex gap-2"><ChatButton booking={booking} /><Button to="/dashboard/bookings" variant="secondary" size="sm">Manage booking</Button></div>
				</div>
			</Slip>
		</section>
	);
}
