import { test } from "node:test";
import assert from "node:assert/strict";
import { canChangeTime, dayParts, formatRange, groupByPeriod } from "../src/utils/slots.js";
import { bookingIcs } from "../src/utils/calendar.js";

const now = new Date("2027-01-05T06:30:00Z"); // noon in India
const booking = { booking_id: "b1", status: "confirmed", payment_method: "cod", date: "2027-01-08", start_time: "14:00:00", end_time: "16:00:00" };

test("slots are grouped by part of day and read as a range", () => {
	const slots = ["08:00", "11:59", "12:00", "17:00"].map((start) => ({ start }));
	assert.deepEqual(groupByPeriod(slots).map((g) => [g.key, g.slots.length]), [["morning", 2], ["afternoon", 1], ["evening", 1]]);
	assert.deepEqual(groupByPeriod([{ start: "09:00" }]).map((g) => g.key), ["morning"]);
	assert.equal(formatRange("09:00", "11:00:00"), "9:00 – 11:00 AM");
	assert.equal(formatRange("11:00", "13:00"), "11:00 AM – 1:00 PM");
	assert.equal(formatRange("00:30", ""), "12:30 AM");
});

test("day names follow the day in India, whatever the browser's zone", () => {
	const late = new Date("2027-01-05T19:00:00Z"); // already the 6th in India
	assert.deepEqual(["2027-01-06", "2027-01-07", "2027-01-08"].map((day) => dayParts(day, late).tag), ["Today", "Tomorrow", "Fri"]);
});

test("changing the time is offered only when it can work", () => {
	const can = (changes) => canChangeTime({ ...booking, ...changes }, now.getTime());
	assert.equal(can({}), true);
	assert.equal(can({ reschedule_count: 1 }), true);
	assert.equal(can({ reschedule_count: 2 }), false);
	assert.equal(can({ date: "2027-01-05" }), false, "under two hours away");
	assert.equal(can({ date: "2027-01-05", start_time: "13:00", status: "pending" }), true, "a request can move until it starts");
	assert.equal(can({ date: "2027-01-05", start_time: "11:00", status: "pending" }), false);
	assert.equal(can({ payment_method: "online", payment_status: "paid" }), true);
	assert.equal(can({ payment_method: "online", payment_status: "disputed" }), false);
	for (const status of ["in_progress", "completed", "cancelled", "expired", "no_show"]) assert.equal(can({ status }), false, status);
});

test("the calendar entry is an exact instant, and updates itself when the booking moves", () => {
	const ics = bookingIcs({ ...booking, service_name: "Cleaning; deep", provider_name: "Ravi" }, { address: "4B, Lake Road\nPune", now });
	for (const line of ["UID:booking-b1@bookings", "SEQUENCE:0", "DTSTAMP:20270105T063000Z", "DTSTART:20270108T083000Z", "DTEND:20270108T103000Z", "SUMMARY:Cleaning\\; deep with Ravi", "LOCATION:4B\\, Lake Road\\nPune"]) {
		assert.ok(ics.split("\r\n").includes(line), `${line}\n${ics}`);
	}
	const moved = bookingIcs({ ...booking, date: "2027-01-09", reschedule_count: 1 }, { now });
	assert.match(moved, /UID:booking-b1@bookings\r\nSEQUENCE:1/);
	assert.match(bookingIcs({ ...booking, end_time: null }, { now }), /DTEND:20270108T093000Z/);
	assert.equal(bookingIcs({ booking_id: "b1" }), null);
});
