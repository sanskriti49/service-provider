import { useCallback, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import ConfirmModal from "../../ui/ConfirmModal";
import BookingDetailsSheet from "./BookingDetailsSheet";
import CompletionOtpModal from "./CompletionOtpModal";
import { bookingDay } from "../../utils/format";

const DONE = { confirmed: "Booking accepted", in_progress: "Job started", completed: "Job finished", cancelled: "Booking cancelled", no_show: "Marked as a no-show" };

/** Accept, decline, start and finish a job. Shared by the overview and the bookings list. */
export default function useBookingActions({ onUpdated, onStale }) {
	const [actionLoading, setActionLoading] = useState(null);
	const [openBooking, setOpenBooking] = useState(null);
	const [codeBooking, setCodeBooking] = useState(null);
	const [confirm, setConfirm] = useState(null);

	const send = useCallback(async (booking, status, otp, setError, reason) => {
		const id = booking.booking_id;
		setActionLoading(id);
		try {
			const { data } = await api.put(`/api/bookings/${id}/status`, {
				status,
				...(reason && { cancellation_reason: reason }),
				...(otp && { otp_provided: otp }),
				// The customer may be moving this booking right now; only accept the time on screen.
				...(status === "confirmed" && { seen_date: bookingDay(booking.date), seen_start_time: booking.start_time }),
			});
			if (data.code === "PAYMENT_CHECK_PENDING") {
				toast.warning(data.message);
				return false;
			}
			const updated = { ...booking, ...data.booking };
			setOpenBooking((open) => (open?.booking_id === id ? updated : open));
			setConfirm(null);
			toast.success(DONE[status] || "Booking updated");
			onUpdated?.(updated);
			return true;
		} catch (error) {
			const message = error.response?.data?.message || "That didn't go through. Please try again.";
			if (setError) setError(message);
			else toast.error(message);
			if (error.response?.status === 409) { setOpenBooking(null); onStale?.(); }
			return false;
		} finally {
			setActionLoading(null);
		}
	}, [onUpdated, onStale]);

	const accept = (booking) => send(booking, "confirmed");
	const decline = (booking) => {
		const confirmed = ["booked", "confirmed"].includes(booking.status);
		setConfirm({ booking, confirmed, offersRecovery: confirmed || Boolean(booking.replaces_booking_id), reason: "" });
	};
	const closeSheet = useCallback(() => setOpenBooking(null), []);

	const dialogs = <>
		<AnimatePresence>
			{openBooking && <BookingDetailsSheet key="sheet" booking={openBooking} onClose={closeSheet} onAccept={accept} onDecline={decline} onEnterCode={setCodeBooking} busy={actionLoading === openBooking.booking_id} />}
		</AnimatePresence>
		<CompletionOtpModal isOpen={Boolean(codeBooking)} booking={codeBooking} mode={codeBooking?.status === "in_progress" ? "completion" : "arrival"}
			loading={actionLoading === codeBooking?.booking_id && Boolean(codeBooking)} onClose={() => setCodeBooking(null)}
			onConfirm={async (code, setError) => {
				if (await send(codeBooking, codeBooking.status === "in_progress" ? "completed" : "in_progress", code, setError)) setCodeBooking(null);
			}} />
		<ConfirmModal isOpen={Boolean(confirm)} onClose={() => setConfirm(null)} loading={Boolean(confirm) && actionLoading === confirm.booking.booking_id}
			onConfirm={() => send(confirm.booking, "cancelled", undefined, undefined, confirm.reason)}
			title={confirm?.confirmed ? "Cancel this booking?" : "Decline this request?"}
			message={confirm?.offersRecovery ? "The customer is told straight away and can look for someone else. Online payments are refunded." : "The customer is told straight away. Online payments are refunded."}
			confirmText={confirm?.confirmed ? "Cancel booking" : "Decline request"} cancelText="Keep it" variant="danger">
			{confirm?.offersRecovery && (
				<label className="block text-sm font-semibold text-ink">Reason to share with the customer (optional)
					<textarea className="mt-1.5 block w-full rounded-xl border border-line-2 p-3 font-normal" maxLength={300} rows={3} value={confirm.reason}
						onChange={(event) => setConfirm((current) => ({ ...current, reason: event.target.value }))} />
				</label>
			)}
		</ConfirmModal>
	</>;

	return { actionLoading, accept, decline, enterCode: setCodeBooking, open: setOpenBooking, dialogs };
}
