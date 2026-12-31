import { Link, useOutletContext } from "react-router-dom";
import { BadgeCheck, ChevronRight, Flag, LifeBuoy, Scale, UserPlus } from "lucide-react";
import ServiceIllustration from "../../ui/ServiceIllustration";
import { ErrorState, PageHeader, Skeleton } from "../../ui/kit";
import { formatINR } from "../../utils/format";

const TODO = [
	{ key: "pending_approvals", icon: UserPlus, one: "application to decide", many: "applications to decide", hint: "New providers waiting to join", to: "/admin/providers?status=pending" },
	{ key: "pending_id_checks", icon: BadgeCheck, one: "ID to check", many: "IDs to check", hint: "Documents sent by providers", to: "/admin/providers?status=id_check" },
	{ key: "active_disputes", icon: Scale, one: "open dispute", many: "open disputes", hint: "Payments or bookings a customer has challenged", to: "/admin/disputes" },
	{ key: "open_support_tickets", icon: LifeBuoy, one: "open support ticket", many: "open support tickets", hint: "Questions from customers and providers", to: "/admin/support" },
	{ key: "pending_chat_reports", icon: Flag, one: "chat report to look into", many: "chat reports to look into", hint: "Messages someone found unsafe", to: "/admin/reports" },
];
const STATUSES = [["completed", "Completed"], ["active", "Confirmed or in progress"], ["pending", "Waiting for a reply"], ["cancelled", "Cancelled"], ["expired", "Lapsed"], ["no_show", "No-show"]];
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

const Panel = ({ title, note, children }) => (
	<section className="min-w-0 rounded-3xl glass p-5 sm:p-6"><h2 className="text-xl font-bold text-ink">{title}</h2>{note && <p className="mt-1 text-[15px] text-ink-2">{note}</p>}{children}</section>
);

