import { useCallback, useEffect, useState } from "react";
import { CalendarOff } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import { Button, ErrorState, Skeleton } from "../../ui/kit";
import { formatDay, relativeDay } from "../../utils/format";
import { indiaDate } from "../../utils/serviceLocation";

const inputCls = "min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink placeholder:text-ink-3";
const stretch = ({ from, to }) => (from === to ? relativeDay(from) : `${formatDay(from)} to ${formatDay(to)}`);

/** Dates a provider isn't working, on top of their weekly hours. */
export default function DaysOff({ providerId }) {
	const path = `/api/providers/v1/${providerId}/time-off`;
	const [daysOff, setDaysOff] = useState(null);
	const [failed, setFailed] = useState(false);
	const [form, setForm] = useState({ from: "", to: "", note: "" });
	const [saving, setSaving] = useState(false);
	const [removing, setRemoving] = useState(null);
	const [stillBooked, setStillBooked] = useState(0);
	const today = indiaDate();

	const load = useCallback((signal) => {
		setFailed(false);
		return api.get(path, { signal }).then(({ data }) => setDaysOff(data.time_off)).catch(() => { if (!signal?.aborted) setFailed(true); });
	}, [path]);
	useEffect(() => {
		const request = new AbortController();
		load(request.signal);
		return () => request.abort();
	}, [load]);

	const add = async (event) => {
		event.preventDefault();
		setSaving(true); setStillBooked(0);
		try {
			const { data } = await api.post(path, { from: form.from, to: form.to || form.from, note: form.note });
			setDaysOff(data.time_off);
			setStillBooked(data.jobs_still_booked);
			setForm({ from: "", to: "", note: "" });
			toast.success("Days off added. Customers can't book them now.");
		} catch (error) {
			toast.error(error.response?.data?.error || "Your days off didn't save. Please try again.");
		} finally {
			setSaving(false);
		}
	};
	const remove = async (item) => {
		setRemoving(item.from);
		try {
			const { data } = await api.delete(path, { params: { from: item.from, to: item.to } });
			setDaysOff(data.time_off); setStillBooked(0);
			toast.success(`${stretch(item)} ${item.days === 1 ? "is" : "are"} open again.`);
		} catch {
			toast.error("That didn't go through. Please try again.");
		} finally {
			setRemoving(null);
		}
	};

	if (failed) return <ErrorState title="Your days off didn't load" onRetry={() => load()} />;
	return (
		<div className="space-y-5">
			{!daysOff ? <div role="status" aria-label="Loading days off"><Skeleton className="h-16" /></div>
				: daysOff.length === 0 ? <p className="text-ink-2">None planned. Add a holiday, a festival or a day you're busy.</p>
					: <ul className="space-y-2.5">
						{daysOff.map((item) => (
							<li key={item.from} className="flex items-center gap-3 rounded-2xl border border-line bg-white/70 p-3 sm:px-4">
								<CalendarOff size={18} aria-hidden="true" className="shrink-0 text-genie" />
								<div className="min-w-0 flex-1">
									<p className="font-semibold text-ink">{stretch(item)}</p>
									<p className="break-words text-sm text-ink-2">{[item.days > 1 && `${item.days} days`, item.note].filter(Boolean).join(", ") || "All day"}</p>
								</div>
								<Button variant="quiet" size="sm" loading={removing === item.from} onClick={() => remove(item)} aria-label={`Work on ${stretch(item)} after all`}>Remove</Button>
							</li>
						))}
					</ul>}
			{stillBooked > 0 && (
				<p role="status" className="rounded-2xl bg-lamp-tint p-4 text-[15px] text-ink">
					You still have {stillBooked === 1 ? "1 job" : `${stillBooked} jobs`} booked in that time. {stillBooked === 1 ? "It hasn't" : "They haven't"} been cancelled. <Link to="/provider/dashboard/bookings" className="font-semibold text-genie underline underline-offset-4">Go to your jobs</Link>
				</p>
			)}
			<form onSubmit={add} className="space-y-4 border-t border-line pt-5">
				<div className="grid gap-4 sm:grid-cols-2">
					<label className="block"><span className="mb-1.5 block font-semibold text-ink">First day off</span>
						<input type="date" required min={today} value={form.from} className={inputCls}
							onChange={(e) => setForm((f) => ({ ...f, from: e.target.value, to: f.to && f.to < e.target.value ? "" : f.to }))} /></label>
					<label className="block"><span className="mb-1.5 block font-semibold text-ink">Last day off <span className="font-normal text-ink-2">(if more than one)</span></span>
						<input type="date" min={form.from || today} value={form.to} className={inputCls} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} /></label>
				</div>
				<label className="block"><span className="mb-1.5 block font-semibold text-ink">Reason <span className="font-normal text-ink-2">(optional, only you see it)</span></span>
					<input type="text" maxLength={120} value={form.note} placeholder="Family wedding" className={inputCls} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} /></label>
				<div className="flex justify-end"><Button type="submit" size="lg" loading={saving} className="w-full !text-base sm:w-auto">Add days off</Button></div>
			</form>
		</div>
	);
}
