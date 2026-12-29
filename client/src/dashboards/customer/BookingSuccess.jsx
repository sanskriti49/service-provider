import { useLocation, Navigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { CalendarPlus, Check, Copy, MapPin, Pencil } from "lucide-react";
import Logo from "../../ui/Logo";
import { Button, Slip } from "../../ui/kit";
import { bookingDay, formatDay, formatINR, formatTime, shortRef } from "../../utils/format";
import api from "../../api/axiosInstance";
import { addressCandidates, createRequestGuard } from "../../utils/serviceLocation";

const EDIT_WINDOW_MS = 10 * 60 * 1000;

export default function BookingSuccess() {
	const { state } = useLocation();

	const isValid = Boolean(
		state?.success && state?.booking && state?.booking?.booking_id,
	);
	const booking = state?.booking || {};

	const [address, setAddress] = useState(
		state?.address || booking.address || "",
	);
	const [isEditing, setIsEditing] = useState(false);
	const [tempAddress, setTempAddress] = useState(
		state?.address || booking.address || "",
	);
	const [timeLeft, setTimeLeft] = useState(0);
	const [isSaving, setIsSaving] = useState(false);
	const [addressMatches, setAddressMatches] = useState([]);
	const [selectedLocation, setSelectedLocation] = useState(null);
	const addressRequests = useRef(createRequestGuard());
	useEffect(()=>()=>addressRequests.current.cancel(),[]);
	const [errorMsg, setErrorMsg] = useState(null);
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!isValid || !booking.created_at) return;
		const deadline = new Date(booking.created_at).getTime() + EDIT_WINDOW_MS;

		const tick = () => {
			const difference = deadline - Date.now();
			if (difference <= 0) {
				setTimeLeft(0);
				setIsEditing(false);
				return true;
			}
			setTimeLeft(difference);
			return false;
		};

		// Tick immediately so the stub never flashes "expired" on first paint.
		if (tick()) return;
		const timer = setInterval(() => {
			if (tick()) clearInterval(timer);
		}, 1000);

		return () => clearInterval(timer);
	}, [isValid, booking.created_at]);

	const formatCountDown = (ms) => {
		const minutes = Math.floor(ms / 60000);
		const seconds = Math.floor((ms % 60000) / 1000);
		return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
	};

	const handleUpdateAddress = async () => {
		if (!tempAddress.trim()) return;
		const request = addressRequests.current.begin();
		setIsSaving(true);
		setErrorMsg(null);

		try {
			if (!selectedLocation) {
				const results = await addressCandidates(tempAddress,request.signal);
				if(!request.current()) return;
				const matches = results.map(location=>({...location,lon:location.lng,display_name:location.address}));
				setAddressMatches(matches);
				setErrorMsg(
					matches.length
						? null
						: "We couldn't find that place. Add a street, area or pincode and search again.",
				);
				return;
			}
			await api.patch(`/api/bookings/${booking.booking_id}/address`, {
				latitude: Number(selectedLocation.lat),
				longitude: Number(selectedLocation.lon),
				address: tempAddress,
			},{signal:request.signal});
			if(!request.current()) return;
			setAddress(tempAddress);
			setIsEditing(false);
			setAddressMatches([]);
			setSelectedLocation(null);
		} catch (err) {
			if(!request.current()) return;
			setErrorMsg(
				err.response?.data?.message ||
					"We couldn't update the address. Check your connection and try again.",
			);
		} finally {
			if(request.current()) setIsSaving(false);
		}
	};

	// Once a match is being saved, show it instead of leaving the form open underneath.
	const savingChoice = isEditing && isSaving && Boolean(selectedLocation);

	const cancelEdit = () => {
		addressRequests.current.cancel();setIsSaving(false);
		setIsEditing(false);
		setTempAddress(address);
		setSelectedLocation(null);
		setAddressMatches([]);
		setErrorMsg(null);
	};

	const copyRef = async () => {
		try {
			await navigator.clipboard.writeText(String(booking.booking_id));
			setCopied(true);
			setTimeout(() => setCopied(false), 1600);
		} catch {
			/* clipboard unavailable: fail silently */
		}
	};

	const downloadIcs = () => {
		const day = String(bookingDay(booking.date)).replaceAll("-", "");
		const hhmmss = (t, addHour = 0) => {
			const [h = "00", m = "00"] = String(t).split(":");
			const hour = Math.min(Number(h) + addHour, 23);
			const minute = hour === 23 && Number(h) + addHour > 23 ? 59 : Number(m);
			return `${String(hour).padStart(2, "0")}${String(minute).padStart(2, "0")}00`;
		};
		const start = `${day}T${hhmmss(booking.start_time)}`;
		const end = booking.end_time
			? `${day}T${hhmmss(booking.end_time)}`
			: `${day}T${hhmmss(booking.start_time, 1)}`;
		const stamp =
			new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
		const esc = (s) =>
			String(s)
				.replace(/([,;\\])/g, "\\$1")
				.replace(/\n/g, "\\n");

		const ics = [
			"BEGIN:VCALENDAR",
			"VERSION:2.0",
			"PRODID:-//Booking//EN",
			"BEGIN:VEVENT",
			`UID:booking-${booking.booking_id}@bookings`,
			`DTSTAMP:${stamp}`,
			`DTSTART:${start}`,
			`DTEND:${end}`,
			"SUMMARY:Service booking",
			`LOCATION:${esc(address || "")}`,
			"END:VEVENT",
			"END:VCALENDAR",
		].join("\r\n");

		const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
		const a = document.createElement("a");
		a.href = url;
		a.download = `booking-${booking.booking_id}.ics`;
		a.click();
		URL.revokeObjectURL(url);
	};

	if (!isValid) {
		return <Navigate to="/" replace />;
	}

	const canEdit = timeLeft > 0;
	const pending = booking.status === "pending";
	const next = pending
		? [["The provider answers", "You're notified when they accept or decline."], ["You get an arrival code", "It appears in your booking once they accept."], ["Share it at the door", "The job only starts with your code."]]
		: [["Your arrival code is in the booking", "Share it when they arrive."], ["The job gets done", "You then get a completion code to finish it."]];

	return (
		<div className="flex min-h-screen flex-col">
			<header className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6"><Logo to="/" size="md" theme="light" /></header>
			<main className="mx-auto grid w-full max-w-5xl flex-1 items-start gap-10 px-4 pb-16 pt-4 sm:px-6 lg:grid-cols-[1fr_26rem] lg:pt-12">
				<div>
					<img src={`/images/town/scene-${pending ? "mail" : "door"}.webp`} alt="" className="h-auto w-44 sm:w-56" />
					<h1 className="mt-4 text-4xl text-ink sm:text-5xl">{pending ? "Request sent" : "Booking confirmed"}</h1>
					<p className="mt-3 max-w-md text-lg text-ink-2">{pending ? "Your time is held while the provider answers." : "Everything is set for your appointment."}</p>
					<ol className="mt-8 max-w-md">
						{next.map(([title, text], i) => (
							<li key={title} className="relative flex gap-4 pb-6 last:pb-0">
								{i < next.length - 1 && <span aria-hidden="true" className="absolute bottom-1 left-[13px] top-8 w-0.5 bg-line-2" />}
								<span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-genie-tint text-sm font-bold text-genie-deep">{i + 1}</span>
								<div><p className="font-bold text-ink">{title}</p><p className="text-ink-2">{text}</p></div>
							</li>
						))}
					</ol>
					<div className="mt-8 flex flex-wrap gap-2"><Button to="/dashboard/bookings">View my bookings</Button><Button variant="secondary" icon={CalendarPlus} onClick={downloadIcs}>Add to calendar</Button></div>
				</div>

				<Slip as="section" aria-label="Booking details" stub={
					<div className="flex items-center justify-between gap-4">
						<div><p className="text-sm text-ink-2">Booking reference</p><p className="font-bold text-ink">{shortRef(booking.booking_id)}</p></div>
						<Button variant="quiet" size="sm" icon={copied ? Check : Copy} onClick={copyRef} aria-live="polite">{copied ? "Copied" : "Copy"}</Button>
					</div>
				}>
					<p className="text-2xl font-bold leading-snug tracking-tight text-ink">{formatDay(booking.date, { weekday: "long", day: "numeric", month: "long" })}<span className="block">{formatTime(booking.start_time)}{booking.end_time ? ` to ${formatTime(booking.end_time)}` : ""}</span></p>
					{booking.price && <p className="mt-2 text-ink-2"><span className="font-bold text-ink">{formatINR(booking.price)}</span> {booking.payment_method === "cod" ? "in cash after the job" : booking.payment_status === "paid" ? "paid online" : ""}</p>}

					<div className="mt-6 border-t border-line pt-5">
						<div className="flex items-start justify-between gap-4">
							<div className="min-w-0"><p className="flex items-center gap-1.5 text-[15px] text-ink-2"><MapPin size={15} aria-hidden="true" />Service address</p>
								{(!isEditing || savingChoice) && <p className="mt-1 break-words font-semibold text-ink">{(savingChoice ? tempAddress : address) || "No address added yet."}</p>}</div>
							{!isEditing && canEdit && <Button variant="secondary" size="sm" icon={Pencil} onClick={() => setIsEditing(true)}>Change</Button>}
						</div>
						{!isEditing && canEdit && <p className="mt-2 text-sm text-ink-2">You can change it for another <span role="timer">{formatCountDown(timeLeft)}</span>.</p>}

						{savingChoice && <p role="status" className="mt-2 text-sm text-ink-2">Saving your address</p>}
						{isEditing && !savingChoice && (
							<div className="mt-2">
								<textarea value={tempAddress} onChange={(e) => {
									addressRequests.current.cancel(); setIsSaving(false); setTempAddress(e.target.value);
									setSelectedLocation(null); setAddressMatches([]); setErrorMsg(null);
								}} aria-label="New service address" rows={3} placeholder="House number, street, area, city" className="w-full resize-none rounded-xl border border-line-2 bg-sheet p-3 text-ink placeholder:text-ink-3" />
								{addressMatches.length > 0 && (
									<div className="mt-3">
										<p className="mb-2 font-semibold text-ink">Which one is it?</p>
										<ul role="radiogroup" aria-label="Matching locations" className="max-h-56 space-y-2 overflow-y-auto">
											{addressMatches.map((match) => {
												const active = selectedLocation?.lat === match.lat && selectedLocation?.lon === match.lon && selectedLocation?.display_name === match.display_name;
												return (
													<li key={`${match.lat}:${match.lon}:${match.display_name}`}>
														<button type="button" role="radio" aria-checked={active} onClick={() => { setSelectedLocation(match); setTempAddress(match.display_name); }}
															className={`flex min-h-12 w-full items-center gap-3 rounded-xl border p-3 text-left text-[15px] text-ink ${active ? "border-genie bg-genie-tint" : "border-line-2 hover:border-genie"}`}>
															<span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${active ? "border-genie bg-genie text-white" : "border-line-2"}`}>{active && <Check size={12} strokeWidth={4} />}</span>
															<span>{match.display_name}</span>
														</button>
													</li>
												);
											})}
										</ul>
									</div>
								)}
								{errorMsg && <p role="alert" className="mt-3 text-[15px] font-medium text-rust">{errorMsg}</p>}
								<div className="mt-3 flex gap-2">
									<Button size="sm" loading={isSaving} disabled={!tempAddress.trim()} onClick={handleUpdateAddress}>{selectedLocation ? "Save address" : "Find location"}</Button>
									<Button size="sm" variant="quiet" onClick={cancelEdit}>Cancel</Button>
								</div>
							</div>
						)}
					</div>
				</Slip>
			</main>
		</div>
	);
}
