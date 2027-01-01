import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import ChatButton from "../../chat/ChatButton";
import Sheet from "../../ui/Sheet";
import { DayChip, SlotButton } from "../../ui/SlotButtons";
import { Button, ErrorState, Skeleton } from "../../ui/kit";
import { formatINR, formatTime, relativeDay } from "../../utils/format";
import { groupByPeriod } from "../../utils/slots";

const sayWhen = (date, time) => `${relativeDay(date)}, ${formatTime(time)}`;

/** Move a booking to another open time, keeping its price, payment and codes. */
export default function RescheduleSheet({ booking, onClose, onMoved }) {
	const [options, setOptions] = useState(null);
	const [failed, setFailed] = useState(null);
	const [day, setDay] = useState(null);
	const [slot, setSlot] = useState(null);
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState(null);
	const daysRef = useRef(null);
	const firstName = booking.provider_name?.split(" ")[0] || "Your provider";

	const load = useCallback(async (signal) => {
		setFailed(null); setOptions(null); setSlot(null);
		try {
			const { data } = await api.get(`/api/bookings/${booking.booking_id}/reschedule`, { signal });
			setOptions(data);
			const open = data.days.filter((d) => d.slots.length);
			// Most people want nearly the same day, so start there when it has room.
			setDay((open.find((d) => d.date >= data.current.date) || open[0])?.date ?? null);
		} catch (error) {
			if (!signal?.aborted) setFailed(error.response?.data?.message || error.response?.data?.error || "Check your connection and try again.");
		}
	}, [booking.booking_id]);

	useEffect(() => {
		const request = new AbortController();
		load(request.signal);
		return () => request.abort();
	}, [load]);

	useEffect(() => {
		daysRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
	}, [day, options]);

	const save = async () => {
		setSaving(true); setProblem(null);
		try {
			const { data } = await api.post(`/api/bookings/${booking.booking_id}/reschedule`, { date: day, start_time: slot.start });
			toast.success(`Moved to ${sayWhen(day, slot.start)}. ${firstName} has been told.`);
			onMoved(data.booking);
		} catch (error) {
			const message = error.response?.data?.message || error.response?.data?.error || "We couldn't change the time. Your booking hasn't moved.";
			setProblem(message);
			// Someone else took it, or the booking itself changed: show what is open now.
			if ([400, 409].includes(error.response?.status)) await load();
		} finally {
			setSaving(false);
		}
	};

	const open = options?.days.some((d) => d.slots.length);
	const periods = groupByPeriod(options?.days.find((d) => d.date === day)?.slots || []);
	const left = (options?.moves_left ?? 0) - 1;

	return (
		<Sheet id="reschedule-sheet" title="Change the time" onClose={onClose} subtitle={`${booking.service_name || "Booking"} with ${booking.provider_name || "your provider"}`}
			footer={options?.can_move && open && <>
				<Button className="w-full" size="lg" disabled={!slot} loading={saving} onClick={save}>{slot ? `Move to ${sayWhen(day, slot.start)}` : "Choose a new time"}</Button>
				<p className="mt-2 text-center text-sm text-ink-2">{formatINR(booking.price)}, same as now. {left > 0 ? "You can move it once more after this." : "You can't move it again after this."}</p>
			</>}>
			{problem && <p role="alert" className="rounded-2xl bg-rust-tint p-4 text-[15px] font-medium text-ink">{problem}</p>}
			{failed ? <ErrorState title="Open times didn't load" onRetry={() => load()}>{failed}</ErrorState>
				: !options ? <div role="status" aria-label="Loading open times" className="space-y-4"><Skeleton className="h-16" /><Skeleton className="h-24" /><Skeleton className="h-40" /></div>
					: <>
						<div className="flex items-center gap-3 rounded-2xl bg-mist p-4" aria-live="polite">
							<div className="min-w-0 flex-1"><p className="text-sm text-ink-2">Now</p><p className="font-bold text-ink">{sayWhen(options.current.date, options.current.start)}</p></div>
							{options.can_move && open && <>
								<ArrowRight size={18} aria-hidden="true" className="shrink-0 text-ink-3" />
								<div className="min-w-0 flex-1"><p className="text-sm text-ink-2">New time</p><p className={`font-bold ${slot ? "text-genie-deep" : "text-ink-3"}`}>{slot ? sayWhen(day, slot.start) : "Not chosen yet"}</p></div>
							</>}
						</div>
						{!options.can_move || !open ? (
							<div className="rounded-3xl glass p-5">
								<p className="font-bold text-ink">{options.can_move ? "No other open times" : "This booking can't be moved"}</p>
								<p className="mt-1 text-[15px] text-ink-2">{options.reason || `${firstName} has nothing else free in the next two weeks. Send a message, they may be able to fit you in.`}</p>
								<div className="mt-4"><ChatButton booking={booking} onOpen={onClose} /></div>
							</div>
						) : <>
							<div>
								<h3 className="font-bold text-ink">Day</h3>
								<div ref={daysRef} className="no-scrollbar -mx-5 mt-2 flex snap-x gap-2 overflow-x-auto px-5 py-1">
									{options.days.map((d) => <DayChip key={d.date} date={d.date} full={!d.slots.length} selected={d.date === day} onSelect={(date) => { setDay(date); setSlot(null); }} />)}
								</div>
							</div>
							{periods.map((period) => (
								<div key={period.key}>
									<h3 className="mb-2 text-[15px] font-semibold text-ink-2">{period.label}</h3>
									<div className="grid grid-cols-2 gap-2">
										{period.slots.map((s) => <SlotButton key={s.start} slot={s} selected={slot?.start === s.start} onSelect={setSlot} />)}
									</div>
								</div>
							))}
							{booking.status === "pending" && <p className="text-sm text-ink-2">{firstName} hasn't replied yet, and will see the new time when they do.</p>}
						</>}
					</>}
		</Sheet>
	);
}
