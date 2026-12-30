import { serviceArt } from "../utils/serviceArt";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ChevronLeft, MapPin } from "lucide-react";
import { API_URL } from "../config";
import useModal from "../hooks/useModal";
import { apiCache } from "../utils/apiCache";
import { formatDay, formatINR, formatTime, relativeDay, unitSuffix } from "../utils/format";
import { locationParams, requestCacheKey, createRequestGuard, serviceLocation, indiaDate, validCoordinates, reverseLocation } from "../utils/serviceLocation";
import CustomerServiceLocation from "../ui/CustomerServiceLocation";
import VerifiedBadge from "../ui/VerifiedBadge";
import { Avatar, Button, EmptyState, ErrorState, Rating, Skeleton } from "../ui/kit";

const DAY_MS = 86400000;
const PAGE_SIZE = 24;

async function fetchProviders(parameters, page, signal) {
	const key = requestCacheKey("providers", { ...parameters, page });
	const cached = apiCache.get(key);
	if (cached) return cached;
	const response = await fetch(`${API_URL}/api/providers/v1?${new URLSearchParams({ ...parameters, page, limit: PAGE_SIZE })}`, { signal });
	if (!response.ok) {
		const failure = await response.json().catch(() => ({}));
		throw new Error(failure.error || "Couldn't load providers. Please try again.");
	}
	const list = await response.json();
	if (!Array.isArray(list)) throw new Error("Couldn't load providers.");
	const result = { list, total: Number(response.headers.get("X-Total-Count")) || list.length, hasMore: response.headers.get("X-Has-More") === "true" };
	apiCache.set(key, result, 15000);
	return result;
}

// Price steps come from real results, so every option can return something.
function stepsFrom(providers) {
	const prices = providers.map((p) => Number(p.price)).filter((n) => n > 0).sort((a, b) => a - b);
	if (prices.length < 3) return [];
	const step = prices[prices.length - 1] > 1000 ? 100 : 50;
	return [...new Set([0.25, 0.5, 0.75].map((q) => Math.ceil(prices[Math.floor(q * (prices.length - 1))] / step) * step))];
}
const selectCls = "min-h-11 w-full rounded-xl border border-line-2 bg-sheet px-3 text-[15px] font-semibold text-ink disabled:cursor-not-allowed disabled:text-ink-3";

const Filter = ({ label, children }) => (
	<label className="min-w-0"><span className="mb-1 block text-sm text-ink-2">{label}</span>{children}</label>
);

