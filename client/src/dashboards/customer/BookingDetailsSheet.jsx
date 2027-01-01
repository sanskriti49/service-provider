import { useEffect, useState } from "react";
import { CalendarClock, CalendarPlus, Copy, MapPin, Phone, ReceiptText, RotateCw, Star } from "lucide-react";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import ChatButton from "../../chat/ChatButton";
import { downloadBookingIcs } from "../../utils/calendar";
import { canChangeTime } from "../../utils/slots";
import { bookingStart, formatDay, formatINR, formatTime, shortRef } from "../../utils/format";
import BookingTimeline from "../../ui/BookingTimeline";
import CodeBlock from "../../ui/CodeBlock";
import CustomerNote from "../../ui/CustomerNote";
import ReviewModal from "../../ui/ReviewModal";
import Sheet from "../../ui/Sheet";
import { Avatar, BookingTrack, Button, Slip, StatusPill } from "../../ui/kit";

const TWO_HOURS = 2 * 60 * 60 * 1000;

export default function BookingDetailsSheet({ booking, onClose, onCancelBooking, onChangeTime, actionLoading }) {
	const [completionCode, setCompletionCode] = useState(booking?.completion_otp || "");
	const [regenerating, setRegenerating] = useState(false);
	const [reviewing, setReviewing] = useState(false);
	const [reviewed, setReviewed] = useState(false);

	useEffect(() => { setCompletionCode(booking?.completion_otp || ""); }, [booking?.completion_otp]);

	if (!booking) return null;

	const regenerate = async () => {
		setRegenerating(true);
		try {
			const { data } = await api.post(`/api/bookings/${booking.booking_id}/regenerate-otp`);
			const code = data.completion_otp || data.otp;
			if (code) {
				setCompletionCode(code);
				booking.completion_otp = code;
				toast.success("New completion code ready. The old one no longer works.");
			}
		} catch (error) {
			toast.error(error.response?.data?.message || "Couldn't make a new code. Please try again.");
		} finally {
			setRegenerating(false);
		}
	};
	const copyId = () => navigator.clipboard.writeText(booking.booking_id).then(() => toast.success("Booking ID copied"), () => toast.error("Couldn't copy the ID"));

	const start = bookingStart(booking);
	const confirmed = ["booked", "confirmed"].includes(booking.status);
	const cancellable = booking.status === "pending" || confirmed;
	const ahead = cancellable && start && start.getTime() > Date.now();
	const hasReceipt = booking.status === "completed" || (booking.payment_method === "online" && ["paid", "partially_refunded", "refunded", "refund_pending", "refund_failed"].includes(booking.payment_status));
	const lateFee = confirmed && start && start.getTime() - Date.now() < TWO_HOURS;
	const cash = booking.payment_method === "cod";
	const paymentLabel = booking.payment_status?.startsWith("refund") ? "Payment"
		: booking.payment_status === "paid" ? "Paid" : cash ? "To pay in cash" : "To pay";

	return (
		<>
			<Sheet id="customer-booking-details-sheet" title={booking.service_name || "Booking"} onClose={onClose}
				subtitle={<button type="button" onClick={copyId} aria-label="Copy booking ID" className="inline-flex items-center gap-1.5 hover:text-genie">Booking {shortRef(booking.booking_id)}<Copy size={12} aria-hidden="true" /></button>}>
				<Slip topClassName="p-5" stubClassName="p-5" stub={
					confirmed || booking.status === "in_progress" ? (
						<>
							<CodeBlock booking={{ ...booking, completion_otp: completionCode }} action={booking.status === "in_progress" && (
								<button type="button" onClick={regenerate} disabled={regenerating} className="mt-1 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-genie hover:underline disabled:opacity-60"><RotateCw size={13} aria-hidden="true" className={regenerating ? "animate-spin" : ""} />Get a new code</button>
							)} />
							{confirmed && <p className="mt-4 border-t border-line pt-3 text-sm text-ink-2">Your completion OTP appears here once the job has started.</p>}
						</>
					) : (
						<div className="flex items-baseline justify-between"><span className="text-ink-2">{paymentLabel}</span><span className="text-2xl font-bold text-ink">{formatINR(booking.price)}</span></div>
					)
				}>
					<div className="flex items-start justify-between gap-3">
						<p className="text-xl font-bold leading-snug text-ink">{formatDay(booking.date, { weekday: "long", day: "numeric", month: "long" })}<span className="block">{formatTime(booking.start_time)}{booking.end_time ? ` to ${formatTime(booking.end_time)}` : ""}</span></p>
						<StatusPill booking={booking} />
					</div>
					<div className="mt-5"><BookingTrack status={booking.status} /></div>
				</Slip>

				{ahead && (
					<div className="flex flex-wrap gap-2">
						{canChangeTime(booking) && <Button variant="secondary" size="sm" icon={CalendarClock} onClick={() => onChangeTime(booking)}>Change time</Button>}
						<Button variant="secondary" size="sm" icon={CalendarPlus} onClick={() => downloadBookingIcs(booking)}>Add to calendar</Button>
					</div>
				)}

				{booking.payment_status?.startsWith("refund") && <p role="status" className="rounded-xl bg-lamp-tint p-4 text-[15px] text-lamp-ink">Payment: {booking.payment_status.replaceAll("_", " ")}. A pending or failed refund has not been confirmed as returned.</p>}
				{booking.cancellation_reason && <p className="rounded-xl bg-mist p-4 text-[15px] text-ink-2">Reason given: {booking.cancellation_reason}</p>}

				<div className="rounded-3xl glass p-4">
					<div className="flex items-center gap-3">
						<Avatar name={booking.provider_name || "?"} />
						<div className="min-w-0 flex-1"><p className="font-bold text-ink">{booking.provider_name || "Provider"}</p>
							{booking.provider_phone && <a href={`tel:${booking.provider_phone}`} className="inline-flex items-center gap-1.5 text-[15px] text-genie hover:underline"><Phone size={13} aria-hidden="true" />{booking.provider_phone}</a>}</div>
						<ChatButton booking={booking} onOpen={onClose} />
					</div>
					<p className="mt-4 flex gap-2 border-t border-line pt-4 text-[15px] text-ink-2"><MapPin size={16} aria-hidden="true" className="mt-1 shrink-0" />{booking.address || "No address given"}</p>
				</div>

				<CustomerNote note={booking.customer_note} title="Your note to the provider" />

				<dl className="rounded-3xl glass p-4 text-[15px]">
					<div className="flex justify-between"><dt className="text-ink-2">Price</dt><dd className="font-bold text-ink">{formatINR(booking.price)}</dd></div>
					<div className="mt-2 flex justify-between"><dt className="text-ink-2">Payment</dt><dd className="font-semibold text-ink">{cash ? "Cash after the job" : booking.payment_status === "paid" ? "Paid online" : "Online"}</dd></div>
					{hasReceipt && <div className="mt-3 border-t border-line pt-3"><Button variant="quiet" size="sm" icon={ReceiptText} className="-ml-3" to={`/dashboard/bookings/${booking.booking_id}/receipt`}>View receipt</Button></div>}
				</dl>

				<BookingTimeline booking={booking} />

				{booking.status === "completed" && <Button icon={Star} variant={reviewed ? "secondary" : "primary"} className="w-full" onClick={() => setReviewing(true)}>{reviewed ? "Change your review" : `Rate and review ${booking.provider_name?.split(" ")[0] || "your provider"}`}</Button>}
				{cancellable && (
					<div>
						<Button variant="danger" className="w-full" loading={actionLoading === booking.booking_id} onClick={() => onCancelBooking(booking.booking_id, "cancelled")}>Cancel booking</Button>
						{!cash && <p className="mt-2 text-sm text-ink-2">{lateFee ? "This starts in under 2 hours, so 80% is refunded." : "Cancel up to 2 hours before the start for a full refund. After that, 80% is refunded."}</p>}
					</div>
				)}
			</Sheet>
			<ReviewModal isOpen={reviewing} onReviewSubmitted={() => setReviewed(true)} onClose={() => setReviewing(false)} providerId={booking.provider_id} providerName={booking.provider_name} bookingId={booking.booking_id} />
		</>
	);
}
