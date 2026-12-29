const PICTOGRAPHS = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;
const STATUS_LINES = {
	pending: ["Booking requested", "Waiting for the provider to reply."],
	confirmed: ["Booking confirmed", "Your time is set."],
	in_progress: ["Job started", "Work is under way."],
	completed: ["Job finished", "The job is marked as done."],
	cancelled: ["Booking cancelled", "This booking won't go ahead."],
	no_show: ["Marked as a no-show", "Open the booking if that's wrong."],
	expired: ["Request expired", "There was no reply in time."],
};

/** Server notifications in the app's own words: no emoji, no raw status codes. */
export function noticeText({ title = "", message = "" } = {}) {
	const clean = (text) => String(text ?? "").replace(PICTOGRAPHS, "").replace(/\s+/g, " ").trim();
	const status = /^Booking status: (\w+)\.\s*(.*)$/.exec(clean(message));
	if (status && STATUS_LINES[status[1]]) {
		const [heading, line] = STATUS_LINES[status[1]];
		return { title: heading, message: status[2] ? "Your refund is on its way." : line };
	}
	return { title: clean(title) || "Update", message: clean(message).replace("Recovery & Refunds in My Bookings", "Payments & refunds in My bookings") };
}