const ServiceDetails = () => {
	const { slug } = useParams();

	const [service, setService] = useState(null);
	const [providers, setProviders] = useState([]);
	const [results, setResults] = useState({ parameters: null, page: 1, total: 0, hasMore: false });
	const [priceSteps, setPriceSteps] = useState([]);
	const [loadingMore, setLoadingMore] = useState(false);
	const [moreError, setMoreError] = useState(false);
	const [serviceLoading, setServiceLoading] = useState(true);
	const [providersLoading, setProvidersLoading] = useState(true);
	const [error, setError] = useState(null);
	const [expandedId, setExpandedId] = useState(null);
	const [userCoords, setUserCoords] = useState(null);
	const [sortBy, setSortBy] = useState("recommended");
	const [radius, setRadius] = useState(50);
	const [day, setDay] = useState("");
	const [minRating, setMinRating] = useState("");
	const [maxPrice, setMaxPrice] = useState("");
	const providerRequests = useRef(createRequestGuard());
	const locationRevision = useRef(0);
	const [retry, setRetry] = useState(0);
	const [isLocating, setIsLocating] = useState(false);
	const initialLocationChecked = useRef(false);

	const updateLocationWithReverse = async (lat, lng, revision) => {
		const initial = serviceLocation({
			lat,
			lng,
			address: "Current Location",
			source: "browser",
		});
		if (revision === locationRevision.current) {
			setUserCoords(initial);
			setIsLocating(false);
		}
		try {
			const resolved = await reverseLocation(lat, lng);
			if (revision === locationRevision.current) {
				setUserCoords((prev) =>
					prev && prev.lat === lat && prev.lng === lng
						? { ...prev, address: resolved.address }
						: prev,
				);
			}
		} catch {
			// keep initial
		}
	};

	// Request browser geolocation once on mount
	useEffect(() => {
		let active = true;
		const revision = ++locationRevision.current;
		if (!("geolocation" in navigator)) {
			initialLocationChecked.current = true;
			return;
		}

		setIsLocating(true);
		navigator.geolocation.getCurrentPosition(
			(pos) => {
				if (!active || revision !== locationRevision.current) return;
				initialLocationChecked.current = true;
				updateLocationWithReverse(
					pos.coords.latitude,
					pos.coords.longitude,
					revision,
				);
			},
			() => {
				if (!active) return;
				initialLocationChecked.current = true;
				setIsLocating(false);
			},
			{ timeout: 8000, enableHighAccuracy: true, maximumAge: 60000 },
		);
		return () => {
			active = false;
		};
	}, []);

	const requestLocation = () => {
		if (!navigator.geolocation) return;
		const revision = ++locationRevision.current;
		setIsLocating(true);
		navigator.geolocation.getCurrentPosition(
			(pos) => {
				if (revision !== locationRevision.current) return;
				updateLocationWithReverse(
					pos.coords.latitude,
					pos.coords.longitude,
					revision,
				);
			},
			() => {
				if (revision === locationRevision.current) setIsLocating(false);
			},
			{ timeout: 10000, enableHighAccuracy: true, maximumAge: 0 },
		);
	};

	useEffect(() => {
		if (!slug) return;
		const request = providerRequests.current.begin();
		async function fetchServiceAndProviders() {
			setProvidersLoading(true);
			setError(null);
			try {
				const serviceKey = requestCacheKey("service", { slug });
				let serviceData = apiCache.get(serviceKey);
				if (!serviceData) {
					const response = await fetch(`${API_URL}/api/services/v1/${slug}`, {
						signal: request.signal,
					});
					// A missing service gets its own page; anything else is a failed load worth retrying.
					if (response.status === 404) return;
					if (!response.ok) throw new Error("We couldn't load this service.");
					serviceData = await response.json();
					if (request.current()) apiCache.set(serviceKey, serviceData, 300000);
				}
				if (!request.current()) return;
				setService(serviceData);
				setServiceLoading(false);

				// Wait briefly (up to 800ms) on initial mount if geolocation is actively resolving
				if (
					!userCoords &&
					!initialLocationChecked.current &&
					"geolocation" in navigator
				) {
					let waited = 0;
					while (!initialLocationChecked.current && waited < 800) {
						await new Promise((r) => setTimeout(r, 50));
						waited += 50;
						if (!request.current()) return;
					}
				}

				const parameters = {
					service: slug,
					sort_by: sortBy,
					radius: String(radius),
					...locationParams(userCoords),
					...(day && userCoords ? { date: day } : {}),
					...(minRating ? { min_rating: minRating } : {}),
					...(maxPrice ? { max_price: maxPrice } : {}),
				};
				const { list, total, hasMore } = await fetchProviders(parameters, 1, request.signal);
				if (request.current()) {
					setProviders(list);
					setResults({ parameters, page: 1, total, hasMore });
					setMoreError(false);
					// Steps from an already filtered list would only offer ever lower prices.
					if (!maxPrice) setPriceSteps(stepsFrom(list));
					setExpandedId(null);
				}
			} catch (err) {
				if (request.current()) setError(err.message);
			} finally {
				if (request.current()) {
					setServiceLoading(false);
					setProvidersLoading(false);
				}
			}
		}
		fetchServiceAndProviders();
		return request.cancel;
	}, [slug, userCoords, sortBy, radius, day, minRating, maxPrice, retry]);

	const showMore = async () => {
		const { parameters, page } = results;
		setLoadingMore(true);
		setMoreError(false);
		try {
			const { list, total, hasMore } = await fetchProviders(parameters, page + 1);
			// Ignore an answer for filters that have changed since.
			setResults((current) => (current.parameters === parameters ? { parameters, page: page + 1, total, hasMore } : current));
			if (latest.current === parameters) setProviders((shownNow) => {
				const seen = new Set(shownNow.map((p) => p.user_id));
				return [...shownNow, ...list.filter((p) => !seen.has(p.user_id))];
			});
		} catch {
			if (latest.current === parameters) setMoreError(true);
		} finally {
			setLoadingMore(false);
		}
	};
	const latest = useRef(null);
	useEffect(() => { latest.current = results.parameters; }, [results.parameters]);

	const days = useMemo(() => Array.from({ length: 7 }, (_, i) => indiaDate(new Date(Date.now() + i * DAY_MS))), []);

	// Only call a price the lowest when everyone has been loaded.
	const lowest = useMemo(() => (providers.length > 1 && !results.hasMore ? Math.min(...providers.map((p) => Number(p.price))) : null), [providers, results.hasMore]);
	// With a day chosen, the server stops looking once the page is full, so the count is "at least".
	const count = `${results.total}${day && results.hasMore ? "+" : ""}`;
	const filtered = Boolean(minRating || maxPrice || day);
	const clearFilters = () => { setMinRating(""); setMaxPrice(""); setDay(""); };
	const wider = radius < 100 ? 100 : Math.min(500, radius * 2);

	if (!service && !serviceLoading && error) {
		return (
			<div className="mx-auto w-full max-w-2xl px-4 py-16 sm:px-6">
				<ErrorState title="This page didn't load" onRetry={() => setRetry((n) => n + 1)}>Check your connection and try again.</ErrorState>
			</div>
		);
	}

	if (!service && !serviceLoading) {
		return (
			<div className="mx-auto w-full max-w-2xl px-4 py-16 sm:px-6">
				<EmptyState scene="search" title="We couldn't find that service" action={<Button to="/services">Browse all services</Button>}>
					It may have been renamed or removed.
				</EmptyState>
			</div>
		);
	}

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
			<Link to="/services" className="inline-flex min-h-11 items-center gap-1 text-[15px] font-semibold text-genie hover:underline hover:underline-offset-4"><ChevronLeft size={17} aria-hidden="true" />All services</Link>

			{service ? (
				<header className={`mt-2 relative grid items-end overflow-hidden rounded-[2rem] glass-tint sm:grid-cols-[1.2fr_1fr] ${serviceArt(service).panel}`}>
					<img src={serviceArt(service).src} alt="" width="480" height="360" className="order-first h-44 w-full object-cover object-bottom sm:absolute sm:inset-y-0 sm:right-0 sm:h-full sm:w-[46%] sm:[mask-image:linear-gradient(to_right,transparent,black_22%)]" />
					<div className="min-w-0 self-center p-5 max-sm:bg-sheet max-sm:pt-1 sm:p-10">
						<h1 className="text-4xl leading-tight text-ink sm:text-6xl">{service.name}</h1>
						<p className="mt-2 hidden max-w-xl text-lg text-ink sm:block">{service.description}</p>
						{service.price && <p className="mt-1 text-ink sm:mt-3">Usually from <span className="font-bold text-ink">{formatINR(service.price)}</span> {unitSuffix(service.price_unit)}</p>}
					</div>
				</header>
			) : <Skeleton className="mt-2 h-32" />}

			<div className="mt-7">
				<CustomerServiceLocation value={userCoords} onLocate={requestLocation} isLocating={isLocating}
					onChange={(location) => { locationRevision.current++; setUserCoords(location); setIsLocating(false); }} />
			</div>

			<div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
				<Filter label="Free on">
					<select value={day} onChange={(event) => setDay(event.target.value)} disabled={!userCoords} className={selectCls}>
						<option value="">Any day</option>
						{days.map((date) => <option key={date} value={date}>{relativeDay(date)}</option>)}
					</select>
				</Filter>
				<Filter label="Price">
					<select value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} className={selectCls}>
						<option value="">Any price</option>
						{[...new Set([...priceSteps, ...(maxPrice ? [Number(maxPrice)] : [])])].sort((a, b) => a - b).map((price) => <option key={price} value={price}>Up to {formatINR(price)}</option>)}
					</select>
				</Filter>
				<Filter label="Rating">
					<select value={minRating} onChange={(event) => setMinRating(event.target.value)} className={selectCls}>
						<option value="">Any rating</option>
						<option value="4">4.0 and up</option>
						<option value="4.5">4.5 and up</option>
					</select>
				</Filter>
				<Filter label="Distance">
					<select aria-label="Search radius" value={radius} onChange={(event) => setRadius(Number(event.target.value))} disabled={!userCoords} className={selectCls}>
						{[25, 50, 100, 200, 500].map((km) => <option key={km} value={km}>Within {km} km</option>)}
					</select>
				</Filter>
				<div className="col-span-2 sm:col-span-1">
					<Filter label="Sort by">
						<select value={sortBy} onChange={(event) => setSortBy(event.target.value)} className={selectCls}>
							<option value="recommended">Best match</option>
							<option value="price_asc">Lowest price</option>
							<option value="price_desc">Highest price</option>
							<option value="rating">Highest rated</option>
							<option value="distance" disabled={!userCoords}>Nearest</option>
						</select>
					</Filter>
				</div>
			</div>

			<div className="mt-8 flex min-h-11 items-center justify-between gap-4">
				<h2 role="status" className="text-xl font-bold text-ink">
					{providersLoading ? "Finding providers…" : error ? "Providers" : `${count} ${count === "1" ? "provider" : "providers"}${day ? ` free ${relativeDay(day).toLowerCase() === "today" || relativeDay(day) === "Tomorrow" ? relativeDay(day).toLowerCase() : `on ${relativeDay(day)}`}` : ""}`}
				</h2>
				{filtered && !providersLoading && <Button variant="quiet" size="sm" onClick={clearFilters}>Clear filters</Button>}
			</div>

			{error && <ErrorState className="mt-3" title={error} onRetry={() => setRetry((current) => current + 1)}>Your filters are still selected.</ErrorState>}

			{providersLoading ? (
				<div className="mt-3 space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>
			) : !error && providers.length === 0 && !filtered ? (
				<EmptyState scene="search" className="mt-3" title={userCoords ? `No providers found within ${radius} km` : "No providers offer this yet"}
					action={userCoords && radius < 500 ? <Button onClick={() => setRadius(wider)}>Expand to {wider} km</Button> : <Button to="/services" variant="secondary">Browse other services</Button>}>
					{userCoords ? "Try a wider area. Your other choices stay as they are." : "New providers join over time, so check back later."}
				</EmptyState>
			) : !error && providers.length === 0 ? (
				<EmptyState scene="search" className="mt-3" title="No one matches those filters" action={<Button onClick={clearFilters}>Clear filters</Button>}>
					Try another day, a higher price or any rating.
				</EmptyState>
			) : (
				<ul className="mt-3 space-y-3">
					{providers.map((provider) => (
						<ProviderCard key={provider.user_id} provider={provider} service={service} userCoords={userCoords} searchRadius={radius} preferredDay={day}
							isLowest={Number(provider.price) === lowest}
							isExpanded={expandedId === provider.user_id}
							onToggleExpand={() => setExpandedId((current) => (current === provider.user_id ? null : provider.user_id))} />
					))}
				</ul>
			)}
			{!providersLoading && !error && results.hasMore && providers.length > 0 && (
				<div className="mt-6 text-center">
					{moreError && <p role="alert" className="mb-2 text-ink-2">We couldn't load more. Please try again.</p>}
					<Button variant="secondary" onClick={showMore} disabled={loadingMore}>{loadingMore ? "Loading…" : "Show more providers"}</Button>
				</div>
			)}
		</div>
	);
};

