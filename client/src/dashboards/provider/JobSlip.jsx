import { Check, KeyRound, MapPin, StickyNote } from "lucide-react";
import ChatButton from "../../chat/ChatButton";
import { Button, Slip, StatusPill } from "../../ui/kit";
import { bookingStart, formatINR, formatTime, relativeDay } from "../../utils/format";
import { estimateNet } from "../../utils/platform";
import { displayStatus } from "../../utils/bookingStatus";

const START_EARLY = 15 * 60 * 1000;

/** Whether the next step is available, and why not when it isn't. */
export function nextStep(booking) {
	const status = displayStatus(booking);
	if (booking.status === "pending") return { kind: "answer" };
	if (booking.status === "in_progress") return { kind: "code", label: "Finish job", hint: "Ask for the completion code once the work is done." };
	if (["confirmed", "overdue"].includes(status)) {
		const start = bookingStart(booking);
		const open = !start || Date.now() >= start.getTime() - START_EARLY;
		return { kind: "code", label: "Start job", disabled: !open, hint: open ? "Ask for the arrival code at the door." : "You can start 15 minutes before the booked time." };
	}
	return null;
}

export const mapLink = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** One job, with its next step on the stub. */
export default function JobSlip({ booking, actions, className = "" }) {
	const busy = actions.actionLoading === booking.booking_id;
	const step = nextStep(booking);
	const name = booking.service_name || "Service";
	return (
		<Slip as="article" className={className} aria-label={`${name}, ${relativeDay(booking.date)} at ${formatTime(booking.start_time)}`} topClassName="p-5" stubClassName="px-5 py-4" stub={
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="leading-tight"><span className="text-xl font-bold text-ink">{formatINR(booking.price)}</span> <span className="block text-sm text-ink-2">about {formatINR(estimateNet(booking.price))} after fees{booking.payment_method === "cod" ? ", cash" : ""}</span></p>
				<div className="flex flex-wrap items-center gap-2">
					{step?.kind === "answer" && <>
						<Button variant="danger" size="sm" disabled={busy} onClick={() => actions.decline(booking)}>Decline</Button>
						<Button size="sm" icon={Check} loading={busy} onClick={() => actions.accept(booking)}>Accept</Button>
					</>}
					{step?.kind === "code" && !step.disabled && <Button size="sm" icon={KeyRound} loading={busy} onClick={() => actions.enterCode(booking)}>{step.label}</Button>}
				</div>
			</div>
		}>
			<div className="flex items-start justify-between gap-3">
				<div>
					<p className="text-xl font-bold leading-tight tracking-tight text-ink">{relativeDay(booking.date)}, {formatTime(booking.start_time)}</p>
					<p className="mt-1 text-ink-2">{name} for <span className="font-semibold text-ink">{booking.customer_name || "a customer"}</span></p>
				</div>
				<StatusPill booking={booking} audience="provider" />
			</div>
			{booking.address && <a href={mapLink(booking.address)} target="_blank" rel="noreferrer" className="mt-3 flex items-start gap-2 text-[15px] text-ink-2 hover:text-genie hover:underline"><MapPin size={16} aria-hidden="true" className="mt-1 shrink-0" /><span className="line-clamp-2">{booking.address}</span></a>}
			{booking.customer_note && <p className="mt-3 flex items-start gap-2 text-[15px] text-ink"><StickyNote size={16} aria-hidden="true" className="mt-1 shrink-0 text-lamp-ink" /><span className="line-clamp-2"><span className="sr-only">Customer's note: </span>{booking.customer_note}</span></p>}
			<div className="mt-4 flex gap-2">
				<ChatButton booking={booking} />
				<Button variant="quiet" size="sm" onClick={() => actions.open(booking)}>View details</Button>
			</div>
		</Slip>
	);
}
