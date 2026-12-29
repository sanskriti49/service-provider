import { Link, useLocation, useParams, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { Briefcase, Check, ChevronLeft, ChevronRight, CreditCard, Home, MapPin, Navigation, Plus, ShieldCheck, Wallet } from "lucide-react";
import Alerts from "../../ui/Alerts";
import { Avatar, Button, EmptyState, Rating, Skeleton, Slip } from "../../ui/kit";
import { formatINR, formatTime, unitSuffix } from "../../utils/format";
import BookingHeader from "./BookingHeader";
import SavedAddressesModal from "./SavedAddressesModal";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import { getBookingAttempt, clearBookingAttempt } from "../../utils/bookingAttempt";
import { useAuth } from "../../contexts/AuthContext";
import { initialCustomerLocation, serviceLocation as normalizeLocation, editServiceAddress, validCoordinates, locationParams, bookingCoordinates, addressCandidates, reverseLocation, createRequestGuard, indiaDate } from "../../utils/serviceLocation";


const pad = (n) => String(n).padStart(2, "0");

const shiftDay = (n) => indiaDate(new Date(),n);
const todayStr = () => shiftDay(0);

const timeString = (v) =>
	typeof v === "string" ? v : v?.start_time || v?.start || "";

function parseTime(v) {
	const s = timeString(v);
	if (!s) return null;
	const [h, m] = s.split(":");
	const hh = parseInt(h, 10);
	if (Number.isNaN(hh)) return null;
	return [hh, parseInt(m, 10) || 0];
}

// Deterministic 12h formatting (avoids locale-dependent narrow no-break spaces).
function parts12(v) {
	const t = parseTime(v);
	if (!t) return null;
	return {
		time: `${t[0] % 12 || 12}:${pad(t[1])}`,
		suffix: t[0] >= 12 ? "PM" : "AM",
	};
}

function formatRange(start, end) {
	const a = parts12(start);
	const b = parts12(end);
	if (!a && !b) return "";
	if (!a || !b) return `${(a || b).time} ${(a || b).suffix}`;
	return a.suffix === b.suffix
		? `${a.time} – ${b.time} ${b.suffix}`
		: `${a.time} ${a.suffix} – ${b.time} ${b.suffix}`;
}

function formatDateParts(dateString) {
	if (!dateString) return null;
	const [y, m, d] = String(dateString).substring(0, 10).split("-").map(Number);
	const date = new Date(y, m - 1, d);
	return {
		day: date.getDate(),
		weekday: date.toLocaleDateString("en-US", { weekday: "short" }),
		month: date.toLocaleDateString("en-US", { month: "short" }),
		full: date.toLocaleDateString("en-US", {
			weekday: "long",
			month: "long",
			day: "numeric",
		}),
	};
}

const dayTag = (dateStr, weekday) =>
	dateStr === todayStr()
		? "Today"
		: dateStr === shiftDay(1)
			? "Tomorrow"
			: weekday;

function isSlotExpired(date, start) {
	if (!date || !start) return false;
	const today = todayStr();
	if (date < today) return true;
	if (date > today) return false;
	const t = parseTime(start);
	if (!t) return false;
	const at = new Date(`${date}T${pad(t[0])}:${pad(t[1])}:00+05:30`);
	return new Date() >= at;
}

/** Accepts either [{date, free_slots:[…]}] or a flat slot list, optionally wrapped in {availability}. */
function groupSlots(availability) {
	let raw = availability;
	if (raw && !Array.isArray(raw) && Array.isArray(raw.availability)) {
		raw = raw.availability;
	}
	if (!Array.isArray(raw)) return {};

	const acc = {};
	const add = (rawDate, s) => {
		const date = rawDate ? String(rawDate).substring(0, 10) : null;
		const start = s.start_time || s.start;
		const end = s.end_time || s.end;
		if (!date || !start || !end) return;
		if (!acc[date]) acc[date] = [];
		if (acc[date].some((x) => x.start === start && x.end === end)) return;
		acc[date].push({
			date,
			start,
			end,
			start_time: start,
			end_time: end,
			isBooked: s.isBooked === true || s.is_booked === true,
		});
	};

	raw.forEach((item) => {
		if (!item?.date) return;
		if (Array.isArray(item.free_slots)) {
			item.free_slots.forEach((s) => add(item.date, s));
		} else {
			add(item.date, item);
		}
	});
	Object.values(acc).forEach((list) =>
		list.sort((a, b) => a.start.localeCompare(b.start)),
	);
	return acc;
}

const PERIODS = [
	{ key: "morning", label: "Morning", test: (h) => h < 12 },
	{ key: "afternoon", label: "Afternoon", test: (h) => h >= 12 && h < 17 },
	{ key: "evening", label: "Evening", test: (h) => h >= 17 },
];

function Step({ n, title, hint, done, nudge, nudgeText, innerRef, children }) {
	return (
		<li ref={innerRef} className={`scroll-mt-24 rounded-3xl glass p-5 sm:p-6 ${nudge ? "!border-rust" : ""}`}>
			<div className="flex items-center gap-3">
				<span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-bold ${done ? "bg-leaf text-white" : "bg-genie-tint text-genie-deep"}`}>{done ? <Check size={17} strokeWidth={3} /> : n}</span>
				<h2 className="flex-1 text-xl font-bold tracking-tight text-ink">{title}</h2>
				{hint && <span className="hidden text-right text-sm text-ink-2 sm:block">{hint}</span>}
			</div>
			<div className="mt-5">{children}</div>
			{nudge && <p role="alert" className="mt-3 font-semibold text-rust">{nudgeText}</p>}
		</li>
	);
}

function DayChip({ day, selected, onSelect }) {
	const full = day.count === 0;
	return (
		<button type="button" aria-pressed={selected} disabled={full} onClick={() => onSelect(day.date)}
			className={`flex w-[76px] shrink-0 snap-start flex-col items-center rounded-xl border py-2.5 ${selected ? "jelly bg-genie text-white" : full ? "border-line bg-mist text-ink-3" : "puff text-ink"}`}>
			<span className="text-xs">{dayTag(day.date, day.weekday)}</span>
			<span className="text-xl font-bold leading-snug">{day.day}</span>
			<span className="text-xs">{full ? "Full" : day.month}</span>
		</button>
	);
}

function SlotButton({ slot, selected, onSelect }) {
	return (
		<button type="button" aria-pressed={selected} onClick={() => onSelect(slot)}
			className={`min-h-11 rounded-xl border px-2 text-[15px] font-semibold ${selected ? "jelly bg-genie text-white" : "puff text-ink"}`}>
			{formatRange(slot.start, slot.end)}
		</button>
	);
}

function PayOption({ value, current, onSelect, icon: Icon, title, subtitle }) {
	const on = current === value;
	return (
		<button type="button" role="radio" aria-checked={on} onClick={() => onSelect(value)}
			className={`flex items-center gap-3.5 rounded-xl border p-4 text-left transition-colors ${on ? "border-genie bg-genie-tint" : "border-line-2 hover:border-genie"}`}>
			<Icon size={20} aria-hidden="true" className={on ? "text-genie" : "text-ink-2"} />
			<span className="flex-1"><span className="block font-bold text-ink">{title}</span><span className="block text-sm text-ink-2">{subtitle}</span></span>
			<span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${on ? "border-genie bg-genie text-white" : "border-line-2"}`}>{on && <Check size={12} strokeWidth={4} />}</span>
		</button>
	);
}

