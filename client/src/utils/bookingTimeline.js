import { formatDay, formatTime } from "./format.js";

const BY = { customer: "by the customer", provider: "by the provider", admin: "by TaskGenie support" };

const STATUS = {
	pending: () => "Time held again",
	booked: (actor) => (actor === "provider" ? "Accepted by the provider" : "Booking confirmed"),
	confirmed: () => "Accepted by the provider",
	in_progress: () => "Job started",
	completed: () => "Job finished",
	cancelled: (actor) => ["Cancelled", BY[actor]].filter(Boolean).join(" "),
	expired: () => "Request lapsed",
	no_show: (actor) => ["Marked as a no-show", BY[actor]].filter(Boolean).join(" "),
};
const PAYMENT = {
	paid: "Payment received",
	refund_pending: "Refund started",
	partially_refunded: "Part of the payment refunded",
	refunded: "Refund complete",
	refund_failed: "Refund needs attention",
	disputed: "Payment disputed",
	chargeback_lost: "Payment returned by the bank",
};

/** "2027-01-09 14:00" becomes "Moved to Sat, 9 Jan, 2:00 PM". */
function moved(value) {
	const [date, time] = String(value || "").split(" ");
	const day = formatDay(date), at = formatTime(time);
	return day && at ? `Moved to ${day}, ${at}` : "Moved to another time";
}

/** Turns recorded booking events into lines a person can read. Unknown ones are left out, not guessed. */
export function timelineLines(events = []) {
	return events.map(({ kind, to_value: value, actor, created_at: at }) => ({
		at, tone: kind === "payment" ? "payment" : "status",
		label: kind === "created" ? "Booking requested" : kind === "rescheduled" ? moved(value) : kind === "payment" ? PAYMENT[value] : STATUS[value]?.(actor),
	})).filter((line) => line.label);
}
