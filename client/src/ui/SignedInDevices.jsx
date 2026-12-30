import { useCallback, useEffect, useState } from "react";
import { Monitor, Smartphone } from "lucide-react";
import { toast } from "sonner";
import api from "../api/axiosInstance";

const lastSeen = (at) => {
	const minutes = Math.floor((Date.now() - new Date(at)) / 60000);
	if (minutes < 10) return "Active now";
	if (minutes < 60) return `Active ${minutes} minutes ago`;
	if (minutes < 1440) return `Active ${Math.floor(minutes / 60)} hour${minutes < 120 ? "" : "s"} ago`;
	return `Last active ${new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`;
};

const quiet = "min-h-11 shrink-0 cursor-pointer rounded-full px-4 text-[15px] font-semibold text-rust hover:bg-rust-tint disabled:cursor-not-allowed disabled:opacity-50";

/** Where this account is signed in, with a way to end each one. */
export default function SignedInDevices() {
	const [devices, setDevices] = useState(null);
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState(null);

	const load = useCallback(async () => {
		try {
			const { data } = await api.get("/api/auth/sessions");
			setDevices(data.sessions.toSorted((a, b) => b.current - a.current)); // this one first
			setFailed(false);
		} catch { setFailed(true); }
	}, []);
	useEffect(() => { load(); }, [load]);

	const end = async (id) => {
		setBusy(id);
		try {
			if (id === "others") {
				const { data } = await api.post("/api/auth/sessions/end-others");
				if (data.token) localStorage.setItem("token", data.token);
			} else await api.delete(`/api/auth/sessions/${id}`);
			toast.success(id === "others" ? "Signed out everywhere else" : "Device signed out");
		} catch (err) {
			toast.error(err.response?.data?.error || "Couldn't sign that device out. Please try again.");
		} finally {
			await load();
			setBusy(null);
		}
	};

	if (failed) return (
		<p role="alert" className="text-ink-2">
			We couldn't load your devices.{" "}
			<button type="button" onClick={load} className="min-h-11 cursor-pointer font-semibold text-genie underline underline-offset-4">Try again</button>
		</p>
	);
	if (!devices) return <p role="status" className="text-ink-2">Loading your devices…</p>;
	const others = devices.filter((device) => !device.current);
	const known = devices.length !== others.length; // signed in before this list existed

	return (
		<div>
			<ul className="divide-y divide-line">
				{devices.map((device) => {
					const Icon = /Android|iPhone|iPad/.test(device.device || "") ? Smartphone : Monitor;
					return (
						<li key={device.id} className="flex min-h-16 items-center gap-3 py-2">
							<Icon size={20} aria-hidden className="shrink-0 text-ink-2" />
							<div className="min-w-0 flex-1">
								<p className="truncate font-semibold text-ink">{device.device || "Unknown device"}</p>
								<p className="text-[15px] text-ink-2">{device.current ? "This device" : lastSeen(device.last_seen_at)}</p>
							</div>
							{!device.current && (
								<button type="button" disabled={Boolean(busy)} onClick={() => end(device.id)} aria-label={`Sign out ${device.device || "unknown device"}`} className={quiet}>
									{busy === device.id ? "Signing out…" : "Sign out"}
								</button>
							)}
						</li>
					);
				})}
			</ul>
			{(others.length > 1 || !known) && (
				<button type="button" disabled={Boolean(busy)} onClick={() => end("others")} className={`${quiet} mt-2 -ml-4`}>
					{busy === "others" ? "Signing out…" : "Sign out everywhere else"}
				</button>
			)}
			{known && !others.length && <p className="mt-2 text-[15px] text-ink-2">You aren't signed in anywhere else.</p>}
		</div>
	);
}
