import { bookingStart } from "./format.js";

// A confirmed booking that never started reads as overdue for this long, then as lapsed.
const OVERDUE_WINDOW_MS = 15 * 60 * 60 * 1000;

export const ACTIVE_STATUSES = ["pending", "booked", "confirmed", "in_progress"];

const STATUS = {
	pending: { label: "Awaiting reply", provider: "New request", tone: "lamp" },
	confirmed: { label: "Confirmed", tone: "genie" },
	overdue: { label: "Start time passed", provider: "Not started yet", tone: "lamp" },
	in_progress: { label: "In progress", tone: "sea" },
	completed: { label: "Completed", tone: "leaf" },
	cancelled: { label: "Cancelled", tone: "rust" },
	no_show: { label: "No-show", tone: "rust" },
	expired: { label: "Lapsed", tone: "muted" },
};

/** Stored status plus the clock: confirmed bookings go overdue, then lapse. */
export function displayStatus(booking, now = Date.now()) {
	const raw = String(booking?.status || "pending").toLowerCase();
	const status = raw === "booked" ? "confirmed" : raw;
	if (status !== "confirmed") return STATUS[status] ? status : "pending";
	const start = bookingStart(booking);
	if (!start || now <= start.getTime()) return "confirmed";
	return now - start.getTime() < OVERDUE_WINDOW_MS ? "overdue" : "expired";
}

export function statusMeta(status, audience = "customer") {
	const meta = STATUS[status] || STATUS.pending;
	return { label: (audience === "provider" && meta.provider) || meta.label, tone: meta.tone };
}

export const BOOKING_STEPS = ["Requested", "Confirmed", "In progress", "Done"];
/** Position in BOOKING_STEPS, or -1 for bookings that ended early. */
export function bookingStep(status) {
	if (status === "completed") return 3;
	if (status === "in_progress") return 2;
	if (["booked", "confirmed", "overdue"].includes(status)) return 1;
	return status === "pending" ? 0 : -1;
}

/**
 * The one code the customer should be holding right now. Arrival starts the job,
 * completion ends it, and they are never shown together so the wrong one isn't read out.
 */
export function activeCode(booking) {
	if (["booked", "confirmed"].includes(booking?.status) && booking.otp) {
		return { kind: "arrival", label: "Arrival code", code: booking.otp, hint: "Read it out when your provider reaches you." };
	}
	if (booking?.status === "in_progress" && booking.completion_otp) {
		return { kind: "completion", label: "Completion code", code: booking.completion_otp, hint: "Read it out only once the work is done." };
	}
	return null;
}
