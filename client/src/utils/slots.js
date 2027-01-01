import { bookingStart } from "./format.js";
import { indiaDate } from "./serviceLocation.js";

/** Morning, afternoon and evening, by the hour a slot starts. */
export const PERIODS = [
	{ key: "morning", label: "Morning", test: (h) => h < 12 },
	{ key: "afternoon", label: "Afternoon", test: (h) => h >= 12 && h < 17 },
	{ key: "evening", label: "Evening", test: (h) => h >= 17 },
];

export const groupByPeriod = (slots) => PERIODS
	.map((period) => ({ ...period, slots: slots.filter((slot) => period.test(Number(slot.start.slice(0, 2)))) }))
	.filter((period) => period.slots.length);

function parts12(time) {
	const match = /^(\d{1,2})(?::(\d{2}))?/.exec(String(time || ""));
	if (!match) return null;
	const hour = Number(match[1]);
	return { time: `${hour % 12 || 12}:${match[2] || "00"}`, suffix: hour >= 12 ? "PM" : "AM" };
}

/** "9:00 – 11:00 AM", or "11:00 AM – 1:00 PM" across noon. Built by hand so every browser agrees. */
export function formatRange(start, end) {
	const a = parts12(start), b = parts12(end);
	if (!a && !b) return "";
	if (!a || !b) return `${(a || b).time} ${(a || b).suffix}`;
	return a.suffix === b.suffix ? `${a.time} – ${b.time} ${b.suffix}` : `${a.time} ${a.suffix} – ${b.time} ${b.suffix}`;
}

/** What a day button shows: its number, and Today, Tomorrow or the weekday above it. */
export function dayParts(date, now = new Date()) {
	const [y, m, d] = String(date).slice(0, 10).split("-").map(Number);
	const at = new Date(y, m - 1, d);
	const weekday = at.toLocaleDateString("en-US", { weekday: "short" });
	return {
		day: d, weekday, month: at.toLocaleDateString("en-US", { month: "short" }),
		full: at.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }),
		tag: date === indiaDate(now) ? "Today" : date === indiaDate(now, 1) ? "Tomorrow" : weekday,
	};
}

const TWO_HOURS = 2 * 60 * 60 * 1000;
export const MAX_MOVES = 2;
/** Whether to offer "Change time". The server decides; this only hides a button that can't work. */
export function canChangeTime(booking, now = Date.now()) {
	if (!["pending", "booked", "confirmed"].includes(booking?.status) || (booking.reschedule_count || 0) >= MAX_MOVES) return false;
	if (booking.payment_method === "online" && booking.payment_status !== "paid") return false;
	const start = bookingStart(booking);
	return Boolean(start) && start.getTime() - now > (booking.status === "pending" ? 0 : TWO_HOURS);
}
