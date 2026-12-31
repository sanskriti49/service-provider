import { useCallback, useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { Check, Lock, RotateCcw, Send } from "lucide-react";
import api from "../../api/axiosInstance";
import Sheet from "../../ui/Sheet";
import { FormError } from "../../ui/AuthForm";
import { Avatar, Button, ErrorState, PageHeader, Pill, Skeleton } from "../../ui/kit";
import { problem, told, useAdminList, useOpenItem, warned, when } from "./adminHooks";
import { Choices, DecisionDialog, Facts, Handler, ListBody, Pager, Quote, Row, SearchBox, Select, TextArea } from "./adminKit";

const DEFAULTS = { status: "all", category: "all", assigned_to: "all", search: "" };
const STATUS = { open: ["New", "lamp"], in_progress: ["In progress", "sea"], resolved: ["Resolved", "leaf"], closed: ["Closed", "muted"] };
const TOPICS = { kyc: "ID check", payout: "Earnings and payments", booking_dispute: "Booking dispute", service_catalog: "Services and hours", technical: "App problem", booking: "Bookings", refund: "Payments and refunds", provider_dispute: "Service quality or no-show", account: "Account and sign-in", safety: "Safety", general: "General", other: "Something else" };
const StatusPill = ({ ticket }) => { const [label, tone] = STATUS[ticket.status] || STATUS.open; return <Pill tone={tone}>{label}</Pill>; };
const urgent = (ticket) => ["urgent", "high"].includes(ticket.priority);

export default function AdminSupport() {
	const { admins, me, refresh } = useOutletContext();
	const list = useAdminList("/api/admin/support/tickets", DEFAULTS);
	const { filters, change, page } = list;
	const items = useMemo(() => list.data?.tickets || [], [list.data]);
	const counts = list.data?.counts || {};
	const [open, setOpen] = useOpenItem(items, "id");
	const saved = useCallback((ticket) => {
		setOpen((current) => (current?.id === ticket.id ? { ...current, ...ticket } : current));
		list.reload();
		refresh();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [list.reload, refresh]);

	return (
		<div className="space-y-6">
			<PageHeader title="Support">Questions from customers and providers. New and urgent ones come first.</PageHeader>
			<SearchBox label="Search tickets" placeholder="Name, email, ticket number or words in the message" value={filters.search} onChange={(search) => change({ search })} />
			<Choices label="Show" value={filters.status} onChange={(status) => change({ status })} options={[["all", "All"], ["open", "New", counts.open], ["in_progress", "In progress", counts.in_progress], ["resolved", "Resolved"], ["closed", "Closed"]]} />
			<div className="grid grid-cols-2 gap-3">
				<Select label="Handled by" hideLabel value={filters.assigned_to} onChange={(assigned_to) => change({ assigned_to })} options={[["all", "Any handler"], ["me", "Mine"], ["unassigned", "Not taken yet"], ...admins.filter((a) => a.id !== me).map((a) => [a.id, a.name || a.email])]} />
				<Select label="Topic" hideLabel value={filters.category} onChange={(category) => change({ category })} options={[["all", "Any topic"], ...Object.entries(TOPICS)]} />
			</div>
			<ListBody list={list} items={items} scene="support" empty="No support tickets" emptyText="Messages sent from the Help page land here."
				filtered={Object.keys(DEFAULTS).some((key) => filters[key] !== DEFAULTS[key])} onClear={() => change(DEFAULTS)}>
				{items.map((t) => (
					<Row key={t.id} onOpen={() => setOpen(t)} title={t.subject} lead={<Avatar name={t.name} />}
						pills={<><StatusPill ticket={t} />{urgent(t) && <Pill tone="rust">Urgent</Pill>}</>}
						meta={[t.name, TOPICS[t.category] || t.category, t.assigned_to_name && `handled by ${t.assigned_to_name}`].filter(Boolean).join(" · ")} side={<>#{t.ticket_number}<br />{when(t.created_at)}</>} />
				))}
			</ListBody>
			<Pager page={page} pages={list.data?.pagination?.pages} loading={list.loading} onPage={(next) => change({ page: next })} />
			<AnimatePresence>{open && <TicketSheet key={open.id} ticket={open} admins={admins} me={me} onSaved={saved} onClose={() => setOpen(null)} />}</AnimatePresence>
		</div>
	);
}

function TicketSheet({ ticket, admins, me, onSaved, onClose }) {
	const [replies, setReplies] = useState(null);
	const [failed, setFailed] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [kind, setKind] = useState("reply");
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [decision, setDecision] = useState(null);
	const done = ["resolved", "closed"].includes(ticket.status);
	const url = `/api/admin/support/tickets/${ticket.id}`;

	useEffect(() => {
		const controller = new AbortController();
		setFailed(false);
		api.get(url, { signal: controller.signal })
			.then(({ data }) => setReplies(data.replies || []))
			.catch(() => { if (!controller.signal.aborted) setFailed(true); });
		return () => controller.abort();
	}, [url, reloadKey]);

	const finish = (changed, text) => { onSaved(changed); setReloadKey((key) => key + 1); told(text); };
	const assign = async (assigned_to) => {
		setBusy(true);
		try { finish((await api.put(`${url}/assign`, { assigned_to })).data.ticket, assigned_to ? "Handler changed" : "Nobody is handling this now"); }
		catch (err) { warned(problem(err)); }
		finally { setBusy(false); }
	};
	const send = async (event) => {
		event.preventDefault();
		if (busy) return;
		if (!message.trim()) { setError(kind === "reply" ? "Write a reply first." : "Write a note first."); return; }
		setBusy(true);
		setError("");
		const reply = kind === "reply";
		try {
			// Answering a new ticket means someone is on it.
			const { data } = await api.post(`${url}/replies`, { message: message.trim(), is_internal: !reply, ...(reply && ticket.status === "open" && { status: "in_progress" }) });
			setMessage("");
			finish(data.ticket, reply ? "Reply sent" : "Note saved");
		} catch (err) { setError(problem(err)); }
		finally { setBusy(false); }
	};
	const setStatus = async (status, resolution_notes, text) => finish((await api.put(`${url}/resolve`, { status, resolution_notes })).data.ticket, text);
	const resolve = () => setDecision({
		title: "Mark as resolved?", description: ticket.user_id ? `${ticket.name} gets a notification.` : "You can open it again later.", confirmText: "Mark resolved", variant: "default", icon: Check,
		fields: [{ name: "note", label: "What was done? (optional)", hint: ticket.user_id ? "This is included in the notification." : undefined }],
		run: (v) => setStatus("resolved", v.note, "Ticket resolved"),
	});
	const reopen = () => setDecision({ title: "Open this ticket again?", description: "It goes back into the new tickets.", confirmText: "Open again", variant: "default", icon: RotateCcw, run: () => setStatus("open", "", "Ticket opened again") });

	return (
		<Sheet id="admin-ticket" title={ticket.subject} onClose={onClose}
			subtitle={<span className="flex flex-wrap items-center gap-2"><StatusPill ticket={ticket} />{urgent(ticket) && <Pill tone="rust">Urgent</Pill>}<span>#{ticket.ticket_number}</span></span>}
			footer={done
				? <div className="flex items-center justify-between gap-3"><p className="text-[15px] text-ink-2">This ticket is {ticket.status}.</p><Button variant="secondary" icon={RotateCcw} onClick={reopen}>Open again</Button></div>
				: <Button variant="leaf" icon={Check} disabled={busy} onClick={resolve}>Mark resolved</Button>}>
			<Quote title={`${ticket.name} wrote`}>{ticket.message}</Quote>
			{ticket.resolution_notes && done && <Quote title="What was done">{ticket.resolution_notes}</Quote>}
			<section>
				<h3 className="font-bold text-ink">Replies and notes</h3>
				{failed ? <ErrorState className="mt-2" title="The replies didn't load" onRetry={() => setReloadKey((key) => key + 1)} />
					: !replies ? <Skeleton className="mt-2 h-24" />
						: !replies.length ? <p className="mt-1.5 text-[15px] text-ink-2">Nothing yet.</p>
							: <ul className="mt-2 space-y-2.5">{replies.map((r) => <Reply key={r.id} reply={r} />)}</ul>}
			</section>
			{!done && (
				<form onSubmit={send} className="space-y-3">
					<Choices label="Send as" value={kind} onChange={(next) => { setKind(next); setError(""); }} options={[["reply", "Reply"], ["note", "Private note"]]} />
					<TextArea label={kind === "reply" ? `Reply to ${ticket.name}` : "Note for other admins"} hint={kind === "reply" ? (ticket.user_id ? "They get a notification." : "They'll see it when they open their ticket link.") : "The customer never sees this."} value={message} maxLength={5000} onChange={(event) => setMessage(event.target.value)} />
					<FormError>{error}</FormError>
					<Button type="submit" icon={kind === "reply" ? Send : Lock} loading={busy}>{kind === "reply" ? "Send reply" : "Save note"}</Button>
				</form>
			)}
			<Handler item={ticket} admins={admins} me={me} busy={busy} onAssign={assign} />
			<Facts items={[["Email", ticket.email], ["They are a", ticket.role === "provider" ? "Provider" : ticket.user_id ? "Customer" : "Guest"], ["Topic", TOPICS[ticket.category] || ticket.category], ["Sent", when(ticket.created_at, true)]]} />
			<DecisionDialog decision={decision} onClose={() => setDecision(null)} />
		</Sheet>
	);
}

function Reply({ reply: r }) {
	const staff = r.sender_role === "admin";
	const look = r.is_internal ? "border border-dashed border-line-2 bg-lamp-tint" : staff ? "ml-6 bg-genie-tint" : "mr-6 bg-mist";
	return (
		<li className={`rounded-2xl px-4 py-3 ${look}`}>
			<p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-2">{r.is_internal && <Lock size={13} aria-hidden="true" />}<span className="font-bold text-ink">{r.sender_name}</span>{r.is_internal ? "private note" : staff ? "support" : ""}<span className="ml-auto">{when(r.created_at, true)}</span></p>
			<p className="mt-1 whitespace-pre-wrap text-[15px] text-ink [overflow-wrap:anywhere]">{r.message}</p>
		</li>
	);
}
