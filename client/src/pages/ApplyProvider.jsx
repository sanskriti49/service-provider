import { useState, useEffect, useRef } from "react";
import {
	Award,
	Check,
	ChevronLeft,
	CircleAlert,
	CreditCard,
	FileCheck,
	FileText,
	Fingerprint,
	Loader2,
	UploadCloud,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import api from "../api/axiosInstance";
import { Button, Slip } from "../ui/kit";
import { formatINR } from "../utils/format";
import ServicePicture from "../ui/ServicePicture";
import ServiceBaseLocation from "../ui/ServiceBaseLocation";
import { validCoordinates } from "../utils/serviceLocation";
import Shop from "../ui/Shop";
import { useAuth } from "../contexts/AuthContext";
import { useLocation, useNavigate } from "react-router-dom";

const DEFAULT_SERVICES = [
	{
		id: "1",
		name: "Electrical Repair",
		slug: "electrical-repair",
		category: "Repair",
	},
	{
		id: "2",
		name: "Plumbing Services",
		slug: "plumbing",
		category: "Plumbing",
	},
	{
		id: "3",
		name: "House Deep Cleaning",
		slug: "house-cleaning",
		category: "Cleaning",
	},
	{
		id: "4",
		name: "Appliance Repair",
		slug: "appliance-repair",
		category: "Appliance",
	},
	{
		id: "5",
		name: "Painting & Decorating",
		slug: "painting",
		category: "Home Improvement",
	},
	{
		id: "6",
		name: "Pest Control",
		slug: "pest-control",
		category: "Home Services",
	},
];

const DAYS = [
	{ id: 1, name: "Mon", full: "Monday" },
	{ id: 2, name: "Tue", full: "Tuesday" },
	{ id: 3, name: "Wed", full: "Wednesday" },
	{ id: 4, name: "Thu", full: "Thursday" },
	{ id: 5, name: "Fri", full: "Friday" },
	{ id: 6, name: "Sat", full: "Saturday" },
	{ id: 0, name: "Sun", full: "Sunday" },
];

const STEPS = [
	{
		label: "Details",
		title: "Tell us about yourself",
		description: "Customers see your name. Your contact details are used for bookings.",
	},
	{
		label: "Service",
		title: "What service do you offer?",
		description: "Pick your main service and set your starting rate.",
	},
	{
		label: "Schedule",
		title: "When are you available?",
		description: "Choose the days and hours you're open for bookings.",
	},
	{
		label: "Verify",
		title: "Verify your identity",
		description:
			"Add an ID or trade certificate. It's stored privately and only used for this review.",
	},
];

const KYC_DOCS = [
	{
		id: "aadhaar",
		label: "Aadhaar card",
		sub: "12-digit UIDAI ID",
		icon: Fingerprint,
		numberLabel: "Aadhaar number (12 digits)",
		placeholder: "5482 1920 4412",
	},
	{
		id: "driving_license",
		label: "Driving license",
		sub: "State transport dept.",
		icon: CreditCard,
		numberLabel: "Driving license number",
		placeholder: "MH-02-2018-0091242",
	},
	{
		id: "certificate",
		label: "Trade certificate",
		sub: "Certified professional",
		icon: Award,
		numberLabel: "Certificate or registration ID",
		placeholder: "CERT-PLUMB-90211",
	},
];

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const DEFAULT_HOURS = { start: "09:00", end: "18:00" };

// Hours bar shows 6 am to 10 pm
const WIN_START = 360;
const WIN_END = 1320;
const toMin = (t) => {
	const [h, m] = (t || "0:0").split(":").map(Number);
	return (h || 0) * 60 + (m || 0);
};
const hoursSpan = (a) => {
	const s = Math.max(toMin(a.start), WIN_START);
	const e = Math.min(toMin(a.end), WIN_END);
	return {
		left: `${((s - WIN_START) / (WIN_END - WIN_START)) * 100}%`,
		width: `${Math.max(0, ((e - s) / (WIN_END - WIN_START)) * 100)}%`,
	};
};


const focusRing =
	"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genie focus-visible:ring-offset-2";

const inputBase =
	"mt-1.5 min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 py-2.5 text-ink placeholder:text-ink-3 transition-colors hover:border-genie";

const timeInput =
	"min-h-11 rounded-xl border border-line-2 bg-sheet px-2.5 text-[15px] font-semibold text-ink hover:border-genie";

const primaryBtn = `inline-flex items-center justify-center gap-2 rounded-xl bg-genie px-7 py-3 text-base font-bold text-white shadow-soft transition-all hover:bg-genie-deep active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;

function Group({ title, hint, children }) {
	return (
		<div className="space-y-4 border-t border-line pt-7 first:border-t-0 first:pt-0">
			{title && (
				<div>
					<h3 className="text-xl font-bold tracking-tight text-ink">{title}</h3>
					{hint && <p className="mt-1 text-[15px] text-ink-2">{hint}</p>}
				</div>
			)}
			{children}
		</div>
	);
}

function Field({ id, label, optional, hint, children }) {
	return (
		<div>
			<label htmlFor={id} className="block font-semibold text-ink">
				{label}
				{optional && (
					<span className="ml-2 text-xs font-normal text-ink-3">
						(optional)
					</span>
				)}
			</label>
			{children}
			{hint && (
				<p id={`${id}-hint`} className="mt-1.5 text-xs text-ink-3">
					{hint}
				</p>
			)}
		</div>
	);
}

function OptionRow({ selected, onClick, icon, title, sub }) {
	return (
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			onClick={onClick}
			className={`relative flex w-full items-center gap-3.5 rounded-xl border-2 p-3.5 text-left transition-all ${focusRing} ${
				selected
					? "border-genie/50 bg-genie-tint shadow-soft"
					: "border-line bg-sheet hover:border-genie/50 hover:bg-mist"
			}`}
		>
			<span
				aria-hidden="true"
				className={`flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl transition-colors ${
					selected
						? "bg-genie text-white"
						: "bg-genie-tint text-genie"
				}`}
			>
				{icon}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-sm font-bold leading-snug text-ink">
					{title}
				</span>
				<span className="block text-sm text-ink-2 mt-0.5">
					{sub}
				</span>
			</span>
			{selected && (
				<span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-genie text-white">
					<Check size={12} strokeWidth={3} aria-hidden="true" />
				</span>
			)}
		</button>
	);
}

function UploadSlot({
	id,
	label,
	optional,
	url,
	uploading,
	onSelect,
	onRemove,
}) {

	return (
		<div>
			<div className="mb-1.5 text-xs font-semibold text-ink flex items-center justify-between">
				<span>{label}</span>
				{optional && (
					<span className="text-xs font-normal text-ink-3">
						(optional)
					</span>
				)}
			</div>
			{url ? (
				<div className="overflow-hidden rounded-xl border border-genie/25 bg-sheet shadow-soft">
					<div className="flex aspect-[16/10] items-center justify-center bg-genie-tint p-2">
						<div className="flex flex-col items-center gap-2 text-genie"><FileText size={32} /><span className="text-sm font-semibold">Document uploaded privately</span></div>
					</div>
					<div className="flex items-center justify-between gap-2 border-t border-line bg-sheet px-3 py-2">
						<span className="flex items-center gap-1.5 text-xs font-bold text-leaf">
							<FileCheck size={14} aria-hidden="true" /> Uploaded
						</span>
						<button
							type="button"
							onClick={onRemove}
							className="rounded-md px-2 py-0.5 text-xs font-semibold text-rust hover:bg-rust-tint transition-colors"
						>
							Remove
						</button>
					</div>
				</div>
			) : (
				<label
					htmlFor={id}
					className={`flex aspect-[16/10] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed p-3 text-center transition-all ${
						uploading
							? "border-genie/50 bg-genie-tint"
							: "border-line bg-sheet hover:border-genie/50 hover:bg-genie-tint"
					}`}
				>
					<input
						id={id}
						type="file"
						accept="image/*,.pdf"
						className="sr-only"
						disabled={uploading}
						onChange={(e) => {
							onSelect(e.target.files?.[0]);
							e.target.value = "";
						}}
					/>
					{uploading ? (
						<>
							<Loader2
								size={24}
								className="animate-spin text-genie"
								aria-hidden="true"
							/>
							<span className="text-xs font-semibold text-ink">Uploading...</span>
						</>
					) : (
						<>
							<div className="flex h-9 w-9 items-center justify-center rounded-lg bg-genie-tint text-genie">
								<UploadCloud
									size={20}
									strokeWidth={2}
									aria-hidden="true"
								/>
							</div>
							<span className="text-xs font-bold text-ink">Choose a file</span>
							<span className="text-xs text-ink-3">
								PNG, JPG, WEBP or PDF up to 5 MB
							</span>
						</>
					)}
				</label>
			)}
		</div>
	);
}


function SlipRow({ label, children }) {
	return <div className="grid grid-cols-[5rem_1fr] gap-3 text-[15px]"><dt className="text-ink-2">{label}</dt><dd className="min-w-0 font-semibold text-ink">{children}</dd></div>;
}

/** What customers will see, filled in as the form is. */
function ListingPreview({ name, service, location, rate, unit, days, done }) {
	const unset = <span className="font-normal text-ink-3">Not set yet</span>;
	return (
		<div>
		<Shop name={name} service={service} className="mb-3 w-full" />
		<Slip as="section" aria-label="Your listing preview" stub={
			<div className="flex items-baseline justify-between gap-3">
				<span className="text-ink-2">{done ? "Under review" : "Your price"}</span>
				<span className={rate > 0 ? "text-2xl font-bold text-ink" : ""}>{rate > 0 ? <>{formatINR(rate)} <span className="text-sm font-normal text-ink-2">{unit === "hourly" ? "per hour" : "per task"}</span></> : unset}</span>
			</div>
		}>
			<p className={`truncate text-xl font-bold ${name ? "text-ink" : "text-ink-3"}`}>{name || "Your name"}</p><p className="truncate text-ink-2">{service?.name || "Your service"}</p>
			<dl className="mt-5 space-y-2.5">
				<SlipRow label="Based in">{location || unset}</SlipRow>
				<SlipRow label="Open">{days.length ? DAYS.filter((d) => days.includes(d.id)).map((d) => d.name).join(", ") : unset}</SlipRow>
			</dl>
		</Slip>
		</div>
	);
}

function Progress({ current, done, onGo }) {
	return (
		<ol aria-label="Application progress" className="grid grid-cols-4 gap-2">
			{STEPS.map((s, i) => {
				const num = i + 1;
				const past = current > num;
				const active = current === num;
				const body = <>
					<span aria-hidden="true" className={`block h-1.5 rounded-full ${past ? "bg-genie" : active ? "bg-lamp" : "bg-line-2"}`} />
					<span className={`mt-2 flex items-center gap-1 text-sm ${active ? "font-bold text-ink" : "text-ink-2"}`}>{past && <Check size={13} strokeWidth={3} aria-hidden="true" className="text-genie" />}{s.label}</span>
				</>;
				return (
					<li key={s.label} aria-current={active ? "step" : undefined}>
						{past && !done ? <button type="button" onClick={() => onGo(num)} aria-label={`Back to ${s.label}`} className="block w-full rounded-md text-left hover:underline">{body}</button> : body}
					</li>
				);
			})}
		</ol>
	);
}


export default function ApplyProvider() {
	const { user } = useAuth();
	const navigate = useNavigate();
	const { state: arrival } = useLocation();
	const [draft] = useState(() => { try { return JSON.parse(sessionStorage.getItem('taskgenie:provider-application') || 'null'); } catch { return null; } });
	const [step, setStep] = useState(draft ? 4 : 1);
	const [loading, setLoading] = useState(false);
	const [uploadingDoc, setUploadingDoc] = useState({
		front: false,
		back: false,
	});
	const [successData, setSuccessData] = useState(null);
	const [errorMsg, setErrorMsg] = useState("");
	const [baseLocation, setBaseLocation] = useState(draft?.baseLocation || {
		lat: null,
		lng: null,
		confirmed: false,
	});
	const [servicesList, setServicesList] = useState(DEFAULT_SERVICES);

	const [formData, setFormData] = useState({
		name: user?.name || arrival?.name || "",
		email: user?.email || "",
		phone: user?.phone || "",
		password: "",
		location: "",
		bio: "",
		service: arrival?.service || "electrical-repair",
		price: "",
		price_unit: "fixed",
		availability: [1, 2, 3, 4, 5, 6].map((day) => ({ day, ...DEFAULT_HOURS })),
		kyc_doc_type: "aadhaar",
		kyc_doc_number: "",
		kyc_doc_front: "",
		kyc_doc_back: "",
		kyc_declaration: false,
		...(draft?.form || {}),
	});

	const reduceMotion = useReducedMotion();
	const headingRef = useRef(null);
	const errorRef = useRef(null);
	const mounted = useRef(false);
	const applicationInFlight = useRef(false);

	useEffect(() => {
		async function fetchServices() {
			try {
				const res = await api.get("/api/services/v1");
				if (Array.isArray(res.data) && res.data.length > 0) {
					setServicesList(res.data);
					setFormData((prev) => ({ ...prev, service: draft?.form?.service || res.data[0].slug }));
				}
			} catch (err) {
				console.log("Using default services list", err);
			}
		}
		fetchServices();
	}, [draft?.form?.service]);

	// Move focus to the new step heading (keyboard and screen-reader friendly)
	useEffect(() => {
		if (!mounted.current) {
			mounted.current = true;
			return;
		}
		headingRef.current?.focus();
	}, [step, successData]);

	// Bring new errors into view
	useEffect(() => {
		if (errorMsg)
			errorRef.current?.scrollIntoView({
				block: "nearest",
				behavior: "smooth",
			});
	}, [errorMsg]);

	const handleInputChange = (field, value) => {
		setErrorMsg("");
		setFormData((prev) => ({ ...prev, [field]: value }));
		if (field === "location")
			setBaseLocation({ lat: null, lng: null, confirmed: false });
	};

	const handleFileUpload = async (side, file) => {
		if (!file) return;
		if (!user || user.role !== 'provider') {
			const form = { ...formData, password: '', kyc_doc_number: '', kyc_doc_front: '', kyc_doc_back: '', kyc_declaration: false };
			try { sessionStorage.setItem('taskgenie:provider-application', JSON.stringify({ form, baseLocation })); } catch { setErrorMsg('Your browser could not save the draft. Sign in and re-enter your application.'); return; }
			setErrorMsg('Sign in with a provider account, then select the document again.');
			if (!user) navigate('/login?returnTo=application');
			return;
		}
		if (file.size > MAX_UPLOAD_BYTES) {
			setErrorMsg(
				"That file is larger than 5 MB. Please choose a smaller one.",
			);
			return;
		}
		setUploadingDoc((prev) => ({ ...prev, [side]: true }));
		setErrorMsg("");
		try {
			const uploadData = new FormData();
			uploadData.append("document", file);
			const res = await api.post("/api/providers/upload-kyc", uploadData, {
				headers: { "Content-Type": "multipart/form-data" },
			});
			if (res.data?.url) {
				handleInputChange(
					side === "front" ? "kyc_doc_front" : "kyc_doc_back",
					res.data.url,
				);
			}
		} catch (err) {
			setErrorMsg(
				err.response?.data?.error ||
					"Failed to upload verification document. Please try again.",
			);
		} finally {
			setUploadingDoc((prev) => ({ ...prev, [side]: false }));
		}
	};

	const toggleDayAvailability = (dayId) => {
		setErrorMsg("");
		setFormData((prev) => {
			const exists = prev.availability.find((a) => a.day === dayId);
			return {
				...prev,
				availability: exists
					? prev.availability.filter((a) => a.day !== dayId)
					: [...prev.availability, { day: dayId, ...DEFAULT_HOURS }],
			};
		});
	};

	const applyDayPreset = (dayIds) => {
		setErrorMsg("");
		setFormData((prev) => ({
			...prev,
			availability: dayIds.map(
				(day) =>
					prev.availability.find((a) => a.day === day) || {
						day,
						...DEFAULT_HOURS,
					},
			),
		}));
	};

	const handleTimeChange = (dayId, type, val) => {
		setErrorMsg("");
		setFormData((prev) => ({
			...prev,
			availability: prev.availability.map((a) =>
				a.day === dayId ? { ...a, [type]: val } : a,
			),
		}));
	};

	const handleNextStep = () => {
		if (step === 1) {
			if (
				!baseLocation.confirmed ||
				!validCoordinates(baseLocation.lat, baseLocation.lng)
			) {
				setErrorMsg(
					"Confirm your service base so nearby customers can find you",
				);
				return;
			}
			if (!formData.name || formData.name.trim().length < 3) {
				setErrorMsg("Please enter your full name (at least 3 letters)");
				return;
			}
			if (!formData.email || !formData.email.includes("@")) {
				setErrorMsg("Please enter a valid email address");
				return;
			}
			if (!formData.phone || !/^\+91 ?[6-9]\d{9}$/.test(formData.phone)) {
				setErrorMsg(
					"Enter a valid Indian phone number (+91 followed by 10 digits)",
				);
				return;
			}
		} else if (step === 2) {
			if (!formData.service) {
				setErrorMsg("Please select a primary service");
				return;
			}
			if (!formData.price || Number(formData.price) <= 0) {
				setErrorMsg("Please enter a valid starting service rate");
				return;
			}
		} else if (step === 3) {
			if (!formData.availability || formData.availability.length === 0) {
				setErrorMsg("Please select at least one working day in your schedule");
				return;
			}
			const badDay = formData.availability.find((a) => a.start >= a.end);
			if (badDay) {
				const day = DAYS.find((d) => d.id === badDay.day);
				setErrorMsg(
					`On ${day?.full}, the end time must be later than the start time`,
				);
				return;
			}
		}
		setErrorMsg("");
		setStep((s) => Math.min(s + 1, 4));
	};

	const goToStep = (target) => {
		setErrorMsg("");
		setStep(target);
	};

	const handleSubmit = async (e) => {
		e.preventDefault();
		if (applicationInFlight.current) return;

		// Pressing Enter on steps 1-3 should move forward, not submit
		if (step < 4) {
			handleNextStep();
			return;
		}

		setErrorMsg("");
		if (!user || user.role !== 'provider') { setErrorMsg('Sign in with a provider account and upload your document before submitting.'); return; }
		if (user.email && formData.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) { setErrorMsg('Use the email address on your provider account.'); setStep(1); return; }

		if (!formData.kyc_doc_type) {
			setErrorMsg(
				"Please select a government ID document type for KYC verification.",
			);
			return;
		}
		if (!formData.kyc_doc_number || formData.kyc_doc_number.trim().length < 4) {
			setErrorMsg("Please enter your valid identification document number.");
			return;
		}
		if (!formData.kyc_doc_front) { setErrorMsg('Upload the front of your document before submitting.'); return; }
		if (['aadhaar', 'driving_license'].includes(formData.kyc_doc_type) && !formData.kyc_doc_back) { setErrorMsg('Upload the back of your document before submitting.'); return; }
		if (uploadingDoc.front || uploadingDoc.back) { setErrorMsg('Please wait for uploads to finish.'); return; }
		if (!formData.kyc_declaration) {
			setErrorMsg(
				"Please accept the background verification consent declaration.",
			);
			return;
		}

		if (
			!baseLocation.confirmed ||
			!validCoordinates(baseLocation.lat, baseLocation.lng)
		) {
			setStep(1);
			setErrorMsg("Confirm your service base before submitting");
			return;
		}
		applicationInFlight.current = true;
		setLoading(true);

		try {
			const payload = {
				name: formData.name,
				email: formData.email.toLowerCase(),
				phone: formData.phone.trim(),
				location: formData.location,
				lat: Number(baseLocation.lat),
				lng: Number(baseLocation.lng),
				bio: formData.bio,
				service: formData.service,
				price: Number(formData.price),
				price_unit: formData.price_unit,
				availability: formData.availability,
				kyc_doc_type: formData.kyc_doc_type,
				kyc_doc_number: formData.kyc_doc_number.trim(),
				kyc_doc_front: formData.kyc_doc_front || null,
				kyc_doc_back: formData.kyc_doc_back || null,
				kyc_declaration: true,
			};

			const res = await api.post("/api/providers/v1", payload);
			try { sessionStorage.removeItem('taskgenie:provider-application'); } catch { /* Nothing else to clear. */ }
			setSuccessData(res.data);
		} catch (err) {
			const errorText =
				err.response?.data?.error ||
				err.response?.data?.message ||
				err.message ||
				"Failed to submit provider application";
			setErrorMsg(errorText);
		} finally {
			applicationInFlight.current = false;
			setLoading(false);
		}
	};

	const meta = STEPS[step - 1];
	const current = successData ? STEPS.length + 1 : step;
	const selectedDoc = KYC_DOCS.find((d) => d.id === formData.kyc_doc_type);
	const selectedService = servicesList.find((s) => s.slug === formData.service);
	const isUploading = uploadingDoc.front || uploadingDoc.back;
	const priceNumber = Number(formData.price);
	const activeDays = formData.availability.map((a) => a.day);

	const isProvider = user?.role === "provider";

	return (
		<div className="mx-auto max-w-6xl px-4 pb-20 pt-8 text-ink sm:px-6 sm:pt-12 lg:px-8">
			<header className="max-w-2xl">
				<h1 className="text-4xl sm:text-5xl">Offer your skills on TaskGenie</h1>
				<p className="mt-3 text-lg text-ink-2">It's free to apply. You set your price and hours, and we review your ID before customers can book you.</p>
			</header>

			{!isProvider && !successData && (
				<div className="mt-6 flex flex-col gap-4 rounded-2xl border border-lamp bg-lamp-tint p-5 sm:flex-row sm:items-center">
					<div className="flex-1"><p className="font-bold text-ink">{user ? "You're signed in as a customer" : "You'll need a provider account to finish"}</p>
						<p className="text-[15px] text-ink-2">{user ? "Use a separate provider account to send an application." : "Create one first and your details are filled in for you."}</p></div>
					{!user && <div className="flex gap-2"><Button to="/sign-up" size="sm">Create account</Button><Button to="/login" variant="secondary" size="sm">Log in</Button></div>}
				</div>
			)}

			<div className="mt-8 grid items-start gap-8 lg:grid-cols-[1fr_21rem]">
				<main className="min-w-0 rounded-3xl glass p-5 sm:p-8">
					<Progress current={current} done={Boolean(successData)} onGo={goToStep} />
					<div className="mt-8">
						{successData ? (
							<motion.div
								initial={reduceMotion ? false : { opacity: 0, y: 8 }}
								animate={{ opacity: 1, y: 0 }}
								transition={{ duration: 0.25 }}
								className="py-6"
							>
								<span className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-leaf text-white"><Check size={26} strokeWidth={3} aria-hidden="true" /></span>
								<h2
									ref={headingRef}
									tabIndex={-1}
									className="text-3xl text-ink focus:outline-none sm:text-4xl font-display"
								>
									Application submitted
								</h2>
								<p className="mt-2 text-base leading-relaxed text-ink-2">
									Keep your provider ID. You can use it to sign in and when you contact support.
								</p>

								<div className="mt-6 inline-block rounded-xl bg-mist px-5 py-4"><p className="text-sm text-ink-2">Your provider ID</p><p className="text-2xl font-bold text-ink">{successData.custom_id}</p></div>

								<h3 className="mt-10 text-xl font-bold tracking-tight text-ink">
									What happens next
								</h3>
								<ol className="mt-4 space-y-3">
									{[
										"We review your documents",
										"You're notified when there's a decision",
										"Customers near you can start booking",
									].map((text, i) => (
										<li key={text} className="flex items-center gap-3.5">
											<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-genie/50 text-sm font-bold text-genie">
												{i + 1}
											</span>
											<span className="text-sm font-medium text-ink">{text}</span>
										</li>
									))}
								</ol>

								<button
									type="button"
									onClick={() => (window.location.href = "/provider/dashboard")}
									className={`${primaryBtn} mt-8`}
								>
									Go to dashboard
								</button>
							</motion.div>
						) : (
							<form onSubmit={handleSubmit} noValidate>
								<header className="mb-8">
									<div className="flex items-start justify-between gap-4">
										<div>
											<span className="text-[15px] text-ink-2">Step {step} of 4</span>
											<h2
												ref={headingRef}
												tabIndex={-1}
												className="text-2xl leading-tight text-ink focus:outline-none sm:text-3xl mt-1 font-display"
											>
												{meta.title}
											</h2>
										</div>
									</div>
									<p className="mt-2 text-sm leading-relaxed text-ink-2">
										{meta.description}
									</p>
								</header>

								{errorMsg && (
									<div
										ref={errorRef}
										role="alert"
										className="mb-6 flex items-start gap-2.5 rounded-xl border border-rust/25 bg-rust-tint px-4 py-3 text-sm font-medium text-rust"
									>
										<CircleAlert
											size={18}
											className="mt-0.5 shrink-0 text-rust"
											aria-hidden="true"
										/>
										<span>{errorMsg}</span>
									</div>
								)}

								<motion.div
									key={step}
									initial={reduceMotion ? false : { opacity: 0 }}
									animate={{ opacity: 1 }}
									transition={{ duration: 0.2 }}
									className="space-y-7"
								>
									{step === 1 && (
										<>
											<Group>
												<div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
													<Field id="name" label="Full name">
														<input
															id="name"
															type="text"
															required
															autoComplete="name"
															placeholder="Rahul Sharma"
															value={formData.name}
															onChange={(e) =>
																handleInputChange("name", e.target.value)
															}
															className={inputBase}
														/>
													</Field>
													<Field id="email" label="Email address">
														<input
															id="email"
															type="email"
															required
															autoComplete="email"
															placeholder="rahul@example.com"
															value={formData.email}
															onChange={(e) =>
																handleInputChange("email", e.target.value)
															}
															className={inputBase}
														/>
													</Field>
													<Field
														id="phone"
														label="Mobile number"
														hint="Start with +91, then your 10-digit number"
													>
														<input
															id="phone"
															type="tel"
															inputMode="tel"
															required
															autoComplete="tel"
															placeholder="+91 9876543210"
															aria-describedby="phone-hint"
															value={formData.phone}
															onChange={(e) =>
																handleInputChange("phone", e.target.value)
															}
															className={inputBase}
														/>
													</Field>
												</div>
											</Group>

											<Group
												title="Where you work"
												hint="Customers near this spot will find you first."
											>
												<Field id="location" label="City or region" optional>
													<input
														id="location"
														type="text"
														autoComplete="address-level2"
														placeholder="Mumbai, Maharashtra"
														value={formData.location}
														onChange={(e) =>
															handleInputChange("location", e.target.value)
														}
														className={inputBase}
													/>
												</Field>
												<ServiceBaseLocation key={formData.location} defaultSearch={formData.location} value={baseLocation} onChange={setBaseLocation} />
											</Group>

											<Group title="About you">
												<Field id="bio" label="Your experience" optional>
													<textarea
														id="bio"
														rows={3}
														maxLength={500}
														placeholder="Licensed electrician with 6+ years of residential repair experience..."
														value={formData.bio}
														onChange={(e) =>
															handleInputChange("bio", e.target.value)
														}
														className={`${inputBase} resize-none`}
													/>
													<p className="mt-1 text-right text-xs text-ink-3">
														{formData.bio.length}/500
													</p>
												</Field>
											</Group>
										</>
									)}

									{step === 2 && (
										<>
											<Group title="Primary service">
												<div
													role="radiogroup"
													aria-label="Primary service"
													className="grid gap-3 sm:grid-cols-2"
												>
													{servicesList.map((s) => (
														<OptionRow
															key={s.slug}
															selected={formData.service === s.slug}
															onClick={() =>
																handleInputChange("service", s.slug)
															}
															icon={<ServicePicture service={s} className="h-full w-full rounded-xl" />}
															title={s.name}
															sub={s.category}
														/>
													))}
												</div>
											</Group>

											<Group title="Your rate">
												<div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
													<Field
														id="price"
														label="Starting rate"
														hint={
															priceNumber > 0
																? `Customers will see ₹${priceNumber.toLocaleString("en-IN")} ${formData.price_unit === "hourly" ? "per hour" : "per task"}`
																: undefined
														}
													>
														<div className="relative">
															<span
																aria-hidden="true"
																className="pointer-events-none absolute left-4 top-1/2 -mt-px text-xl font-bold text-ink-2"
															>
																₹
															</span>
															<input
																id="price"
																type="number"
																inputMode="numeric"
																min="0"
																required
																aria-describedby="price-hint"
																value={formData.price}
																onChange={(e) =>
																	handleInputChange("price", e.target.value)
																}
																className={`${inputBase} pl-9 text-xl font-bold`}
															/>
														</div>
													</Field>

													<div>
														<p
															id="unit-label"
															className="mb-1.5 text-sm font-semibold text-ink"
														>
															Charge
														</p>
														<div
															role="radiogroup"
															aria-labelledby="unit-label"
															className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-mist p-1"
														>
															{[
																{ id: "fixed", label: "Per task" },
																{ id: "hourly", label: "Per hour" },
															].map((u) => {
																const selected = formData.price_unit === u.id;
																return (
																	<button
																		key={u.id}
																		type="button"
																		role="radio"
																		aria-checked={selected}
																		onClick={() =>
																			handleInputChange("price_unit", u.id)
																		}
																		className={`min-h-10 px-3 text-[15px] font-bold rounded-lg transition-all ${
																			selected
																				? "bg-sheet text-genie shadow-soft"
																				: "text-ink-2 hover:text-ink"
																		}`}
																	>
																		{u.label}
																	</button>
																);
															})}
														</div>
													</div>
												</div>
											</Group>
										</>
									)}

									{step === 3 && (
										<>
											<Group title="Working days">
												<div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
													{DAYS.map((d) => {
														const on = activeDays.includes(d.id);
														return (
															<button
																key={d.id}
																type="button"
																aria-pressed={on}
																aria-label={d.full}
																onClick={() => toggleDayAvailability(d.id)}
																className={`flex h-13 sm:h-14 flex-col items-center justify-center rounded-xl border text-sm font-bold transition-all ${focusRing} ${
																	on
																		? "border-genie/50 bg-genie text-white shadow-soft"
																		: "border-line bg-sheet text-ink-2 hover:border-genie/50"
																}`}
															>
																<span>{d.name}</span>
															</button>
														);
													})}
												</div>
												<p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
													<span className="font-semibold text-ink">Quick set:</span>
													{[
														{ label: "Mon to Fri", days: [1, 2, 3, 4, 5] },
														{ label: "Mon to Sat", days: [1, 2, 3, 4, 5, 6] },
														{ label: "Every day", days: [1, 2, 3, 4, 5, 6, 0] },
													].map((p) => (
														<button
															key={p.label}
															type="button"
															onClick={() => applyDayPreset(p.days)}
															className="min-h-10 px-1 text-[15px] font-semibold text-genie hover:underline"
														>
															{p.label}
														</button>
													))}
												</p>
											</Group>

											<Group
												title="Hours"
												hint="Set the same or different hours for each day. Bars show 6 am to 10 pm."
											>
												{formData.availability.length === 0 ? (
													<p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-ink-3">
														Tap a day above to set your hours.
													</p>
												) : (
													<ul className="divide-y divide-line border-y border-line">
														{DAYS.filter((d) => activeDays.includes(d.id)).map(
															(d) => {
																const rule = formData.availability.find(
																	(a) => a.day === d.id,
																);
																return (
																	<li
																		key={d.id}
																		className="grid items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[6.5rem_1fr_auto]"
																	>
																		<span className="text-sm font-bold text-ink">
																			{d.full}
																		</span>
																		<div
																			aria-hidden="true"
																			className="relative hidden h-2 rounded-full bg-mist sm:block"
																		>
																			<span
																				className="absolute inset-y-0 rounded-full bg-genie transition-[left,width] duration-200"
																				style={hoursSpan(rule)}
																			/>
																		</div>
																		<div className="flex items-center gap-2">
																			<input
																				type="time"
																				aria-label={`${d.full} start time`}
																				value={rule.start}
																				onChange={(e) =>
																					handleTimeChange(
																						d.id,
																						"start",
																						e.target.value,
																					)
																				}
																				className={timeInput}
																			/>
																			<span className="text-xs text-ink-3">
																				to
																			</span>
																			<input
																				type="time"
																				aria-label={`${d.full} end time`}
																				value={rule.end}
																				onChange={(e) =>
																					handleTimeChange(
																						d.id,
																						"end",
																						e.target.value,
																					)
																				}
																				className={timeInput}
																			/>
																		</div>
																	</li>
																);
															},
														)}
													</ul>
												)}
											</Group>
										</>
									)}

									{step === 4 && (
										<>
											<Group title="Identification document">
												<div
													role="radiogroup"
													aria-label="Identification document"
													className="grid gap-2.5 sm:grid-cols-3"
												>
													{KYC_DOCS.map((doc) => {
														const Icon = doc.icon;
														return (
															<OptionRow
																key={doc.id}
																selected={formData.kyc_doc_type === doc.id}
																onClick={() =>
																	handleInputChange("kyc_doc_type", doc.id)
																}
																icon={<Icon size={18} strokeWidth={2} />}
																title={doc.label}
																sub={doc.sub}
															/>
														);
													})}
												</div>
												<Field
													id="kyc_doc_number"
													label={selectedDoc.numberLabel}
												>
													<input
														id="kyc_doc_number"
														type="text"
														autoComplete="off"
														value={formData.kyc_doc_number}
														onChange={(e) =>
															handleInputChange(
																"kyc_doc_number",
																e.target.value,
															)
														}
														placeholder={selectedDoc.placeholder}
														className={`${inputBase} `}
													/>
												</Field>
											</Group>

											<Group
												title="Upload your document"
												hint="A clear photo or scan works best."
											>
												<div className="grid gap-4 sm:grid-cols-2">
													<UploadSlot
														id="kyc-front"
														label="Front"
														url={formData.kyc_doc_front}
														uploading={uploadingDoc.front}
														onSelect={(file) => handleFileUpload("front", file)}
														onRemove={() =>
															handleInputChange("kyc_doc_front", "")
														}
													/>
													<UploadSlot
														id="kyc-back"
														label="Back"
																						optional={!['aadhaar', 'driving_license'].includes(formData.kyc_doc_type)}
														url={formData.kyc_doc_back}
														uploading={uploadingDoc.back}
														onSelect={(file) => handleFileUpload("back", file)}
														onRemove={() =>
															handleInputChange("kyc_doc_back", "")
														}
													/>
												</div>
											</Group>

											<label
												htmlFor="kyc_declaration"
												className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-all ${
													formData.kyc_declaration
														? "border-genie/50 bg-genie-tint"
														: "border-line hover:border-line-2"
												}`}
											>
												<input
													type="checkbox"
													id="kyc_declaration"
													checked={formData.kyc_declaration}
													onChange={(e) =>
														handleInputChange(
															"kyc_declaration",
															e.target.checked,
														)
													}
													className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-genie"
												/>
												<span className="text-[15px] leading-relaxed text-ink">
													I confirm these details and documents are mine and
																					authentic. I consent to TaskGenie reviewing them for my{" "}
													<strong className="font-bold text-ink">ID verified</strong> mark.
												</span>
											</label>
										</>
									)}
								</motion.div>

								<div className="mt-10 flex items-center justify-between gap-4 border-t border-line pt-6">
									{step > 1 ? (
										<button
											type="button"
											onClick={() => goToStep(step - 1)}
											className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-bold text-ink-2 hover:text-genie-deep transition-colors"
										>
											<ChevronLeft size={18} aria-hidden="true" /> Back
										</button>
									) : (
										<span />
									)}

									{step < STEPS.length ? (
										<button
											type="button"
											onClick={handleNextStep}
											className={primaryBtn}
										>
											Next: {STEPS[step].label}
										</button>
									) : (
										<button
											type="submit"
											disabled={loading || isUploading}
											className={primaryBtn}
										>
											{loading && (
												<Loader2
													size={18}
													className="animate-spin"
													aria-hidden="true"
												/>
											)}
											{loading ? "Submitting..." : "Submit application"}
										</button>
									)}
								</div>
							</form>
						)}
					</div>
				</main>
				<aside className="hidden lg:sticky lg:top-24 lg:block">
					<p className="mb-3 font-bold text-ink">What customers will see</p>
					<ListingPreview name={formData.name} service={selectedService} location={formData.location} rate={priceNumber} unit={formData.price_unit} days={activeDays} done={Boolean(successData)} />
				</aside>
			</div>
		</div>
	);
}
