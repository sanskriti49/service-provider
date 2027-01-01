import { useEffect, useState } from "react";
import api from "../api/axiosInstance";
import { timelineLines } from "../utils/bookingTimeline";

const when = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** What has happened to a booking so far. Older bookings have no history, so nothing shows for them. */
export default function BookingTimeline({ booking }) {
	const [lines, setLines] = useState([]);
	const { booking_id: id, status, payment_status: payment, date, start_time: time } = booking;

	useEffect(() => {
		const request = new AbortController();
		api.get(`/api/bookings/${id}/timeline`, { signal: request.signal })
			.then(({ data }) => setLines(timelineLines(data.events)))
			.catch(() => {}); // extra detail: the sheet is complete without it
		return () => request.abort();
	}, [id, status, payment, date, time]);

	if (lines.length < 2) return null;
	return (
		<section aria-labelledby="booking-timeline" className="rounded-3xl glass p-4">
			<h3 id="booking-timeline" className="font-bold text-ink">What's happened so far</h3>
			<ol className="mt-3">
				{lines.map((line, i) => {
					const last = i === lines.length - 1;
					return (
						<li key={`${line.at}-${line.label}`} className={`relative flex items-baseline justify-between gap-4 pl-6 text-[15px] ${last ? "" : "pb-4"}`}>
							{!last && <span aria-hidden="true" className="absolute bottom-0 left-[5px] top-3 w-0.5 bg-line" />}
							<span aria-hidden="true" className={`absolute left-0 top-1.5 h-3 w-3 rounded-full ${last ? "bg-genie" : "bg-line-2"}`} />
							<span className={last ? "font-semibold text-ink" : "text-ink-2"}>{line.label}</span>
							<time dateTime={line.at} className="shrink-0 text-sm text-ink-3">{when.format(new Date(line.at))}</time>
						</li>
					);
				})}
			</ol>
		</section>
	);
}
