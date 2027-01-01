import { Copy, KeyRound, Mail, MapPin } from "lucide-react";
import { toast } from "sonner";
import ChatButton from "../../chat/ChatButton";
import BookingTimeline from "../../ui/BookingTimeline";
import CustomerNote from "../../ui/CustomerNote";
import Sheet from "../../ui/Sheet";
import { Avatar, BookingTrack, Button, Slip, StatusPill } from "../../ui/kit";
import { bookingStart, formatDay, formatINR, formatTime, shortRef } from "../../utils/format";
import { estimateFee, estimateNet, PLATFORM_FEE_LABEL } from "../../utils/platform";
import { mapLink, nextStep } from "./JobSlip";

const TWO_HOURS = 2 * 60 * 60 * 1000;

export default function BookingDetailsSheet({ booking, onClose, onAccept, onDecline, onEnterCode, busy }) {
	const step = nextStep(booking);
	const start = bookingStart(booking);
	const confirmed = ["booked", "confirmed"].includes(booking.status);
	const canCancel = start && start.getTime() - Date.now() >= TWO_HOURS;
	const refund = booking.payment_status?.includes("refund");
	const copyId = () => navigator.clipboard.writeText(booking.booking_id).then(() => toast.success("Booking ID copied"), () => toast.error("Couldn't copy the ID"));

	return (
		<Sheet id="booking-details-sheet" title={booking.service_name || "Booking"} onClose={onClose}
			subtitle={<button type="button" onClick={copyId} aria-label="Copy booking ID" className="inline-flex items-center gap-1.5 hover:text-genie">Booking {shortRef(booking.booking_id)}<Copy size={12} aria-hidden="true" /></button>}
			footer={step && (step.kind === "answer"
				? <div className="grid grid-cols-2 gap-2"><Button variant="danger" disabled={busy} onClick={() => onDecline(booking)}>Decline</Button><Button loading={busy} onClick={() => onAccept(booking)}>Accept</Button></div>
				: <><Button icon={KeyRound} className="w-full" disabled={step.disabled} loading={busy} onClick={() => onEnterCode(booking)}>{step.label}</Button><p className="mt-2 text-center text-sm text-ink-2">{step.hint}</p></>)}>
			<Slip topClassName="p-5" stubClassName="p-5" stub={
				<dl className="space-y-2 text-[15px]">
					<div className="flex justify-between"><dt className="text-ink-2">{booking.payment_method === "cod" ? "Customer pays in cash" : "Customer pays online"}</dt><dd className="font-semibold text-ink">{formatINR(booking.price)}</dd></div>
					{refund ? <div className="flex justify-between"><dt className="text-ink-2">Payment status</dt><dd className="font-semibold text-lamp-ink">{booking.payment_status.replaceAll("_", " ")}</dd></div> : <>
						<div className="flex justify-between"><dt className="text-ink-2">Platform fee, est. {PLATFORM_FEE_LABEL}</dt><dd className="font-semibold text-ink">−{formatINR(estimateFee(booking.price))}</dd></div>
						<div className="flex items-baseline justify-between border-t border-line pt-3"><dt className="font-bold text-ink">You keep about</dt><dd className="text-2xl font-bold text-leaf">{formatINR(estimateNet(booking.price))}</dd></div>
					</>}
				</dl>
			}>
				<div className="flex items-start justify-between gap-3">
					<p className="text-xl font-bold leading-snug text-ink">{formatDay(booking.date, { weekday: "long", day: "numeric", month: "long" })}<span className="block">{formatTime(booking.start_time)}{booking.end_time ? ` to ${formatTime(booking.end_time)}` : ""}</span></p>
					<StatusPill booking={booking} audience="provider" />
				</div>
				<div className="mt-5"><BookingTrack status={booking.status} /></div>
			</Slip>

			<CustomerNote note={booking.customer_note} title={`Note from ${booking.customer_name?.split(" ")[0] || "the customer"}`} />

			<div className="rounded-3xl glass p-4">
				<div className="flex items-center gap-3">
					<Avatar name={booking.customer_name || "?"} />
					<div className="min-w-0 flex-1"><p className="font-bold text-ink">{booking.customer_name || "Customer"}</p>
						{booking.customer_email && <a href={`mailto:${booking.customer_email}`} className="flex items-center gap-1.5 text-sm text-ink-2 hover:text-genie"><Mail size={13} aria-hidden="true" className="shrink-0" /><span className="truncate">{booking.customer_email}</span></a>}</div>
					<ChatButton booking={booking} onOpen={onClose} />
				</div>
				{booking.address && <a href={mapLink(booking.address)} target="_blank" rel="noreferrer" className="mt-4 flex gap-2 border-t border-line pt-4 text-[15px] text-ink-2 hover:text-genie"><MapPin size={16} aria-hidden="true" className="mt-1 shrink-0" /><span>{booking.address}<span className="block font-semibold text-genie">Open in Maps</span></span></a>}
			</div>

			<BookingTimeline booking={booking} />

			{confirmed && (canCancel
				? <Button variant="danger" className="w-full" disabled={busy} onClick={() => onDecline(booking)}>Cancel confirmed booking</Button>
				: <p className="text-sm text-ink-2">Contact support if you need to cancel within two hours of the appointment.</p>)}
		</Sheet>
	);
}
