import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { BarChart3, CalendarCheck, ChevronRight, Clock, LayoutDashboard, Settings, ShieldAlert, Star, Wrench } from "lucide-react";
import api from "../../api/axiosInstance";
import { useAuth } from "../../contexts/AuthContext";
import { bookingDay, bookingStart, formatINR, formatTime, relativeDay } from "../../utils/format";
import { displayStatus } from "../../utils/bookingStatus";
import { PLATFORM_FEE_LABEL } from "../../utils/platform";
import DashboardShell from "../../ui/DashboardShell";
import KycVerificationModal from "../../ui/KycVerificationModal";
import SupportTicketModal from "../../ui/SupportTicketModal";
import Shop from "../../ui/Shop";
import { Button, EmptyState, ErrorState, Rating, Skeleton, StatusPill } from "../../ui/kit";
import JobSlip from "./JobSlip";
import useBookingActions from "./useBookingActions";

const DEFAULT_STATS = { total_earnings: 0, active_jobs: 0, completed_jobs: 0, pending_jobs: 0, total_customers: 0, avg_rating: null };

export default function ProviderDashboard() {
	const { user } = useAuth();
	const location = useLocation();
	const [isLoading, setIsLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [stats, setStats] = useState(DEFAULT_STATS);
	const [jobs, setJobs] = useState([]);
	const [recentBookings, setRecentBookings] = useState([]);
	const [earnings, setEarnings] = useState(null);
	const [showKycModal, setShowKycModal] = useState(false);
	const [showTicketModal, setShowTicketModal] = useState(false);
	const isOverview = /^\/provider\/dashboard\/?$/.test(location.pathname);
	const neverApplied = Boolean(user) && "provider_status" in user && !user.provider_status;

	useEffect(() => {
		if (new URLSearchParams(location.search).get("openKyc") === "true") setShowKycModal(true);
	}, [location.search]);

	useEffect(() => {
		if (!user?.id) return;
		let alive = true;
		Promise.allSettled([
			api.get("/api/dashboard/provider"),
			api.get("/api/bookings/provider/list", { params: { type: "upcoming", page: 1, limit: 50 } }),
			api.get("/api/bookings/provider/history/recent"),
			api.get("/api/earnings/provider/summary"),
		]).then(([statsRes, jobsRes, recentRes, earningsRes]) => {
			if (!alive) return;
			setLoadError(jobsRes.status === "rejected");
			if (statsRes.status === "fulfilled") setStats({ ...DEFAULT_STATS, ...(statsRes.value.data?.stats || {}) });
			if (jobsRes.status === "fulfilled") setJobs(jobsRes.value.data?.data || []);
			if (recentRes.status === "fulfilled") setRecentBookings(recentRes.value.data || []);
			if (earningsRes.status === "fulfilled") setEarnings(earningsRes.value.data || null);
			setIsLoading(false);
		});
		return () => { alive = false; };
		// The overview refetches when you come back to it, so answers given on the bookings page show up.
	}, [user?.id, reloadKey, isOverview]);

	useEffect(() => {
		const onNotification = ({ detail }) => {
			if (["booking_created", "booking_status"].includes(detail?.type)) setReloadKey((key) => key + 1);
		};
		window.addEventListener("app:notification", onNotification);
		return () => window.removeEventListener("app:notification", onNotification);
	}, []);

	const onUpdated = useCallback(() => setReloadKey((key) => key + 1), []);
	const onOpenKyc = () => setShowKycModal(true);
	const pending = jobs.filter((b) => b.status === "pending").length;

	const nav = [
		{ to: "/provider/dashboard", end: true, icon: LayoutDashboard, label: "Today" },
		{ to: "/provider/dashboard/bookings", icon: CalendarCheck, label: "Bookings", badge: pending },
		{ to: "/provider/dashboard/earnings", icon: BarChart3, label: "Earnings" },
		{ to: "/provider/dashboard/services", icon: Wrench, label: "Services" },
		{ to: "/provider/dashboard/reviews", icon: Star, label: "Reviews" },
	];

	return (
		<DashboardShell nav={nav} accountNav={[{ to: "/provider/dashboard/settings", icon: Settings, label: "Settings and hours" }]} label="Provider navigation">
			{!isOverview ? (
				<Outlet context={{ user, stats, recentBookings, onOpenKyc, onOpenTicket: () => setShowTicketModal(true) }} />
			) : isLoading ? (
				<div role="status" aria-label="Loading your day" className="space-y-6"><Skeleton className="h-28" /><Skeleton className="h-64" /><Skeleton className="h-40" /></div>
			) : neverApplied ? (
				<GetStarted user={user} />
			) : (
				<Today user={user} stats={stats} jobs={jobs} earnings={earnings} loadError={loadError} onRetry={onUpdated} onUpdated={onUpdated} onOpenKyc={onOpenKyc} />
			)}
			<KycVerificationModal isOpen={showKycModal} onClose={() => setShowKycModal(false)} />
			<SupportTicketModal isOpen={showTicketModal} onClose={() => setShowTicketModal(false)} defaultRole="provider" defaultCategory="kyc" />
		</DashboardShell>
	);
}

/** Someone with a provider account who hasn't sent an application yet. */
function GetStarted({ user }) {
	const steps = [
		["Tell us what you do", "Your service, your price, and the days and hours you work."],
		["Upload an ID document", "It's stored privately and only used to check who you are."],
		["We review it", "You're notified as soon as there's a decision. Then customers can book you."],
	];
	return (
		<section className="rounded-3xl glass p-6 sm:p-10">
			<div className="flex flex-col-reverse items-start gap-8 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h1 className="text-3xl text-ink sm:text-5xl">Welcome{user?.name ? `, ${user.name.split(" ")[0]}` : ""}</h1>
					<p className="mt-3 max-w-md text-lg text-ink-2">One application stands between you and your first booking.</p>
				</div>
				<Shop name={user?.name} className="w-full max-w-sm shrink-0" />
			</div>
			<ol className="mt-8 grid gap-6 border-t border-line pt-8 md:grid-cols-3">
				{steps.map(([title, text], i) => (
					<li key={title} className="flex gap-4 md:block">
						<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-genie font-bold text-white">{i + 1}</span>
						<div className="md:mt-3"><p className="text-lg font-bold text-ink">{title}</p><p className="mt-1 text-ink-2">{text}</p></div>
					</li>
				))}
			</ol>
			<Button to="/apply-now" size="lg" className="mt-9">Start your application</Button>
		</section>
	);
}

function AccountNotice({ user, onOpenKyc }) {
	if (!user || user.is_verified) return null;
	const rejected = user.kyc_status === "rejected" || user.provider_status === "rejected";
	const waiting = !rejected && (user.provider_status === "pending" || user.kyc_status === "pending");
	const copy = rejected
		? { tone: "border-rust/40 bg-rust-tint", icon: ShieldAlert, title: "Your ID needs another look", text: user.rejection_reason || "We couldn't verify the document. A clear, well-lit photo usually fixes it.", cta: "Send it again" }
		: waiting
			? { tone: "border-lamp bg-lamp-tint", icon: Clock, title: "Your documents are being reviewed", text: "You'll be notified when there's a decision.", cta: "View status" }
			: { tone: "border-line-2 bg-sheet", icon: ShieldAlert, title: "Verify your ID", text: "Verified providers show an “ID verified” mark to customers.", cta: "Verify ID" };
	return (
		<div className={`flex flex-col gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center ${copy.tone}`}>
			<copy.icon size={22} aria-hidden="true" className="shrink-0 text-ink" />
			<div className="flex-1"><p className="font-bold text-ink">{copy.title}</p><p className="text-[15px] text-ink-2">{copy.text}</p></div>
			<Button variant="secondary" size="sm" onClick={onOpenKyc}>{copy.cta}</Button>
		</div>
	);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Today({ user, stats, jobs, earnings, loadError, onRetry, onUpdated, onOpenKyc }) {
	const actions = useBookingActions({ onUpdated });
	const { pending, overdue, now, later } = useMemo(() => {
		const today = bookingDay(new Date().toISOString());
		const sorted = jobs.filter((b) => displayStatus(b) !== "expired").sort((a, b) => (bookingStart(a) ?? 0) - (bookingStart(b) ?? 0));
		const accepted = sorted.filter((b) => b.status !== "pending");
		const isNow = (b) => b.status === "in_progress" || bookingDay(b.date) === today;
		const isOverdue = (b) => !isNow(b) && displayStatus(b) === "overdue";
		return {
			pending: sorted.filter((b) => b.status === "pending"),
			overdue: accepted.filter(isOverdue),
			now: accepted.filter(isNow),
			later: accepted.filter((b) => !isNow(b) && !isOverdue(b)),
		};
	}, [jobs]);

	const summary = [
		pending.length > 0 && `${plural(pending.length, "request")} ${pending.length === 1 ? "needs" : "need"} your answer`,
		now.length > 0 && `${plural(now.length, "job")} today`,
		overdue.length > 0 && `${plural(overdue.length, "earlier job")} still open`,
	].filter(Boolean).join(", ");

	return (
		<div className="space-y-10">
			<header className="grid items-end gap-x-6 overflow-hidden rounded-[2rem] glass-tint bg-coral px-6 pt-7 sm:grid-cols-[1fr_auto] sm:px-10 sm:pt-6">
				<div className="self-center sm:pb-6">
					<h1 className="text-4xl leading-tight text-ink sm:text-5xl">Hello{user?.name ? `, ${user.name.split(" ")[0]}` : ""}</h1>
					<p className="mt-2 text-lg text-ink">{summary ? `${summary}.` : later.length ? `Nothing today. Your next job is ${relativeDay(later[0].date) === "Tomorrow" ? "tomorrow" : `on ${relativeDay(later[0].date)}`} at ${formatTime(later[0].start_time)}.` : "No jobs lined up yet."}</p>
				</div>
				<Shop name={user?.name} service={{ name: jobs[0]?.service_name }} className="w-60 shrink-0 justify-self-end sm:w-80" />
			</header>

			<AccountNotice user={user} onOpenKyc={onOpenKyc} />
			{loadError && <ErrorState title="Your jobs didn't load" onRetry={onRetry} />}

			{pending.length > 0 && (
				<section aria-labelledby="requests-heading">
					<h2 id="requests-heading" className="font-display text-2xl text-ink">Waiting for your answer</h2>
					<div className="mt-3 grid items-start gap-4 md:grid-cols-2">{pending.slice(0, 4).map((b) => <JobSlip key={b.booking_id} booking={b} actions={actions} />)}</div>
					{pending.length > 4 && <Button to="/provider/dashboard/bookings" variant="quiet" className="mt-2 -ml-5">See all {pending.length} requests</Button>}
				</section>
			)}

			{now.length > 0 && (
				<section aria-labelledby="now-heading">
					<h2 id="now-heading" className="font-display text-2xl text-ink">Today</h2>
					<div className="mt-3 grid items-start gap-4 md:grid-cols-2">{now.map((b) => <JobSlip key={b.booking_id} booking={b} actions={actions} />)}</div>
				</section>
			)}

			{overdue.length > 0 && (
				<section aria-labelledby="overdue-heading">
					<h2 id="overdue-heading" className="font-display text-2xl text-ink">Never started</h2>
					<div className="mt-3 grid items-start gap-4 md:grid-cols-2">{overdue.map((b) => <JobSlip key={b.booking_id} booking={b} actions={actions} />)}</div>
				</section>
			)}

			{later.length > 0 && (
				<section aria-labelledby="next-heading">
					<h2 id="next-heading" className="font-display text-2xl text-ink">Coming up</h2>
					<ul className="mt-3 divide-y divide-line rounded-3xl glass">
						{later.slice(0, 5).map((b) => (
							<li key={b.booking_id}>
								<button type="button" onClick={() => actions.open(b)} className="flex min-h-18 w-full items-center gap-4 px-4 py-3 text-left hover:bg-mist/60 sm:px-5">
									<span className="w-24 shrink-0 text-sm text-ink-2"><span className="block font-bold text-ink">{relativeDay(b.date)}</span>{formatTime(b.start_time)}</span>
									<span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{b.service_name}</span><span className="block truncate text-sm text-ink-2">{b.customer_name}</span></span>
									<span className="hidden sm:block"><StatusPill booking={b} audience="provider" /></span>
									<span className="font-bold text-ink">{formatINR(b.price)}</span>
								</button>
							</li>
						))}
					</ul>
				</section>
			)}

			{!loadError && jobs.length === 0 && (
				<EmptyState title="No jobs lined up" action={<><Button to="/provider/dashboard/services">Review your services</Button><Button to="/provider/dashboard/settings#availability" variant="secondary">Set your hours</Button></>}>
					Customers can only book you for services you've listed, inside the hours you've set.
				</EmptyState>
			)}

			<section aria-label="Your numbers" className="grid overflow-hidden rounded-3xl glass sm:grid-cols-[1.4fr_1fr_1fr]">
				<Link to="/provider/dashboard/earnings" className="group border-b border-line p-5 hover:bg-mist/60 sm:border-b-0 sm:border-r">
					<p className="flex items-center justify-between text-[15px] text-ink-2">Completed work this month<ChevronRight size={16} aria-hidden="true" className="group-hover:text-genie" /></p>
					<p className="mt-1 text-3xl font-bold tracking-tight text-ink">{earnings ? formatINR(earnings.this_month) : "–"}</p>
					<p className="mt-1 text-sm text-ink-2">{formatINR(stats.total_earnings)} in total, before the {PLATFORM_FEE_LABEL} fee</p>
				</Link>
				<div className="border-b border-line p-5 sm:border-b-0 sm:border-r"><p className="text-[15px] text-ink-2">Jobs finished</p><p className="mt-1 text-3xl font-bold tracking-tight text-ink">{stats.completed_jobs}</p></div>
				<Link to="/provider/dashboard/reviews" className="group p-5 hover:bg-mist/60"><p className="flex items-center justify-between text-[15px] text-ink-2">Rating<ChevronRight size={16} aria-hidden="true" className="group-hover:text-genie" /></p><Rating value={stats.avg_rating} className="mt-1 text-2xl" /></Link>
			</section>
			{actions.dialogs}
		</div>
	);
}