function SummaryRow({ label, value, sub, placeholder }) {
	return (
		<div className="grid grid-cols-[5rem_1fr] gap-3 text-[15px]">
			<dt className="text-ink-2">{label}</dt>
			<dd className={value ? "font-semibold text-ink" : "text-ink-3"}>{value || placeholder}{sub && <span className="block">{sub}</span>}</dd>
		</div>
	);
}

const TEST_DETAILS = [["Mastercard", "5104015555555558"], ["RuPay", "6527658900001005"], ["UPI", "success@razorpay"]];
/** Only shown when checkout runs on a Razorpay test key. */
function TestPaymentDetails() {
	const copy = (label, value) => navigator.clipboard.writeText(value).then(() => toast.success(`${label} test details copied`), () => toast.error("Couldn't copy"));
	return (
		<div className="mt-4 rounded-xl bg-lamp-tint p-4 text-sm text-lamp-ink">
			<p className="font-bold">Checkout is in test mode, so no money moves.</p>
			<p className="mt-1">Copy one of these to try it. For cards use CVV 123, expiry 12/28 and OTP 123456.</p>
			<div className="mt-3 flex flex-wrap gap-2">{TEST_DETAILS.map(([label, value]) => <Button key={label} variant="secondary" size="sm" onClick={() => copy(label, value)}>{label}</Button>)}</div>
		</div>
	);
}

function BookingSkeleton() {
	return (
		<div role="status" aria-label="Loading booking" className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_24rem] lg:px-8">
			<div className="space-y-5"><Skeleton className="h-12 w-72" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div>
			<Skeleton className="hidden h-96 lg:block" />
		</div>
	);
}

