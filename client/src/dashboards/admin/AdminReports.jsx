import { useCallback, useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { AlertTriangle, Ban, Check } from "lucide-react";
import api from "../../api/axiosInstance";
import Sheet from "../../ui/Sheet";
import { Avatar, Button, ErrorState, PageHeader, Pill, Skeleton } from "../../ui/kit";
import { shortRef } from "../../utils/format";
import { problem, told, useAdminList, useOpenItem, warned, when } from "./adminHooks";
import { Choices, DecisionDialog, Facts, Handler, ListBody, Pager, Quote, Row, SearchBox, Select } from "./adminKit";

const DEFAULTS = { status: "all", reason: "all", assigned_to: "all", search: "" };
const STATUS = { pending: ["New", "lamp"], investigating: ["Looking into it", "sea"], actioned: ["Action taken", "leaf"], dismissed: ["Dismissed", "muted"] };
// The words people chose from when they reported it.
const REASONS = { harassment: "Harassment or abuse", off_platform_payment: "Payment or scam", safety_threat: "Safety concern", no_show_extortion: "Service issues", other: "Something else" };
const StatusPill = ({ report }) => { const [label, tone] = STATUS[report.status] || STATUS.pending; return <Pill tone={tone}>{label}</Pill>; };
const reasonLabel = (reason) => REASONS[reason] || String(reason || "Something else").replace(/_/g, " ");

export default function AdminReports() {
	const { admins, me, refresh } = useOutletContext();
	const list = useAdminList("/api/admin/moderation/reports", DEFAULTS);
	const { filters, change, page } = list;
	const items = useMemo(() => list.data?.reports || [], [list.data]);
	const counts = list.data?.counts || {};
	const [open, setOpen] = useOpenItem(items, "id");
	const saved = useCallback((report) => {
		setOpen((current) => (current?.id === report.id ? { ...current, ...report } : current));
		list.reload();
		refresh();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [list.reload, refresh]);

	return (
		<div className="space-y-6">
			<PageHeader title="Chat reports">Messages someone reported during a booking. Read the chat, then warn, suspend or dismiss.</PageHeader>
			<SearchBox label="Search reports" placeholder="Name, email, booking or words in the report" value={filters.search} onChange={(search) => change({ search })} />
			<Choices label="Show" value={filters.status} onChange={(status) => change({ status })} options={[["all", "All"], ["pending", "New", counts.pending], ["investigating", "Looking into it", counts.investigating], ["actioned", "Action taken"], ["dismissed", "Dismissed"]]} />
			<div className="grid grid-cols-2 gap-3">
				<Select label="Handled by" hideLabel value={filters.assigned_to} onChange={(assigned_to) => change({ assigned_to })} options={[["all", "Any handler"], ["me", "Mine"], ["unassigned", "Not taken yet"], ...admins.filter((a) => a.id !== me).map((a) => [a.id, a.name || a.email])]} />
				<Select label="Reason" hideLabel value={filters.reason} onChange={(reason) => change({ reason })} options={[["all", "Any reason"], ...Object.entries(REASONS)]} />
			</div>
			<ListBody list={list} items={items} scene="done" empty="No chat reports" emptyText="If someone reports a message, it lands here."
				filtered={Object.keys(DEFAULTS).some((key) => filters[key] !== DEFAULTS[key])} onClear={() => change(DEFAULTS)}>
				{items.map((r) => (
					<Row key={r.id} onOpen={() => setOpen(r)} title={r.reported_name} lead={<Avatar name={r.reported_name} />} pills={<StatusPill report={r} />}
						meta={`${reasonLabel(r.reason)} · reported by ${r.reporter_name}`} side={<>Booking {shortRef(r.booking_id)}<br />{when(r.created_at)}</>} />
				))}
			</ListBody>
			<Pager page={page} pages={list.data?.pagination?.pages} loading={list.loading} onPage={(next) => change({ page: next })} />
			<AnimatePresence>{open && <ReportSheet key={open.id} report={open} admins={admins} me={me} onSaved={saved} onClose={() => setOpen(null)} />}</AnimatePresence>
		</div>
	);
}

function ReportSheet({ report, admins, me, onSaved, onClose }) {
	const [chat, setChat] = useState(null);
	const [failed, setFailed] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [busy, setBusy] = useState(false);
	const [decision, setDecision] = useState(null);
	const done = ["actioned", "dismissed"].includes(report.status);
	const isProvider = report.reported_role === "provider";
	const suspended = chat?.report.reported_provider_status === "suspended";
	const url = `/api/admin/moderation/reports/${report.id}`;

	useEffect(() => {
		const controller = new AbortController();
		setFailed(false);
		api.get(url, { signal: controller.signal })
			.then(({ data }) => setChat(data))
			.catch(() => { if (!controller.signal.aborted) setFailed(true); });
		return () => controller.abort();
	}, [url, reloadKey]);

	const assign = async (assigned_to) => {
		setBusy(true);
		try { onSaved((await api.put(`${url}/assign`, { assigned_to })).data.report); told(assigned_to ? "Handler changed" : "Nobody is handling this now"); }
		catch (err) { warned(problem(err)); }
		finally { setBusy(false); }
	};
	const act = async (body, text) => { onSaved((await api.post(`${url}/action`, body)).data.report); told(text); };
	const note = { name: "note", label: "Note for the record", hint: "Only admins see this.", required: "Add a short note about why." };
	const warn = () => setDecision({
		title: `Warn ${report.reported_name}?`, description: "They get a notification with your message.", confirmText: "Send warning", variant: "warning", icon: AlertTriangle,
		fields: [{ name: "warning", label: "What they'll read", required: "Write the warning they'll read.", value: "Someone reported a message you sent on TaskGenie. Please keep chats respectful and all payments inside the app. If this happens again, your account may be restricted." }, note],
		run: (v) => act({ action: "warn", warning_message: v.warning, notes: v.note }, "Warning sent"),
	});
	const suspend = () => setDecision({
		title: `Suspend ${report.reported_name}?`, description: "Customers can't find or book them until you bring them back from the Providers page. Bookings they already have aren't cancelled.", confirmText: "Suspend", icon: Ban, fields: [note],
		run: (v) => act({ action: "suspend", notes: v.note }, `${report.reported_name} is suspended`),
	});
	const dismiss = () => setDecision({
		title: "Dismiss this report?", description: "Use this when no rule was broken. Nobody is notified.", confirmText: "Dismiss", variant: "default", icon: Check, fields: [note],
		run: (v) => act({ action: "dismiss", notes: v.note }, "Report dismissed"),
	});

	return (
		<Sheet id="admin-report" title={reasonLabel(report.reason)} subtitle={<StatusPill report={report} />} onClose={onClose}
			footer={!done && (
				<div className="flex flex-wrap gap-2">
					<Button icon={AlertTriangle} onClick={warn}>Warn</Button>
					{isProvider && !suspended && <Button variant="danger" icon={Ban} onClick={suspend}>Suspend</Button>}
					<Button variant="secondary" onClick={dismiss}>Dismiss</Button>
				</div>
			)}>
			{done && <Quote title="What was done">{[report.action_taken, report.resolution_notes, report.resolved_at && `${report.resolved_by_name ? `By ${report.resolved_by_name}, ` : ""}${when(report.resolved_at, true)}`].filter(Boolean).join("\n")}</Quote>}
			{!done && <Handler item={report} admins={admins} me={me} busy={busy} onAssign={assign} />}
			<Quote title={`What ${report.reporter_name} said`}>{report.details || "They didn't add any details."}</Quote>
			<Facts items={[["Reported", report.reported_name], ["Their email", report.reported_email], ["They are a", isProvider ? `Provider${suspended ? ", suspended" : ""}` : "Customer"], ["Reported by", report.reporter_name], ["Reporter's email", report.reporter_email], ["Booking", shortRef(report.booking_id)], ["Sent", when(report.created_at, true)]]} />
			<section>
				<h3 className="font-bold text-ink">The chat</h3>
				{failed ? <ErrorState className="mt-2" title="The chat didn't load" onRetry={() => setReloadKey((key) => key + 1)} />
					: !chat ? <Skeleton className="mt-2 h-32" />
						: !chat.messages.length ? <p className="mt-1.5 text-[15px] text-ink-2">There are no messages in this chat.</p>
							: <ul className="mt-2 space-y-2.5">{chat.messages.map((m) => <Message key={m.id} message={m} theirs={m.sender_id === report.reported_user_id} flagged={Boolean(report.message_id) && String(m.id) === String(report.message_id)} />)}</ul>}
			</section>
			<DecisionDialog decision={decision} onClose={() => setDecision(null)} />
		</Sheet>
	);
}

function Message({ message: m, theirs, flagged }) {
	return (
		<li className={`rounded-2xl px-4 py-3 ${theirs ? "mr-6" : "ml-6"} ${flagged ? "border-2 border-rust bg-rust-tint" : theirs ? "bg-mist" : "bg-genie-tint"}`}>
			{flagged && <p className="mb-1 text-sm font-bold text-rust">The reported message</p>}
			<p className="flex justify-between gap-3 text-sm text-ink-2"><span className="font-bold text-ink">{m.sender_name}</span>{when(m.created_at, true)}</p>
			<p className="mt-1 whitespace-pre-wrap text-[15px] text-ink [overflow-wrap:anywhere]">{m.body || "(no text)"}</p>
		</li>
	);
}
