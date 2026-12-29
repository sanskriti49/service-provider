import { useEffect, useRef, useState } from "react";
import { LocateFixed, MapPin } from "lucide-react";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import { apiCache } from "../utils/apiCache";
import { addressCandidates, createRequestGuard, serviceLocation, validCoordinates } from "../utils/serviceLocation";
import { Button } from "./kit";

/** Where the job is. Collapses to one line once a location is chosen. */
export default function CustomerServiceLocation({ value, onChange, onLocate, isLocating = false }) {
	const { user } = useAuth();
	const [editing, setEditing] = useState(false);
	const [search, setSearch] = useState(value?.address || "");
	const [matches, setMatches] = useState([]);
	const [saved, setSaved] = useState([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const requests = useRef(createRequestGuard());

	useEffect(() => () => requests.current.cancel(), []);
	useEffect(() => { setSearch(value?.address || ""); }, [value?.address]);
	useEffect(() => {
		if (!user?.id) return;
		const cacheKey = `user_addresses_${user.id}`;
		const cached = apiCache.get(cacheKey);
		if (cached) { setSaved(cached); return; }
		let active = true;
		api.get("/api/account/addresses").then((res) => {
			const list = res.data?.addresses || [];
			if (active) setSaved(list);
			apiCache.set(cacheKey, list, 60000);
		}).catch(() => {});
		return () => { active = false; };
	}, [user?.id]);

	const find = async (text = search) => {
		if (text.trim().length < 5) { setError("Enter your service address, city and postcode."); return; }
		const request = requests.current.begin();
		setBusy(true);
		setError("");
		setMatches([]);
		try {
			const choices = await addressCandidates(text, request.signal);
			if (request.current()) {
				setMatches(choices);
				if (!choices.length) setError("No matching location found. Try a more complete address.");
			}
		} catch (err) {
			if (request.current()) setError(err.message);
		} finally {
			if (request.current()) setBusy(false);
		}
	};

	const choose = (location) => {
		requests.current.cancel();
		setMatches([]);
		setBusy(false);
		setEditing(false);
		onChange(location);
	};

	const pickSaved = (address) => {
		if (validCoordinates(address.lat, address.lng)) return choose(serviceLocation({ ...address, source: "saved" }));
		setSearch(address.full_address);
		find(address.full_address);
	};

	if (value && !editing) {
		return (
			<div className="flex items-center gap-3 rounded-3xl glass p-3 pl-4">
				<MapPin size={19} aria-hidden="true" className="shrink-0 text-genie" />
				<p className="min-w-0 flex-1 truncate text-ink"><span className="sr-only">Service address: </span><span className="font-semibold">{value.address || "Current location"}</span></p>
				<Button variant="quiet" size="sm" onClick={() => setEditing(true)}>Change address</Button>
			</div>
		);
	}

	return (
		<div className="rounded-2xl border-2 border-genie/40 bg-sheet p-4 sm:p-5">
			<h2 className="text-lg font-bold text-ink">Where is the job?</h2>
			<p className="mt-0.5 text-[15px] text-ink-2">Your address shows who can reach you, how far away they are and when they're free.</p>
			<form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); find(); }}>
				<input aria-label="Search service address" value={search} placeholder="Street, area, city and PIN code" autoComplete="street-address"
					onChange={(event) => { requests.current.cancel(); setBusy(false); setMatches([]); setSearch(event.target.value); }}
					className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-2 bg-sheet px-4 text-ink placeholder:text-ink-3" />
				<Button type="submit" loading={busy}>{busy ? "Finding location…" : "Find service location"}</Button>
				{onLocate && <Button variant="secondary" icon={LocateFixed} loading={isLocating} onClick={onLocate}>{isLocating ? "Locating…" : "Use my location"}</Button>}
			</form>
			{saved.length > 0 && !matches.length && (
				<div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Saved service address">
					{saved.map((address) => (
						<button key={address.id} type="button" onClick={() => pickSaved(address)} title={address.full_address}
							className="min-h-10 max-w-full truncate rounded-full border border-line-2 px-4 text-sm font-semibold text-ink hover:border-genie hover:text-genie-deep">{address.label}</button>
					))}
				</div>
			)}
			{matches.length > 0 && (
				<ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line">
					{matches.map((location, i) => (
						<li key={i}><button type="button" onClick={() => choose(location)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left text-[15px] text-ink hover:bg-genie-tint"><MapPin size={16} aria-hidden="true" className="shrink-0 text-genie" />{location.address}</button></li>
					))}
				</ul>
			)}
			{error && <p role="alert" className="mt-3 text-sm font-medium text-rust">{error}</p>}
			{editing && <button type="button" onClick={() => setEditing(false)} className="mt-3 min-h-10 text-sm font-semibold text-genie hover:underline">Keep current address</button>}
		</div>
	);
}