export default function BookingPage() {
	const { customId } = useParams();
	const navigate = useNavigate();
	const { state, search } = useLocation();
	const selectedServiceId = new URLSearchParams(search).get("service_id");
	const searchRadius = Number(new URLSearchParams(search).get("radius") ?? state?.searchRadius ?? 50);
	const { user } = useAuth();

	const [provider, setProvider] = useState(state?.provider || null);
	const [availability, setAvailability] = useState([]);
 const [serviceLocation, setServiceLocation] = useState(()=>initialCustomerLocation(state));
 const [draftLocation, setDraftLocation] = useState(()=>initialCustomerLocation(state));
 const [addressMatches, setAddressMatches] = useState([]);
 const [addressSearching, setAddressSearching] = useState(false);
 const addressRequests = useRef(createRequestGuard());
 const availabilityRequests = useRef(createRequestGuard());
 const providerRequests = useRef(createRequestGuard());
 const availabilityKey = useRef(null);
 const locationRevision = useRef(0);
 const submittingRef = useRef(false);
 const address = serviceLocation.address;
 const tempAddress = draftLocation.address;
 const setTempAddress = (text) => {
  locationRevision.current++; addressRequests.current.cancel(); setAddressSearching(false); setIsLocating(false);
  setAddressMatches([]); setDraftLocation(current=>editServiceAddress(current,text));
 };
 useEffect(()=>()=>{addressRequests.current.cancel();availabilityRequests.current.cancel();providerRequests.current.cancel();},[]);

	const [selectedDate, setSelectedDate] = useState(
		state?.selectedDateStr || null,
	);
	const [selectedTime, setSelectedTime] = useState(state?.selectedSlot || null);
	const serviceName = state?.serviceName || provider?.service || "Service";

	const [isEditingAddress, setIsEditingAddress] = useState(()=>{const customer=initialCustomerLocation(state);return !validCoordinates(customer.lat,customer.lng);});
	const [isLocating, setIsLocating] = useState(false);
	const [slotsLoading, setSlotsLoading] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [loading, setLoading] = useState(!state?.provider);
	const [alert, setAlert] = useState(null);
	const [paymentMethod, setPaymentMethod] = useState("cash");
	const [nudge, setNudge] = useState(null); // "when" | "address"
	const [savedAddresses, setSavedAddresses] = useState([]);
	const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
	const [addressModalStartAdd, setAddressModalStartAdd] = useState(false);
	const [saveToAccount, setSaveToAccount] = useState(false);
	const [saveLabel, setSaveLabel] = useState("Home");

	useEffect(() => {
  let active=true; const revision=locationRevision.current;
  api.get("/api/account/addresses").then(res=>{
   if(!active)return; const list=res.data?.addresses||[]; setSavedAddresses(list);
   if(!state?.serviceLocation && !state?.address && revision===locationRevision.current && list.length){
    const selected=normalizeLocation({...list.find(a=>a.is_default)||list[0],source:"saved"});
    setServiceLocation(selected);setDraftLocation(selected);setIsEditingAddress(!validCoordinates(selected.lat,selected.lng));
   }
  }).catch(()=>{});
  const customer=initialCustomerLocation(state);
  if(!customer.address && validCoordinates(customer.lat,customer.lng)){
   const request=addressRequests.current.begin();
   reverseLocation(customer.lat,customer.lng,request.signal).then(location=>{
    if(active && request.current() && revision===locationRevision.current){setServiceLocation(location);setDraftLocation(location);}
   }).catch(()=>{});
  }
  return ()=>{active=false;};
 }, [state]);

	const matchedSavedAddr = useMemo(() => {
		if (!address) return null;
		const clean = address.trim().toLowerCase();
		return (
			savedAddresses.find(
				(a) => a.full_address.trim().toLowerCase() === clean,
			) || null
		);
	}, [address, savedAddresses]);

	const handleSelectAddress = (addr) => {
  if(!addr)return; locationRevision.current++; addressRequests.current.cancel();
  const location=normalizeLocation({...addr,source:"saved"});setServiceLocation(location);setDraftLocation(location);setAddressMatches([]);
  setIsEditingAddress(!validCoordinates(location.lat,location.lng));toast.success(`Selected "${addr.label || "Saved"}" address`);
 };

	const whenRef = useRef(null);
	const addressRef = useRef(null);
	const stripRef = useRef(null);
	const payRef = useRef(null);

	const refreshAvailability = async (prov=provider) => {
  if(!prov)return;
  if(!validCoordinates(serviceLocation.lat,serviceLocation.lng)){availabilityRequests.current.cancel();setAvailability([]);setSelectedTime(null);setSlotsLoading(false);return;}
  const request=availabilityRequests.current.begin();setAvailability([]);setSlotsLoading(true);
  try {
   const identifier=prov.user_id || prov.id || prov.custom_id;
   const parameters={from:indiaDate(),days:"14",service_id:prov.service_id,...locationParams(serviceLocation),...(validCoordinates(serviceLocation.lat,serviceLocation.lng)?{radius:searchRadius}:{})};
   const response=await api.get(`/api/providers/v1/${identifier}/availability`,{params:parameters,signal:request.signal});
   if(request.current()){
    setAvailability(response.data);
    const slots=groupSlots(response.data);
    setSelectedTime(current=>current && slots[current.date || selectedDate]?.some(slot=>slot.start===(current.start_time || current.start)) ? current : null);
   }
  } catch(err) {if(request.current()){setAvailability([]);setSelectedTime(null);setAlert({type:"error",message:err.response?.data?.message || err.response?.data?.error || "Availability couldn't be verified. Please try again."});}}
  finally {if(request.current())setSlotsLoading(false);}
 };
 useEffect(()=>{
  const request=providerRequests.current.begin();
  if(state?.provider?.custom_id===customId && (!selectedServiceId || String(state.provider.service_id)===selectedServiceId)){setProvider(state.provider);setLoading(false);return request.cancel;}
  setLoading(true);
  api.get(`/api/providers/v1/${customId}`,{signal:request.signal,params:selectedServiceId?{service_id:selectedServiceId}:{}}).then(res=>{if(request.current())setProvider(res.data?.provider);})
   .catch(()=>{if(request.current())setAlert({type:"error",message:"Failed to load provider details."});})
   .finally(()=>{if(request.current())setLoading(false);});
  return request.cancel;
  // Navigation state is tied to this provider URL.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[customId,selectedServiceId]);
 useEffect(()=>{
  const guard=availabilityRequests.current;
  const key=JSON.stringify([provider?.user_id||provider?.id,provider?.service_id,serviceLocation.lat,serviceLocation.lng,searchRadius]);
  if(availabilityKey.current!==null && availabilityKey.current!==key)setSelectedTime(null);
  availabilityKey.current=key;refreshAvailability();
  return ()=>guard.cancel();
  // The location and service, rather than slot selection, invalidate availability.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[provider?.user_id,provider?.id,provider?.service_id,serviceLocation.lat,serviceLocation.lng,searchRadius]);

	const groupedSlots = useMemo(() => groupSlots(availability), [availability]);

	// Upcoming days only, each with its still-bookable slots.
	const days = useMemo(() => {
		const today = todayStr();
		return Object.keys(groupedSlots)
			.sort()
			.filter((d) => d >= today)
			.map((d) => {
				const open = groupedSlots[d].filter(
					(s) => !s.isBooked && !isSlotExpired(d, s.start),
				);
				return { date: d, open, count: open.length, ...formatDateParts(d) };
			});
	}, [groupedSlots]);

	const currentDay = days.find((d) => d.date === selectedDate) || null;
	const visibleSlots = currentDay?.open || [];

	useEffect(() => {
		if (selectedDate || days.length === 0) return;
		const first = days.find((d) => d.count > 0);
		if (first) setSelectedDate(first.date);
	}, [days, selectedDate]);

	useEffect(() => {
		stripRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({
			inline: "center",
			block: "nearest",
			behavior: "smooth",
		});
	}, [selectedDate]);

	const periodGroups = useMemo(
		() =>
			PERIODS.map((p) => ({
				...p,
				slots: visibleSlots.filter((s) => p.test(parseTime(s.start)?.[0] ?? 0)),
			})).filter((p) => p.slots.length),
		[visibleSlots],
	);

	const dateDisplay = selectedDate ? formatDateParts(selectedDate) : null;
	const hasSchedule = Boolean(selectedDate && selectedTime);
	const hasAddress = Boolean(address.trim());
	const timeRange = selectedTime
		? formatRange(
				selectedTime.start_time || selectedTime.start,
				selectedTime.end_time || selectedTime.end,
			)
		: "";
	const isOnline = paymentMethod === "online";

	const flashNudge = (key, ref) => {
		ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
		setNudge(key);
		setTimeout(() => setNudge(null), 5000);
	};

	const scrollStrip = (dir) =>
		stripRef.current?.scrollBy({ left: dir * 260, behavior: "smooth" });

	const pickDay = (date) => {
		setSelectedDate(date);
		setSelectedTime(null);
	};

	const pickSlot = (slot) =>
		setSelectedTime({
			date: slot.date,
			start_time: slot.start,
			end_time: slot.end,
			start: slot.start,
			end: slot.end,
		});

	const saveAddress = async () => {
  if(draftLocation.address.trim().length<5){toast.error("Please enter a complete service address");return;}
  if(!validCoordinates(draftLocation.lat,draftLocation.lng)){
   const request=addressRequests.current.begin();setAddressSearching(true);
   try{const candidates=await addressCandidates(draftLocation.address,request.signal);if(request.current()){setAddressMatches(candidates);if(!candidates.length)toast.error("No matching location found. Add the city and postcode, or use your location.");}}
   catch(err){if(request.current())toast.error(err.message);}
   finally{if(request.current())setAddressSearching(false);}
   return;
  }
  const confirmed=normalizeLocation(draftLocation);locationRevision.current++;setServiceLocation(confirmed);setDraftLocation(confirmed);setIsEditingAddress(false);setAddressMatches([]);setNudge(null);
  if(saveToAccount && user){
   try{await api.post("/api/account/addresses",{label:saveLabel || "Home",full_address:confirmed.address,lat:confirmed.lat,lng:confirmed.lng});const res=await api.get("/api/account/addresses");setSavedAddresses(res.data?.addresses||[]);toast.success("Address saved to your profile");}
   catch{toast.error("The address is selected, but couldn't be saved to your profile.");}
  }
 };
 const detectLocation = () => {
  if(!navigator.geolocation){toast.error("Your browser can't share your location.");return;}
  locationRevision.current++;const request=addressRequests.current.begin();setIsLocating(true);setAddressMatches([]);
  navigator.geolocation.getCurrentPosition(async ({coords})=>{
   if(!request.current())return;
   try{const location=await reverseLocation(coords.latitude,coords.longitude,request.signal);if(request.current())setDraftLocation(location);}
   catch(err){if(request.current())toast.error(err.message);}
   finally{if(request.current())setIsLocating(false);}
  },()=>{if(request.current()){setIsLocating(false);toast.error("Location is blocked or unavailable. Search your address instead.");}},{enableHighAccuracy:true,timeout:10000,maximumAge:0});
 };


	const loadRazorpayScript = () =>
		new Promise((resolve) => {
			if (window.Razorpay) return resolve(true);
			const script = document.createElement("script");
			script.src = "https://checkout.razorpay.com/v1/checkout.js";
			script.onload = () => resolve(true);
			script.onerror = () => resolve(false);
			document.body.appendChild(script);
		});

	const handleRazorpayPayment = async (booking, orderId, attemptKey) => {
		const ok = await loadRazorpayScript();
		if (!ok) {
			setAlert({
				message: "Payment couldn't load. Check your connection.",
				type: "error",
			});
			return;
		}

		const openRecovery = () => navigate(`/dashboard/bookings?tab=recovery&booking=${booking.booking_id}`);
		const finish = () => {
			submittingRef.current = false;
			setIsSubmitting(false);
		};
		let checking = false;

		const rzpKey =
			import.meta.env.VITE_RAZORPAY_KEY_ID;
		const rzpAmount = Math.round(
			Number(booking.price || provider.price) * 100,
		);

		const rzpOptions = {
			key: rzpKey,
			retry: { enabled: false },
			amount: rzpAmount,
			currency: "INR",
			name: "TaskGenie",
			description: `Booking for ${booking.service_name || serviceName || "Home Service"}`,
			handler: async (response) => {
				checking = true;
				try {
					const verifyRes = await api.post("/api/bookings/verify-payment", {
						...response,
						razorpay_order_id: response.razorpay_order_id || orderId,
						booking_id: booking?.booking_id,
					}, { timeout: 20000 });
					if (verifyRes.data?.refund_pending) {
                        toast.error("Payment received. Check your refund status in Payments & refunds.");
                        openRecovery();
                        return;
                    }
                    if (verifyRes.data?.booking) {
						clearBookingAttempt(user?.id, attemptKey);
						navigate("/booking-success", {
							state: {
								success: true,
								booking: verifyRes.data.booking,
								address,
							},
							replace: true,
						});
					} else {
						toast.warning("We’re checking your payment. Please do not pay again.");
						openRecovery();
					}
				} catch (err) {
					console.error("Verification Error:", err);
					toast.warning("We’re checking your payment. Please do not pay again.");
						openRecovery();
				} finally { finish(); }
			},
			modal: {
				ondismiss: () => {
					if (checking) return;
					finish();
					toast("Checkout paused. Check your payment status before retrying.");
					openRecovery();
				},
			},
			prefill: {
				name: user?.name || "",
				email: user?.email || "",
				contact: user?.phone || "",
			},
			theme: { color: "#6a34c8" },
		};

		if (orderId) {
			rzpOptions.order_id = orderId;
		}

		const rzp = new window.Razorpay(rzpOptions);
		rzp.on("payment.failed", () => {
			toast.warning("Payment wasn’t confirmed. Check its status before trying again.");
		});
		rzp.open();
		return true;
	};

	async function handleConfirm() {
		if (submittingRef.current) return;
		if(isEditingAddress || addressSearching || isLocating)return flashNudge("address",addressRef);
		if (!hasAddress || !validCoordinates(serviceLocation.lat,serviceLocation.lng)) { setIsEditingAddress(true); return flashNudge("address",addressRef); }
		if (!hasSchedule) return flashNudge("when", whenRef);

		if (!localStorage.getItem("token")) {
			setAlert({ message: "Sign in to book this service.", type: "error" });
			return;
		}

		submittingRef.current = true;
		setIsSubmitting(true);
		let checkoutOpen = false;
		try {
			const payload = {
				provider_id: provider.user_id || provider.id || provider.custom_id,
				service_id: provider.service_id,
				date: selectedDate,
				start_time: selectedTime.start_time || selectedTime.start,
				address,
				payment_method: paymentMethod === "cash" ? "cod" : paymentMethod,
				...bookingCoordinates(serviceLocation),
				radius: searchRadius,
			};
			const attemptKey = await getBookingAttempt(user?.id, payload);
			const { data } = await api.post("/api/bookings", payload, {
				headers: { "Idempotency-Key": attemptKey },
				timeout: 30000,
			});

			if (isOnline) {
				if (data.razorpay_order && !data.duplicate) {
					checkoutOpen = await handleRazorpayPayment(data.booking, data.razorpay_order, attemptKey);
				}
				if (!checkoutOpen) navigate(`/dashboard/bookings?tab=recovery&booking=${data.booking.booking_id}`);
			} else {
				clearBookingAttempt(user?.id, attemptKey);
				navigate("/booking-success", {
					state: { success: true, booking: data.booking, address },
					replace: true,
				});
			}
		} catch (err) {
			console.error("Booking error: ", err);
			setAlert({
				message:
					err.response?.data?.message ||
					err.message ||
					"Something went wrong. Try again.",
				type: "error",
			});
		} finally {
			if (!checkoutOpen) {
				submittingRef.current = false;
				setIsSubmitting(false);
			}
		}
	}

	if (loading) return <BookingSkeleton />;

	const goBack = () =>
		window.history.state?.idx > 0 ? navigate(-1) : navigate("/");

	if (!provider) {
		return (
			<div className="mx-auto max-w-2xl px-4 py-16">
				<EmptyState scene="search" title="We couldn't open this provider" action={<><Button onClick={() => window.location.reload()}>Try again</Button><Button to="/services" variant="secondary">See all services</Button></>}>
					They may have stopped taking bookings, or the connection dropped.
				</EmptyState>
			</div>
		);
	}

	const confirmLabel = isOnline ? "Book and pay" : "Confirm booking";
	const hasPlace = hasAddress && validCoordinates(serviceLocation.lat, serviceLocation.lng);
	const firstName = provider.name?.split(" ")[0] || "this provider";
	const steps = [
		{ key: "where", label: "Address", done: hasPlace && !isEditingAddress, ref: addressRef },
		{ key: "when", label: "Time", done: hasSchedule, ref: whenRef },
		{ key: "pay", label: "Payment", done: false, ref: payRef },
	];
	const openSaved = (startAdd) => { setAddressModalStartAdd(startAdd); setIsAddressModalOpen(true); };
	const priceNote = provider.price_unit ? unitSuffix(provider.price_unit) : "";

	return (
		<div className="min-h-screen pb-32 text-ink lg:pb-16">
			{alert && <Alerts message={alert.message} type={alert.type} onClose={() => setAlert(null)} />}

			<BookingHeader steps={steps} onBack={goBack} />
			{alert && (
				<Link className="block px-4 pt-4 text-center font-semibold text-genie hover:underline" to="/dashboard/bookings?tab=recovery">
					Check an interrupted booking
				</Link>
			)}

			<main className="mx-auto grid max-w-6xl items-start gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_24rem] lg:px-8 lg:py-10">
				<div className="min-w-0">
					<div className="mb-7 flex items-center gap-4">
						<Avatar name={provider.name || "Provider"} photo={provider.photo} size="h-16 w-16 text-xl" />
						<div className="min-w-0">
							<h1 className="text-3xl text-ink sm:text-4xl">Book {firstName}</h1>
							<p className="mt-1 flex flex-wrap items-center gap-x-3 text-ink-2">{serviceName}<Rating value={provider.rating} />{provider.is_verified && <span className="inline-flex items-center gap-1 font-semibold text-leaf"><ShieldCheck size={15} aria-hidden="true" />ID verified</span>}</p>
						</div>
					</div>

					<ol className="space-y-4">
						<Step n={1} title="Where is the job?" done={hasPlace && !isEditingAddress} nudge={nudge === "address"} nudgeText="Add the address where the work happens." innerRef={addressRef}>
							{savedAddresses.length > 0 && (
								<div className="mb-4 flex flex-wrap items-center gap-2">
									{savedAddresses.map((addr) => {
										const isSelected = address.trim().toLowerCase() === addr.full_address.trim().toLowerCase();
										const Icon = addr.label === "Work" ? Briefcase : addr.label === "Home" ? Home : MapPin;
										return (
											<button key={addr.id} type="button" aria-pressed={isSelected} onClick={() => handleSelectAddress(addr)}
												className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-[15px] font-semibold ${isSelected ? "border-genie bg-genie-tint text-genie-deep" : "border-line-2 text-ink-2 hover:border-genie hover:text-genie-deep"}`}>
												<Icon size={15} aria-hidden="true" />{addr.label || "Address"}
											</button>
										);
									})}
									<Button variant="quiet" size="sm" onClick={() => openSaved(false)}>Manage</Button>
								</div>
							)}

							{isEditingAddress ? (
								<div>
									<div className="flex items-center justify-between gap-3">
										<label htmlFor="svc-address" className="font-semibold text-ink">Service address</label>
										<Button variant="quiet" size="sm" icon={Navigation} loading={isLocating} onClick={detectLocation}>{isLocating ? "Finding you" : "Use my location"}</Button>
									</div>
									<textarea id="svc-address" value={tempAddress} onChange={(e) => setTempAddress(e.target.value)} rows={3} placeholder="Flat or house number, building, street, area, city"
										className="mt-2 w-full resize-none rounded-xl border border-line-2 bg-sheet p-3.5 text-ink placeholder:text-ink-3" />

									{addressMatches.length > 0 && (
										<div className="mt-3 space-y-2" aria-label="Matching service locations">
											<p className="font-semibold text-ink">Which one is it?</p>
											{addressMatches.map((match, index) => (
												<button key={index} type="button" className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-line-2 p-3 text-left text-[15px] text-ink hover:border-genie hover:bg-genie-tint"
													onClick={() => { setDraftLocation(normalizeLocation({ ...match, address: tempAddress.trim() })); setAddressMatches([]); }}><MapPin size={16} aria-hidden="true" className="shrink-0 text-genie" /><span>{match.address}</span></button>
											))}
										</div>
									)}
									{validCoordinates(draftLocation.lat, draftLocation.lng) && <p role="status" className="mt-2 text-[15px] font-medium text-leaf">Location found. Add your flat or house number if it's missing.</p>}
									{user && (
										<div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
											<label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[15px] text-ink-2">
												<input type="checkbox" checked={saveToAccount} onChange={(e) => setSaveToAccount(e.target.checked)} className="h-5 w-5 accent-genie" />Save for next time
											</label>
											{saveToAccount && <div role="group" aria-label="Save address as" className="flex gap-1.5">{["Home", "Work", "Other"].map((tag) => (
												<button key={tag} type="button" aria-pressed={saveLabel === tag} onClick={() => setSaveLabel(tag)} className={`min-h-10 rounded-full border px-3.5 text-sm font-semibold ${saveLabel === tag ? "border-genie bg-genie-tint text-genie-deep" : "border-line-2 text-ink-2"}`}>{tag}</button>
											))}</div>}
										</div>
									)}
									<div className="mt-4 flex flex-wrap gap-2">
										<Button onClick={saveAddress} loading={addressSearching} disabled={isLocating}>{addressSearching ? "Finding location" : validCoordinates(draftLocation.lat, draftLocation.lng) ? "Use this address" : "Find location"}</Button>
										{hasPlace && (
											<Button variant="quiet" onClick={() => {
												addressRequests.current.cancel(); setDraftLocation(serviceLocation); setAddressMatches([]); setAddressSearching(false); setIsLocating(false); setIsEditingAddress(false);
											}}>Cancel</Button>
										)}
									</div>
								</div>
							) : hasAddress ? (
								<div className="flex items-start justify-between gap-4 rounded-xl bg-mist p-4">
									<p className="min-w-0 break-words text-ink">{address}</p>
									<button type="button" onClick={() => { setDraftLocation(serviceLocation); setIsEditingAddress(true); }} className="-my-2 min-h-10 shrink-0 px-2 font-semibold text-genie hover:underline">Edit</button>
								</div>
							) : (
								<div className="flex flex-wrap gap-2"><Button variant="secondary" icon={MapPin} onClick={() => setIsEditingAddress(true)}>Enter the address</Button>{user && <Button variant="quiet" icon={Plus} onClick={() => openSaved(true)}>Add a saved address</Button>}</div>
							)}
						</Step>

						<Step n={2} title="When suits you?" hint={hasSchedule ? dateDisplay?.full : null} done={hasSchedule} nudge={nudge === "when"} nudgeText="Choose a day and a time to continue." innerRef={whenRef}>
							{!validCoordinates(serviceLocation.lat, serviceLocation.lng) ? (
								<p className="text-ink-2">Add the address first. {firstName}'s open times depend on how far away the job is.</p>
							) : slotsLoading ? (
								<div role="status" aria-label="Loading open times" className="space-y-4"><Skeleton className="h-20" /><Skeleton className="h-28" /></div>
							) : days.length === 0 ? (
								<div>
									<p className="font-semibold text-ink">No open times in the next two weeks</p>
									<p className="mt-1 text-ink-2">{firstName} may be fully booked, or may not travel to this address.</p>
									<div className="mt-3 flex flex-wrap gap-2"><Button variant="secondary" onClick={goBack}>See other providers</Button><Button variant="quiet" onClick={() => refreshAvailability()}>Check again</Button></div>
								</div>
							) : (
								<>
									<div className="flex items-center gap-2">
										<div ref={stripRef} className="no-scrollbar flex flex-1 snap-x gap-2 overflow-x-auto p-1">
											{days.map((d) => <DayChip key={d.date} day={d} selected={selectedDate === d.date} onSelect={pickDay} />)}
										</div>
										<div className="hidden flex-col gap-1 md:flex">
											<button type="button" onClick={() => scrollStrip(1)} aria-label="Later days" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-mist hover:text-ink"><ChevronRight size={18} /></button>
											<button type="button" onClick={() => scrollStrip(-1)} aria-label="Earlier days" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-mist hover:text-ink"><ChevronLeft size={18} /></button>
										</div>
									</div>
									<div className="mt-5 space-y-4">
										{!selectedDate ? <p className="text-ink-2">Choose a day to see open times.</p>
											: periodGroups.length === 0 ? <p className="text-ink-2">No open times on this day. Try another.</p>
												: periodGroups.map((g) => (
													<div key={g.key}>
														<p className="mb-2 text-[15px] font-semibold text-ink-2">{g.label}</p>
														<div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
															{g.slots.map((slot) => (
																<SlotButton key={`${slot.date}-${slot.start}-${slot.end}`} slot={slot} onSelect={pickSlot}
																	selected={(selectedTime?.start_time || selectedTime?.start) === slot.start && (selectedTime?.end_time || selectedTime?.end) === slot.end} />
															))}
														</div>
													</div>
												))}
									</div>
								</>
							)}
						</Step>

						<Step n={3} title="How do you want to pay?" done={false} innerRef={payRef}>
							<div role="radiogroup" aria-label="Payment method" className="grid gap-3 sm:grid-cols-2">
								<PayOption value="cash" current={paymentMethod} onSelect={setPaymentMethod} icon={Wallet} title="Pay after service" subtitle="Cash, once the job is done" />
								<PayOption value="online" current={paymentMethod} onSelect={setPaymentMethod} icon={CreditCard} title="Pay now" subtitle="UPI, cards and wallets" />
							</div>
							{isOnline && import.meta.env.VITE_RAZORPAY_KEY_ID?.startsWith("rzp_test_") && <TestPaymentDetails />}
							{isOnline && <p className="mt-3 text-[15px] text-ink-2">Cancel up to 2 hours before a confirmed job for a full refund. After that, 80% is refunded.</p>}
						</Step>
					</ol>
				</div>

				<aside className="hidden lg:sticky lg:top-24 lg:block" aria-label="Your booking">
					<Slip stub={<>
						<div className="flex items-end justify-between gap-4">
							<div><p className="font-bold text-ink">Total</p><p className="text-sm text-ink-2">{isOnline ? "Paid at checkout" : "Cash after the job"}</p></div>
							<p className="text-right text-3xl font-bold tracking-tight text-ink">{formatINR(provider.price)}{priceNote && <span className="block text-sm font-normal tracking-normal text-ink-2">{priceNote}</span>}</p>
						</div>
						<Button size="lg" className="mt-5 w-full" loading={isSubmitting} onClick={handleConfirm}>{confirmLabel}</Button>
						<p className="mt-3 text-center text-sm text-ink-2">{firstName} still has to accept. You'll be notified either way.</p>
					</>}>
						<p className="text-xl font-bold tracking-tight text-ink">{serviceName}</p>
						<p className="text-ink-2">with {provider.name}</p>
						<dl className="mt-5 space-y-3">
							<SummaryRow label="Where" value={hasAddress ? address : null} placeholder="Add your address" />
							<SummaryRow label="When" value={hasSchedule ? dateDisplay?.full : null} sub={hasSchedule ? timeRange : null} placeholder="Choose a day and time" />
						</dl>
					</Slip>
				</aside>
			</main>

			<div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 rounded-[1.75rem] glass-strong p-3 pl-5 lg:hidden">
				<div className="mx-auto flex max-w-xl items-center gap-4">
					<div className="min-w-0">
						<p className="text-xl font-bold leading-tight text-ink">{formatINR(provider.price)}</p>
						<p className="truncate text-sm text-ink-2">{hasSchedule ? `${dayTag(selectedDate, dateDisplay.weekday)}, ${formatTime(selectedTime.start_time || selectedTime.start)}` : isOnline ? "Pay now" : "Cash after"}</p>
					</div>
					<Button className="flex-1" loading={isSubmitting} onClick={handleConfirm}>
						{!hasPlace || isEditingAddress ? "Add address" : !hasSchedule ? "Choose a time" : confirmLabel}
					</Button>
				</div>
			</div>

			<SavedAddressesModal
				isOpen={isAddressModalOpen}
				onClose={() => setIsAddressModalOpen(false)}
				onUpdate={(list) => setSavedAddresses(list)}
				onSelect={handleSelectAddress}
				selectedId={matchedSavedAddr?.id}
				startWithAdd={addressModalStartAdd}
			/>
		</div>
	);
}
