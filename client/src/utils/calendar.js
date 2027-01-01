import { bookingDay, bookingStart } from "./format.js";

const utc = (date) => `${date.toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;
const escape = (text) => String(text).replace(/([,;\\])/g, "\\$1").replace(/\r?\n/g, "\\n");
const HOUR = 60 * 60 * 1000;

/**
 * A calendar file for one booking. Times are exact instants, so a phone set to another
 * time zone still shows the right moment. The UID stays the same after a booking moves, and
 * the sequence goes up, so importing it again updates the old entry instead of adding one.
 */
export function bookingIcs(booking, { address = booking.address, now = new Date() } = {}) {
	const start = bookingStart(booking);
	if (!start) return null;
	const ends = booking.end_time && bookingStart({ date: bookingDay(booking.date), start_time: booking.end_time });
	const end = ends > start ? ends : new Date(start.getTime() + HOUR);
	const title = [booking.service_name || "Service booking", booking.provider_name && `with ${booking.provider_name}`].filter(Boolean).join(" ");
	return [
		"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TaskGenie//Bookings//EN", "BEGIN:VEVENT",
		`UID:booking-${booking.booking_id}@bookings`, `SEQUENCE:${booking.reschedule_count || 0}`, `DTSTAMP:${utc(now)}`,
		`DTSTART:${utc(start)}`, `DTEND:${utc(end)}`, `SUMMARY:${escape(title)}`, ...(address ? [`LOCATION:${escape(address)}`] : []),
		"BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT1H", `DESCRIPTION:${escape(title)}`, "END:VALARM",
		"END:VEVENT", "END:VCALENDAR", "",
	].join("\r\n");
}

export function downloadBookingIcs(booking, options) {
	const ics = bookingIcs(booking, options);
	if (!ics) return;
	const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `taskgenie-${bookingDay(booking.date)}.ics`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}
