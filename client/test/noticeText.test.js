import test from "node:test";
import assert from "node:assert/strict";
import { noticeText } from "../src/utils/noticeText.js";

test("server status codes become plain sentences", () => {
	assert.deepEqual(noticeText({ title: "Booking updated", message: "Booking status: confirmed." }), { title: "Booking confirmed", message: "Your time is set." });
	assert.equal(noticeText({ message: "Booking status: cancelled. Refund awaits gateway confirmation." }).message, "Your refund is on its way.");
});

test("emoji are dropped but digits, symbols and unknown text survive", () => {
	assert.deepEqual(noticeText({ title: "🎫 Support Ticket #TKT-12", message: "Paid ₹430 for 2 rooms" }), { title: "Support Ticket #TKT-12", message: "Paid ₹430 for 2 rooms" });
	assert.equal(noticeText({ title: "Booking updated", message: "Booking status: paused." }).message, "Booking status: paused.");
	assert.deepEqual(noticeText(), { title: "Update", message: "" });
});