const PERIODS = [["Morning", (h) => h < 12], ["Afternoon", (h) => h >= 12 && h < 17], ["Evening", (h) => h >= 17]];

const ProviderCard = ({
	provider,
	service,
	userCoords,
	searchRadius,
	preferredDay,
	isLowest,
	isExpanded,
	onToggleExpand,
}) => {
	const navigate = useNavigate();

	const [activeTab, setActiveTab] = useState("schedule"); // 'schedule' or 'reviews'
	const [availability, setAvailability] = useState([]);
	const [loadingSlots, setLoadingSlots] = useState(false);
	const [slotsError, setSlotsError] = useState(null);
	const slotRequests = useRef(createRequestGuard());
	useEffect(()=>()=>slotRequests.current.cancel(),[]);

	const [reviewsData, setReviewsData] = useState(null);
	const [loadingReviews, setLoadingReviews] = useState(false);

	const [selectedDateStr, setSelectedDateStr] = useState(null);
	const [selectedTime, setSelectedTime] = useState(null);

	const loadAvailability = async () => {
  if (!validCoordinates(userCoords?.lat,userCoords?.lng)) {slotRequests.current.cancel();setAvailability([]);setSelectedTime(null);setSlotsError("Add your address above to see when they can reach you.");setLoadingSlots(false);return;}
  const request = slotRequests.current.begin(); setLoadingSlots(true); setSlotsError(null); setSelectedTime(null);
  try {
   const parameters = { from:indiaDate(), days:"14", service_id:String(provider.service_id || service?.id || ""), ...locationParams(userCoords), ...(userCoords ? {radius:String(searchRadius)} : {}) };
   const identifier = provider.user_id || provider.id || provider.custom_id;
   const response = await fetch(`${API_URL}/api/providers/v1/${identifier}/availability?${new URLSearchParams(parameters)}`,{signal:request.signal});
   if (!response.ok) { const failure=await response.json().catch(()=>({})); throw new Error(failure.message || failure.error || "Availability couldn't be verified. Please try again."); }
   const data=await response.json(); if(request.current()) setAvailability(Array.isArray(data.availability)?data.availability:[]);
  } catch(err) { if(request.current()){setAvailability([]);setSlotsError(err.message);} }
  finally { if(request.current()) setLoadingSlots(false); }
 };

	const loadReviews = async () => {
		if (reviewsData) return;
		setLoadingReviews(true);
		try {
			const providerIdentifier =
				provider.user_id || provider.id || provider.custom_id;
			const cacheKey = `reviews_${providerIdentifier}`;
			let data = apiCache.get(cacheKey);

			if (!data) {
				const res = await fetch(
					`${API_URL}/api/reviews/provider/${providerIdentifier}`,
				);
				if (res.ok) {
					data = await res.json();
					apiCache.set(cacheKey, data, 120000);
				}
			}
			setReviewsData(data);
		} catch (err) {
			console.error("Failed to load reviews:", err);
		} finally {
			setLoadingReviews(false);
		}
	};

	const handleOpenSchedule = () => {
		if (!isExpanded || activeTab === "schedule") onToggleExpand();
		setActiveTab("schedule");
	};
	useEffect(()=>{
		const requests=slotRequests.current;
		requests.cancel();setAvailability([]);setSelectedTime(null);setSelectedDateStr(null);setSlotsError(null);
		if(isExpanded && activeTab==="schedule") loadAvailability();
		return ()=>requests.cancel();
		// Requests depend on the complete location/service/radius selection.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	},[isExpanded,activeTab,userCoords?.lat,userCoords?.lng,provider.service_id,searchRadius]);

	const handleOpenReviews = () => {
		if (isExpanded && activeTab === "reviews") {
			onToggleExpand();
		} else {
			setActiveTab("reviews");
			if (!isExpanded) onToggleExpand();
			loadReviews();
		}
	};

	const processedData = useMemo(() => {
		const validData = {};

		availability.forEach((dayGroup) => {
			const dateStr = dayGroup.date;
			const slots = dayGroup.free_slots || [];

			const now = new Date();
			const todayStr = indiaDate(now);
			const isToday = dateStr === todayStr;

			const validTimes = slots
				.filter((t) => {
					const sStart = t.start_time || t.start;
					if (!sStart) return false;
					if (!isToday) return true;

					const [h, m] = sStart.split(":").map(Number);
					const slotTime = new Date(`${dateStr}T${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:00+05:30`);

					return slotTime > new Date();
				})
				.map((t) => ({
					start: t.start_time || t.start,
					end: t.end_time || t.end,
					start_time: t.start_time || t.start,
					end_time: t.end_time || t.end,
				}))
				.sort((a, b) => a.start.localeCompare(b.start));

			if (validTimes.length > 0) {
				validData[dateStr] = validTimes;
			}
		});

		return validData;
	}, [availability]);

	const validDates = Object.keys(processedData);

	useEffect(() => {
		if (validDates.length > 0 && !selectedDateStr) {
			setSelectedDateStr(validDates.includes(preferredDay) ? preferredDay : validDates[0]);
		}
	}, [validDates, selectedDateStr, preferredDay]);

	useEffect(() => {
		setSelectedTime(null);
	}, [selectedDateStr]);

	useModal({
		isOpen: isExpanded,
		onClose: onToggleExpand,
		id: "service-details-slot-picker",
		lockScroll: false,
	});

	const book = () => navigate(`/book/${provider.custom_id}?service_id=${encodeURIComponent(provider.service_id)}&radius=${searchRadius}`, {
		state: {
			provider: { ...provider, service_id: provider.service_id },
			serviceName: provider.service || service.name,
			serviceLocation: serviceLocation(userCoords || {}),
			searchRadius,
			preloadedAvailability: availability,
			selectedDateStr,
			selectedSlot: {
				date: selectedDateStr,
				start_time: selectedTime.start,
				end_time: selectedTime.end,
				start: selectedTime.start,
				end: selectedTime.end,
			},
		},
	});

	const showing = isExpanded ? activeTab : null;
	const panelId = `provider-${provider.custom_id}`;
	const reviews = reviewsData?.reviews || [];

	return (
		<li className={`rounded-3xl glass ${isExpanded ? "shadow-lift" : ""}`}>
			<div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:gap-6 sm:p-5">
				<div className="flex min-w-0 gap-4">
					<Avatar name={provider.name} photo={provider.photo} size="h-16 w-16 text-xl sm:h-20 sm:w-20" />
					<div className="min-w-0">
						<h3 className="text-xl font-bold leading-tight text-ink">{provider.name}</h3>
						<div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
							<Rating value={provider.rating} />
							{provider.is_verified && <VerifiedBadge />}
							<span className="inline-flex items-center gap-1 text-ink-2">
								<MapPin size={14} aria-hidden="true" />
								{provider.distance_km != null ? `${Number(provider.distance_km).toFixed(1)} km away` : provider.location || "Area not listed"}
							</span>
						</div>
						{provider.bio && <p className={`mt-2 text-[15px] text-ink-2 ${isExpanded ? "" : "line-clamp-2"}`}>{provider.bio}</p>}
					</div>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 sm:w-52 sm:flex-col sm:items-stretch sm:justify-center sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
					<p className="leading-tight sm:text-right">
						<span className="text-2xl font-bold tracking-tight text-ink">{formatINR(provider.price)}</span>{" "}
						<span className="text-sm text-ink-2">{unitSuffix(provider.price_unit)}</span>
						{isLowest && <span className="block text-sm font-semibold text-leaf">Lowest in this list</span>}
					</p>
					<div className="flex gap-2 sm:flex-col-reverse sm:gap-1">
						<Button variant="quiet" size="sm" aria-expanded={showing === "reviews"} aria-controls={panelId} onClick={handleOpenReviews}>{showing === "reviews" ? "Hide reviews" : "Reviews"}</Button>
						<Button size="sm" variant={showing === "schedule" ? "secondary" : "primary"} aria-expanded={showing === "schedule"} aria-controls={panelId} onClick={handleOpenSchedule}>{showing === "schedule" ? "Hide times" : "Check Availability"}</Button>
					</div>
				</div>
			</div>

			{isExpanded && (
				<div id={panelId} className="border-t border-line p-4 sm:p-5">
					{activeTab === "schedule" && (
						loadingSlots ? (
							<div role="status" aria-label="Loading times" className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-24" /></div>
						) : slotsError ? (
							<p role="alert" className="rounded-xl bg-lamp-tint px-4 py-3 text-lamp-ink">{slotsError}</p>
						) : validDates.length === 0 ? (
							<p className="text-ink-2">{provider.name} has no open times in the next two weeks.</p>
						) : (
							<>
								<div role="group" aria-label="Day" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 pt-0.5 sm:-mx-5 sm:px-5">
									{validDates.map((date) => (
										<button key={date} type="button" aria-pressed={selectedDateStr === date} onClick={() => setSelectedDateStr(date)}
											className={`min-h-14 min-w-[4.5rem] shrink-0 rounded-xl border px-3 text-center leading-tight transition-colors ${selectedDateStr === date ? "picked" : "border-line-2 text-ink hover:border-genie"}`}>
											<span className="block text-sm">{formatDay(date, { weekday: "short" })}</span>
											<span className="block font-bold">{formatDay(date, { day: "numeric", month: "short" })}</span>
										</button>
									))}
								</div>
								<div className="mt-4 space-y-4">
									{PERIODS.map(([label, inPeriod]) => {
										const slots = (processedData[selectedDateStr] || []).filter((slot) => inPeriod(Number(slot.start.slice(0, 2))));
										return slots.length > 0 && (
											<div key={label}>
												<h4 className="text-sm font-semibold text-ink-2">{label}</h4>
												<div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
													{slots.map((slot) => (
														<button key={slot.start} type="button" aria-pressed={selectedTime?.start === slot.start} aria-label={`${formatTime(slot.start)} - ${formatTime(slot.end)}`} onClick={() => setSelectedTime(slot)}
															className={`min-h-11 rounded-lg border text-[15px] font-semibold transition-colors ${selectedTime?.start === slot.start ? "picked" : "border-line-2 text-ink hover:border-genie hover:text-genie-deep"}`}>
															{formatTime(slot.start)}
														</button>
													))}
												</div>
											</div>
										);
									})}
								</div>
								<div className="mt-5 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
									<p className="text-ink-2">{selectedTime ? <>{relativeDay(selectedDateStr)}, {formatTime(selectedTime.start)} to {formatTime(selectedTime.end)}</> : "Pick a start time to continue."}</p>
									<Button disabled={!selectedTime} onClick={book}>Continue to Booking</Button>
								</div>
							</>
						)
					)}

					{activeTab === "reviews" && (
						loadingReviews ? (
							<div role="status" aria-label="Loading reviews"><Skeleton className="h-24" /></div>
						) : !reviewsData ? (
							<ErrorState title="Reviews didn't load" onRetry={loadReviews} />
						) : reviews.length === 0 ? (
							<p className="text-ink-2">No reviews yet. Only customers who've completed a booking can leave one.</p>
						) : (
							<>
								<p className="text-ink-2"><span className="font-bold text-ink">{Number(reviewsData.average_rating).toFixed(1)}</span> average from {reviewsData.total_reviews} completed {reviewsData.total_reviews === 1 ? "booking" : "bookings"}</p>
								<ul className="mt-3 max-h-96 divide-y divide-line overflow-y-auto">
									{reviews.map((review) => (
										<li key={review.id} className="py-3.5">
											<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
												<Rating value={review.rating} />
												<span className="font-semibold text-ink">{review.customer?.name || "Customer"}</span>
												<span className="text-sm text-ink-3">{review.service_name && `${review.service_name}, `}{new Date(review.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
											</div>
											{review.comment && <p className="mt-1.5 text-ink-2">{review.comment}</p>}
											{review.tags?.length > 0 && <p className="mt-1 text-sm text-ink-3">{review.tags.join(", ")}</p>}
										</li>
									))}
								</ul>
							</>
						)
					)}
				</div>
			)}
		</li>
	);
};

export default ServiceDetails;
