import { useEffect, useRef, useState } from "react";
import { LocateFixed, MapPin } from "lucide-react";
import { addressCandidates, createRequestGuard, validCoordinates } from "../utils/serviceLocation";
import { Button } from "./kit";

const inputCls = "mt-1 min-h-11 w-full rounded-xl border border-line-2 bg-sheet px-3 font-normal text-ink placeholder:text-ink-3";

/** The point a provider travels from: search for it, use the device, or type coordinates. */
export default function ServiceBaseLocation({ value, onChange, defaultSearch = "" }) {
	const [search, setSearch] = useState(defaultSearch);
	const [matches, setMatches] = useState([]);
	const [chosen, setChosen] = useState("");
	const [busy, setBusy] = useState("");
	const [error, setError] = useState("");
	const generation = useRef(0);
	const requests = useRef(createRequestGuard());
	useEffect(() => {
		const guard = requests.current;
		return () => { generation.current++; guard.cancel(); };
	}, []);

	const find = async () => {
		if (search.trim().length < 3) { setError("Enter an area, street or landmark to search for."); return; }
		generation.current++;
		const request = requests.current.begin();
		setBusy("search"); setError(""); setMatches([]);
		try {
			const found = await addressCandidates(search, request.signal);
			if (!request.current()) return;
			setMatches(found);
			if (!found.length) setError("No match. Add the city or a nearby landmark.");
		} catch (err) {
			if (request.current()) setError(err.message);
		} finally {
			if (request.current()) setBusy("");
		}
	};
	const choose = (match) => {
		setMatches([]); setError(""); setChosen(match.address);
		onChange({ lat: match.lat, lng: match.lng, confirmed: true });
	};
	const locate = () => {
		if (!navigator.geolocation) { setError("Your browser can't share your location. Search for it instead."); return; }
		requests.current.cancel();
		const request = ++generation.current;
		setBusy("device"); setError(""); setMatches([]);
		navigator.geolocation.getCurrentPosition(({ coords }) => {
			if (request !== generation.current) return;
			setChosen("");
			onChange({ lat: coords.latitude, lng: coords.longitude, confirmed: false });
			setBusy("");
		}, () => {
			if (request !== generation.current) return;
			setBusy("");
			setError("We couldn't get your location. Search for it instead.");
		}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
	};
	const edit = (field, text) => {
		generation.current++; requests.current.cancel();
		setBusy(""); setChosen("");
		onChange({ ...value, [field]: text, confirmed: false });
	};
	const valid = validCoordinates(value?.lat, value?.lng);

	return (
		<div className="space-y-3">
			<label className="block font-semibold text-ink">Where do you travel from?
				<span className="mt-1.5 flex gap-2">
					<input type="text" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); find(); } }} placeholder="Area, street or landmark" className={`${inputCls} !mt-0`} />
					<Button variant="secondary" loading={busy === "search"} onClick={find}>Search</Button>
				</span>
			</label>
			<Button variant="quiet" size="sm" className="-ml-3.5" icon={LocateFixed} loading={busy === "device"} onClick={locate}>{busy === "device" ? "Finding you" : "Use my location"}</Button>

			{matches.length > 0 && (
				<ul className="space-y-2" aria-label="Matching places">
					{matches.map((match) => (
						<li key={`${match.lat}:${match.lng}`}><button type="button" onClick={() => choose(match)} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-line-2 bg-sheet p-3 text-left text-[15px] text-ink hover:border-genie"><MapPin size={16} aria-hidden="true" className="shrink-0 text-genie" />{match.address}</button></li>
					))}
				</ul>
			)}
			{error && <p role="alert" className="text-[15px] font-medium text-rust">{error}</p>}

			{valid && (
				<div className={`rounded-xl p-4 ${value.confirmed ? "bg-leaf-tint" : "bg-lamp-tint"}`}>
					<p className="font-semibold text-ink">{chosen || (value.confirmed ? "Your starting point is set" : "Is this the right spot?")}</p>
					<div className="flex flex-wrap items-center gap-x-5">
						<label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px] text-ink">
							<input type="checkbox" checked={Boolean(value.confirmed)} onChange={(e) => onChange({ ...value, confirmed: e.target.checked })} className="h-5 w-5 accent-genie" />Yes, I travel from here
						</label>
						<a href={`https://www.openstreetmap.org/?mlat=${value.lat}&mlon=${value.lng}#map=17/${value.lat}/${value.lng}`} target="_blank" rel="noreferrer" className="text-[15px] font-semibold text-genie underline underline-offset-4">Check on a map</a>
					</div>
				</div>
			)}

			<details className="text-[15px] text-ink-2">
				<summary className="min-h-10 cursor-pointer py-2 font-semibold hover:text-genie">Enter coordinates instead</summary>
				<div className="mt-2 grid grid-cols-2 gap-3">
					<label className="font-semibold">Latitude<input aria-label="Service base latitude" type="number" min="-90" max="90" step="any" value={value?.lat ?? ""} onChange={(e) => edit("lat", e.target.value)} className={inputCls} /></label>
					<label className="font-semibold">Longitude<input aria-label="Service base longitude" type="number" min="-180" max="180" step="any" value={value?.lng ?? ""} onChange={(e) => edit("lng", e.target.value)} className={inputCls} /></label>
				</div>
			</details>
		</div>
	);
}
