import { test } from "node:test";
import assert from "node:assert/strict";
import { timelineLines } from "../src/utils/bookingTimeline.js";

test("booking events read as plain sentences, and unknown ones are left out", () => {
	const at = "2026-12-30T10:00:00Z";
	const labels = timelineLines([
		{ kind: "created", to_value: "pending", actor: "customer", created_at: at },
		{ kind: "status", to_value: "booked", actor: "system", created_at: at },
		{ kind: "payment", to_value: "paid", actor: "system", created_at: at },
		{ kind: "status", to_value: "cancelled", actor: "provider", created_at: at },
		{ kind: "status", to_value: "something_new", actor: "system", created_at: at },
		{ kind: "payment", to_value: "refund_pending", actor: "system", created_at: at },
	]).map((line) => line.label);
	assert.deepEqual(labels, ["Booking requested", "Booking confirmed", "Payment received", "Cancelled by the provider", "Refund started"]);
	assert.deepEqual(timelineLines(), []);
});

test("moving a booking shows where it moved to", () => {
	const line = (to_value) => timelineLines([{ kind: "rescheduled", from_value: "2027-01-08 10:00", to_value, actor: "customer", created_at: "2027-01-01T10:00:00Z" }])[0].label;
	assert.equal(line("2027-01-09 14:00"), "Moved to Sat, 9 Jan, 2:00 PM");
	assert.equal(line(null), "Moved to another time");
});