export default function AdminOverview() {
	const { overview: data, failed, refresh } = useOutletContext();
	if (!data) {
		return failed
			? <ErrorState title="The overview didn't load" onRetry={refresh} />
			: <div role="status" aria-label="Loading the overview" className="space-y-6"><Skeleton className="h-20" /><Skeleton className="h-64" /><Skeleton className="h-40" /></div>;
	}
	const o = data.overview;
	const todo = TODO.filter(({ key }) => o[key] > 0);
	const facts = [
		["Finished jobs", formatINR(Math.round(o.total_gmv)), `${plural(o.completed_bookings, "job")}, what customers paid`],
		["Fees earned", formatINR(o.platform_commission), o.older_completed_jobs > 0 ? `Leaves out ${plural(o.older_completed_jobs, "older job")} with no exact fee on record` : `The fee is ${o.commission_percentage}% now`],
		["Active bookings", o.active_bookings.toLocaleString("en-IN"), `of ${plural(o.total_bookings, "booking")} so far`],
		["People", plural(o.total_customers, "customer"), `${plural(o.approved_providers, "approved provider")}`],
	];
	return (
		<div className="space-y-8">
			<PageHeader title="Overview">What needs you, and how TaskGenie is doing.</PageHeader>
			{failed && <ErrorState title="These numbers may be out of date" onRetry={refresh}>The latest ones didn't load.</ErrorState>}

			<section aria-labelledby="todo-heading">
				<h2 id="todo-heading" className="text-xl font-bold text-ink">Needs you</h2>
				{todo.length ? (
					<ul className="mt-3 divide-y divide-line overflow-hidden rounded-3xl glass">
						{todo.map(({ key, icon: Icon, one, many, hint, to }) => (
							<li key={key}>
								<Link to={to} className="flex items-center gap-4 px-4 py-4 transition-colors hover:bg-white/70 sm:px-5">
									<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-lamp-tint text-lamp-ink"><Icon size={20} aria-hidden="true" /></span>
									<span className="min-w-0 flex-1"><span className="block text-lg font-bold text-ink">{plural(o[key], one, many)}</span><span className="block text-[15px] text-ink-2">{hint}</span></span>
									<ChevronRight size={18} aria-hidden="true" className="shrink-0 text-ink-3" />
								</Link>
							</li>
						))}
					</ul>
				) : (
					<div className="mt-3 flex items-center gap-5 rounded-3xl glass p-5 sm:p-6">
						<ServiceIllustration scene="done" className="h-auto w-28 shrink-0" />
						<div><p className="font-display text-2xl text-ink">All caught up</p><p className="mt-1 text-[15px] text-ink-2">No applications, disputes, tickets or reports are waiting.</p></div>
					</div>
				)}
			</section>

			<section aria-labelledby="numbers-heading">
				<h2 id="numbers-heading" className="text-xl font-bold text-ink">All time</h2>
				<dl className="mt-3 grid grid-cols-1 overflow-hidden rounded-2xl border border-line bg-line [gap:1px] min-[480px]:grid-cols-2 xl:grid-cols-4">
					{facts.map(([label, value, note]) => (
						<div key={label} className="bg-sheet p-4 sm:p-5"><dt className="text-[15px] text-ink-2">{label}</dt><dd className="mt-1 text-2xl font-bold tracking-tight text-ink">{value}</dd><dd className="mt-0.5 text-sm text-ink-2">{note}</dd></div>
					))}
				</dl>
			</section>

			<div className="grid gap-6 xl:grid-cols-2">
				<Panel title="Where bookings stand"><Statuses counts={data.status_distribution} /></Panel>
				<Panel title="Busiest places" note="By the customer's saved location."><Places places={data.top_locations} /></Panel>
			</div>
			<Panel title="When jobs start" note="Bookings by start time, all days together."><Hours hours={data.peak_hours} /></Panel>
		</div>
	);
}

function Statuses({ counts }) {
	const rows = STATUSES.map(([key, label]) => [label, counts[key] || 0]);
	const total = rows.reduce((sum, [, n]) => sum + n, 0);
	if (!total) return <p className="mt-3 text-ink-2">No bookings yet.</p>;
	return (
		<ul className="mt-4 space-y-3.5">
			{rows.map(([label, n]) => (
				<li key={label}>
					<div className="flex justify-between gap-4 text-[15px]"><span className="text-ink-2">{label}</span><span className="font-bold text-ink">{n.toLocaleString("en-IN")}</span></div>
					<div aria-hidden="true" className="mt-1.5 h-2 rounded-full bg-mist"><div className="h-full rounded-full bg-genie" style={{ width: `${n ? Math.max(1.5, (n / total) * 100) : 0}%` }} /></div>
				</li>
			))}
		</ul>
	);
}

function Places({ places }) {
	if (!places.length) return <p className="mt-3 text-ink-2">No bookings yet.</p>;
	return (
		<ul className="mt-2 divide-y divide-line">
			{places.map(({ city, bookings, revenue }) => (
				<li key={city} className="flex items-center justify-between gap-4 py-3 text-[15px]">
					<span className="min-w-0 truncate font-semibold text-ink" title={city}>{city}</span>
					<span className="shrink-0 text-right text-ink-2">{plural(bookings, "booking")}<span className="block text-sm">{formatINR(Math.round(revenue))} finished</span></span>
				</li>
			))}
		</ul>
	);
}

function Hours({ hours }) {
	const most = Math.max(0, ...hours.map((h) => h.bookings));
	if (!most) return <p className="mt-3 text-ink-2">No bookings yet.</p>;
	const busiest = hours.find((h) => h.bookings === most);
	return (
		<>
			<p className="mt-3 text-[15px] text-ink">The busiest start time is <strong>{busiest.label}</strong>, with {plural(most, "booking")}.</p>
			<div aria-hidden="true" className="mt-5 flex h-44 items-end border-b border-line-2">
				{hours.map((h) => (
					<div key={h.hour} className="group relative flex h-full flex-1 items-end justify-center">
						<div className={`w-3/5 max-w-6 rounded-t bg-genie transition-opacity group-hover:opacity-100 ${h === busiest ? "" : "opacity-55"}`} style={{ height: `${(h.bookings / most) * 86}%` }} />
						<span className="pointer-events-none absolute bottom-full left-1/2 z-10 -mb-3 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs font-semibold text-white group-hover:block">{h.label}: {h.bookings}</span>
					</div>
				))}
			</div>
			<div aria-hidden="true" className="mt-1.5 flex text-xs text-ink-2">
				{hours.map((h, i) => <span key={h.hour} className="relative h-5 flex-1"><span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{i % 3 === 0 ? h.label : ""}</span></span>)}
			</div>
			<p className="sr-only">{hours.map((h) => `${h.label}: ${h.bookings}`).join(", ")}</p>
		</>
	);
}
