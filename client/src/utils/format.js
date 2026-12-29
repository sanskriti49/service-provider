const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrPaise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

/** ₹1,240 for whole rupees, ₹1,240.50 when there are paise. */
export function formatINR(value) {
	const amount = Number(value);
	if (value === null || value === undefined || Number.isNaN(amount)) return "–";
	return Number.isInteger(amount) ? inr.format(amount) : inrPaise.format(amount);
}

const UNIT_SUFFIX = {
	fixed: "per job",
	"starts at": "and up",
	package: "package",
	visiting: "visit charge",
};
/** Reads after a price: "₹430 per job", "₹349 per hr". */
export const unitSuffix = (unit) => (unit ? UNIT_SUFFIX[unit] || unit : "per job");

/**
 * A booking's calendar day as YYYY-MM-DD. The API may send a bare date or a
 * timestamp for midnight in the server's zone; both land on the right day in India.
 */
export function bookingDay(date) {
	if (!date) return null;
	if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
	const parsed = new Date(date);
	return Number.isNaN(parsed.getTime()) ? null : parsed.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** The instant a booking starts. Services run on India time wherever the browser is. */
export function bookingStart(booking) {
	const day = bookingDay(booking?.date);
	if (!day) return null;
	const time = String(booking.start_time || "00:00").slice(0, 5);
	const at = new Date(`${day}T${time}:00+05:30`);
	return Number.isNaN(at.getTime()) ? null : at;
}

/** "11:00:00" becomes "11:00 AM". */
export function formatTime(time) {
	const match = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
	if (!match) return "";
	const hour = Number(match[1]);
	return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

const toLocalDay = (day) => {
	const [y, m, d] = day.split("-").map(Number);
	return new Date(y, m - 1, d);
};

export function formatDay(date, options = { weekday: "short", day: "numeric", month: "short" }) {
	const day = bookingDay(date);
	return day ? toLocalDay(day).toLocaleDateString("en-IN", options) : "";
}

/** Today, Tomorrow, or "Fri, 2 Jan". */
export function relativeDay(date) {
	const day = bookingDay(date);
	if (!day) return "Date to be set";
	const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
	const diff = Math.round((toLocalDay(day) - toLocalDay(today)) / 86400000);
	if (diff === 0) return "Today";
	if (diff === 1) return "Tomorrow";
	if (diff === -1) return "Yesterday";
	return formatDay(day);
}

export const shortRef = (id) => (id ? `#${String(id).slice(0, 8).toUpperCase()}` : "");
