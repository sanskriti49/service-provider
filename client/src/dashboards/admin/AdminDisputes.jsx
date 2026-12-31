import { useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { Check, Scale, Undo2, X } from "lucide-react";
import api from "../../api/axiosInstance";
import Sheet from "../../ui/Sheet";
import { Button, PageHeader, Pill } from "../../ui/kit";
import { formatINR, formatTime, relativeDay, shortRef } from "../../utils/format";
import { statusMeta } from "../../utils/bookingStatus";
import { refuse, told, useAdminList, useOpenItem, when } from "./adminHooks";
import { Choices, DecisionDialog, Facts, ListBody, Pager, Quote, Row } from "./adminKit";

const DEFAULTS = { status: "active" };
const STATUS = { opened: ["Needs a decision", "lamp"], reviewing: ["With the bank", "sea"], resolved: ["Settled", "leaf"], rejected: ["Turned down", "muted"] };
const PAYMENT = { pending: "Not paid", failed: "Payment failed", paid: "Paid", disputed: "Paid, now disputed", refund_pending: "Refund on its way", refund_failed: "Refund failed", partially_refunded: "Partly refunded", refunded: "Refunded", chargeback_lost: "Taken back by the bank" };
const StatusPill = ({ dispute }) => { const [label, tone] = STATUS[dispute.status] || STATUS.opened; return <Pill tone={tone}>{label}</Pill>; };
// Bank disputes keep the payment gateway's raw record in `details`, which means nothing to a person.
const readable = (details) => (details && !/^\s*[{[]/.test(details) ? details : "");
const title = (d) => (d.gateway_dispute_id || d.status === "reviewing" ? "Payment challenged with the bank" : d.reason);

export default function AdminDisputes() {
	const { refresh } = useOutletContext();
	const list = useAdminList("/api/admin/disputes", DEFAULTS);
	const { filters, change, page } = list;
	const items = useMemo(() => list.data?.data || [], [list.data]);
	const [open, setOpen] = useOpenItem(items, "dispute_id");
	const [decision, setDecision] = useState(null);

	const settle = async (dispute, body, message) => {
		await api.put(`/api/admin/disputes/${dispute.dispute_id}/resolve`, body);
		setOpen((current) => (current?.dispute_id === dispute.dispute_id ? { ...current, status: body.status, refund_amount: Number(body.refund_amount || 0), resolution_notes: body.resolution_notes, resolved_at: new Date().toISOString() } : current));
		told(message);
		list.reload();
		refresh();
	};
	const note = { name: "note", label: "Note for the record", hint: "Only admins see this.", required: "Add a short note about why." };
	const ask = {
		refund: (d) => setDecision({
			title: "Refund the customer?", confirmText: "Refund", variant: "warning", icon: Undo2,
			description: `The money goes back to the way they paid.${["completed", "cancelled", "expired", "no_show"].includes(d.booking_status) ? "" : " This also cancels the booking."}`,
			fields: [{ name: "amount", label: "Amount in rupees", hint: `They paid ${formatINR(d.booking_price)}.`, value: String(d.booking_price ?? ""), required: "Enter how much to refund.", input: { inputMode: "decimal" } }, note],
			run: (v) => {
				if (!/^\d+(\.\d{1,2})?$/.test(v.amount) || !(Number(v.amount) > 0) || Number(v.amount) > Number(d.booking_price)) throw refuse(`Enter an amount up to ${formatINR(d.booking_price)}.`);
				return settle(d, { status: "resolved", refund_amount: v.amount, resolution_notes: v.note }, "Refund started");
			},
		}),
		settle: (d) => setDecision({
			title: "Settle without a refund?", description: "Use this when the problem was put right another way.", confirmText: "Settle", variant: "default", icon: Check, fields: [note],
			run: (v) => settle(d, { status: "resolved", refund_amount: 0, resolution_notes: v.note }, "Dispute settled"),
		}),
		reject: (d) => setDecision({
			title: "Turn down this dispute?", description: "Use this when the complaint doesn't hold up. No money is returned.", confirmText: "Turn down", icon: X, fields: [note],
			run: (v) => settle(d, { status: "rejected", refund_amount: 0, resolution_notes: v.note }, "Dispute turned down"),
		}),
	};

	return (
		<div className="space-y-6">
			<PageHeader title="Disputes">Bookings and payments a customer has challenged. Decide what's fair, with a refund if it's due.</PageHeader>
			<Choices label="Show" value={filters.status} onChange={(status) => change({ status })} options={[["active", "Open"], ["resolved", "Settled"], ["rejected", "Turned down"], ["all", "All"]]} />
			<ListBody list={list} items={items} scene="done" empty="No open disputes" emptyText="Nothing is waiting for a decision."
				filtered={filters.status !== "active"} onClear={() => change(DEFAULTS)}>
				{items.map((d) => (
					<Row key={d.dispute_id} onOpen={() => setOpen(d)} title={title(d)} pills={<StatusPill dispute={d} />}
						lead={<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-genie-tint text-genie"><Scale size={20} aria-hidden="true" /></span>}
						meta={`${d.customer_name} with ${d.provider_name}${d.service_name ? `, ${d.service_name}` : ""}`} side={<><span className="font-bold text-ink">{formatINR(d.booking_price)}</span><br />{when(d.created_at)}</>} />
				))}
			</ListBody>
			<Pager page={page} pages={list.data?.meta?.total_pages} loading={list.loading} onPage={(next) => change({ page: next })} />
			<AnimatePresence>{open && <DisputeSheet key="dispute" dispute={open} ask={ask} onClose={() => setOpen(null)} />}</AnimatePresence>
			<DecisionDialog decision={decision} onClose={() => setDecision(null)} />
		</div>
	);
}

function DisputeSheet({ dispute: d, ask, onClose }) {
	const decided = ["resolved", "rejected"].includes(d.status);
	const refundable = d.payment_method === "online" && ["paid", "partially_refunded"].includes(d.payment_status);
	return (
		<Sheet id="admin-dispute" title={title(d)} subtitle={<StatusPill dispute={d} />} onClose={onClose}
			footer={d.status === "opened" && (
				<div className="flex flex-wrap gap-2">
					{refundable && <Button icon={Undo2} onClick={() => ask.refund(d)}>Refund</Button>}
					<Button variant={refundable ? "secondary" : "primary"} onClick={() => ask.settle(d)}>Settle without refund</Button>
					<Button variant="danger" onClick={() => ask.reject(d)}>Turn down</Button>
				</div>
			)}>
			{d.status === "reviewing" && <p className="rounded-2xl bg-sea-tint px-4 py-3 text-[15px] text-ink">The customer asked their bank to take this payment back. Send your evidence from the Razorpay dashboard. This page updates by itself once the bank decides.</p>}
			{readable(d.details) && <Quote title="What they said">{d.details}</Quote>}
			{d.status === "opened" && !refundable && <p className="rounded-2xl bg-mist px-4 py-3 text-[15px] text-ink-2">{d.payment_method === "online" ? "There's no payment here that can be refunded." : "This job was paid in cash, so a refund can't be sent from here."}</p>}
			{decided && <Quote title="Decision">{[d.refund_amount > 0 && `Refunded ${formatINR(d.refund_amount)}.`, d.resolution_notes || "No note was kept.", d.resolved_at && `Decided ${when(d.resolved_at)}.`].filter(Boolean).join("\n")}</Quote>}
			<section><h3 className="mb-1.5 font-bold text-ink">Booking</h3><Facts items={[["Booking", shortRef(d.booking_id)], ["Service", d.service_name], ["When", [relativeDay(d.booking_date), formatTime(d.start_time)].filter(Boolean).join(", ")], ["Status", statusMeta(d.booking_status).label], ["Price", formatINR(d.booking_price)], ["Payment", d.payment_method === "online" ? PAYMENT[d.payment_status] || d.payment_status : "Cash"]]} /></section>
			<section><h3 className="mb-1.5 font-bold text-ink">Customer</h3><Facts items={[["Name", d.customer_name], ["Email", d.customer_email], ["Phone", d.customer_phone]]} /></section>
			<section><h3 className="mb-1.5 font-bold text-ink">Provider</h3><Facts items={[["Name", d.provider_name], ["Email", d.provider_email], ["Phone", d.provider_phone]]} /></section>
		</Sheet>
	);
}
