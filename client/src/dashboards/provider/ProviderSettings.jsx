import { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
	Trash2,
	Eye,
	EyeOff,
	CheckCircle2,
	AlertTriangle,
	ChevronRight,
} from "lucide-react";
import { FadeLoader } from "react-spinners";
import api from "../../api/axiosInstance";
import { useAuth } from "../../contexts/AuthContext";
import { Avatar } from "../../ui/kit";
import ServiceBaseLocation from "../../ui/ServiceBaseLocation";
import ChangeEmail from "../../ui/ChangeEmail";
import SignedInDevices from "../../ui/SignedInDevices";
import DaysOff from "./DaysOff";
import { validCoordinates } from "../../utils/serviceLocation";

function normalizePhone(raw = "") {
	const t = raw.trim();
	if (t.startsWith("+91")) return t;
	return `+91${t.replace(/\s+/g, "")}`;
}
const PHONE_RE = /^\+91 ?[6-9]\d{9}$/;

const LOCATION_DATA = {
	Maharashtra: [
		"Mumbai",
		"Pune",
		"Nagpur",
		"Nashik",
		"Aurangabad",
		"Thane",
		"Navi Mumbai",
		"Solapur",
	],
	Delhi: ["Delhi"],
	Karnataka: ["Bangalore", "Mysuru", "Mangalore", "Hubli-Dharwad"],
	Telangana: ["Hyderabad", "Warangal"],
	Tamil_Nadu: ["Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Salem"],
	West_Bengal: ["Kolkata"],
	Gujarat: ["Ahmedabad", "Surat", "Vadodara", "Rajkot", "Bhavnagar"],
	Haryana: ["Gurugram", "Faridabad"],
	Uttar_Pradesh: [
		"Noida",
		"Ghaziabad",
		"Lucknow",
		"Kanpur",
		"Varanasi",
		"Prayagraj",
		"Agra",
		"Meerut",
		"Bareilly",
		"Aligarh",
		"Gorakhpur",
	],
	Rajasthan: ["Jaipur", "Jodhpur", "Udaipur", "Kota", "Ajmer"],
	Madhya_Pradesh: ["Bhopal", "Indore", "Jabalpur", "Gwalior"],
	Chandigarh: ["Chandigarh"],
	Punjab: ["Ludhiana", "Amritsar", "Jalandhar"],
	Uttarakhand: ["Dehradun"],
	Jammu_and_Kashmir: ["Srinagar", "Jammu"],
	Kerala: ["Kochi", "Thiruvananthapuram", "Kozhikode", "Thrissur"],
	Andhra_Pradesh: ["Visakhapatnam", "Vijayawada"],
	Bihar: ["Patna", "Gaya"],
	Jharkhand: ["Ranchi", "Jamshedpur", "Dhanbad"],
	Odisha: ["Bhubaneswar", "Cuttack", "Rourkela"],
	Assam: ["Guwahati"],
	Chhattisgarh: ["Raipur", "Bhilai"],
	Goa: ["Panaji"],
	Himachal_Pradesh: ["Shimla"],
};

// Keeps a saved place selectable even when it is not on the short list.
const withCurrent = (options, current) => (current && !options.includes(current) ? [current, ...options] : options);

function Card({
	id,
	title,
	subtitle,
	children,
}) {
	return (
		<motion.section
			id={id}
			initial={{ opacity: 0, y: 8 }}
			animate={{ opacity: 1, y: 0 }}
			className="glass  rounded-3xl p-5 md:p-7"
		>
			<div className="flex items-center gap-3 pb-5 mb-5 border-b border-line">
				<div>
					<h2 className="font-display text-2xl text-ink">{title}</h2>
					{subtitle && (
						<p className="text-[15px] text-ink-2 mt-0.5">{subtitle}</p>
					)}
				</div>
			</div>
			{children}
		</motion.section>
	);
}

const selectCls = "min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink disabled:opacity-50";

function Label({ children, ...props }) {
	return <label className="mb-1.5 block font-semibold text-ink" {...props}>{children}</label>;
}

function TextInput({ rightSlot, className = "", ...props }) {
	return (
		<div className="relative">
			<input
				className={`min-h-12 w-full rounded-xl border border-line-2 bg-sheet pl-3.5 text-ink placeholder:text-ink-3 ${rightSlot ? "pr-12" : "pr-3.5"} ${className}`}
				{...props}
			/>
			{rightSlot && (
				<div className="absolute right-1 top-1/2 -translate-y-1/2">
					{rightSlot}
				</div>
			)}
		</div>
	);
}

function Hint({ children }) {
	return (
		<p className="mt-1.5 text-[15px] text-ink-2">
			{children}
		</p>
	);
}

function SubmitBtn({ loading, saved, disabled, children }) {
	return (
		<button
			type="submit"
			disabled={loading || disabled}
			className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full jelly bg-genie px-6 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto"
		>
			{loading ? (
				<span className="inline-flex items-center justify-center w-4 h-4 scale-[0.35] origin-center -mx-1">
					<FadeLoader color="#ffffff" />
				</span>
			) : saved ? (
				<CheckCircle2 size={17} />
			) : null}
			{saved ? "Saved" : children}
		</button>
	);
}

export default function ProviderSettings() {
	const { user: authUser, syncUser, logout } = useAuth();
	const navigate = useNavigate();
	const location = useLocation();
	const phoneBoxRef = useRef(null);

	const [name, setName] = useState(authUser?.name || "");
	const [phone, setPhone] = useState(
		authUser?.phone ? normalizePhone(String(authUser.phone)) : "",
	);
	const [bio, setBio] = useState(authUser?.bio || "");
	const [state, setState] = useState("");
	const [city, setCity] = useState("");
	const [baseLocation,setBaseLocation] = useState({lat:authUser?.lat??null,lng:authUser?.lng??null,confirmed:false});
	const [photo, setPhoto] = useState(authUser?.photo || "");
	const [selectedFile, setSelectedFile] = useState(null);

	const [profileLoading, setProfileLoading] = useState(false);
	const [profileSaved, setProfileSaved] = useState(false);

	const [pwd, setPwd] = useState({ current: "", next: "", confirm: "" });
	const [showPwd, setShowPwd] = useState({
		current: false,
		next: false,
		confirm: false,
	});
	const [pwdLoading, setPwdLoading] = useState(false);
	const [pwdSaved, setPwdSaved] = useState(false);
	const [devicesKey, setDevicesKey] = useState(0);

	const [phrase, setPhrase] = useState("");
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deleteLoading, setDeleteLoading] = useState(false);
	const DAYS_OF_WEEK = [
		"Sunday",
		"Monday",
		"Tuesday",
		"Wednesday",
		"Thursday",
		"Friday",
		"Saturday",
	];

	const [schedule, setSchedule] = useState([
		{ day: 1, start: "10:00", end: "19:00", active: true },
		{ day: 2, start: "10:00", end: "19:00", active: true },
		{ day: 3, start: "10:00", end: "19:00", active: true },
		{ day: 4, start: "10:00", end: "19:00", active: true },
		{ day: 5, start: "10:00", end: "19:00", active: true },
		{ day: 6, start: "10:00", end: "19:00", active: true },
		{ day: 0, start: "10:00", end: "19:00", active: false },
	]);
	const [scheduleLoading, setScheduleLoading] = useState(false);
	// Saving is blocked until the stored hours are on screen, so defaults never replace them.
	const [scheduleState, setScheduleState] = useState("loading");
	const [scheduleRetry, setScheduleRetry] = useState(0);

	const handleScheduleToggle = (dayIndex) => {
		setSchedule((prev) =>
			prev.map((item) =>
				item.day === dayIndex ? { ...item, active: !item.active } : item,
			),
		);
	};

	const handleScheduleTimeChange = (dayIndex, field, value) => {
		setSchedule((prev) =>
			prev.map((item) =>
				item.day === dayIndex ? { ...item, [field]: value } : item,
			),
		);
	};

	const setPwdField = (k) => (e) =>
		setPwd((p) => ({ ...p, [k]: e.target.value }));
	const toggleShow = (k) => () => setShowPwd((p) => ({ ...p, [k]: !p[k] }));

	useEffect(() => {
		const fetchUserData = async () => {
			try {
				const response = await api.get("/api/auth/me");
				const fresh = response.data.user;
				if (syncUser) syncUser(fresh);
				localStorage.setItem("user", JSON.stringify(fresh));
			} catch (err) {
				console.warn("Could not refresh user:", err.message);
			}
		};
		fetchUserData();
	}, [syncUser]);

	useEffect(() => {
		if (!authUser || !Object.keys(authUser).length) return;
		setName(authUser.name || "");
		setPhone(authUser.phone ? normalizePhone(String(authUser.phone)) : "");
		setBio(authUser.bio || "");
		setPhoto(authUser.photo || "");
		const [rawCity = "", rawState = ""] = (authUser.location || "").split(",");

		const formattedState = rawState.trim().replace(/\s+/g, "_");
		setState(formattedState);
		setCity(rawCity.trim());
		// A base the provider already saved stays confirmed until they move it.
		setBaseLocation({lat:authUser.lat??null,lng:authUser.lng??null,confirmed:validCoordinates(authUser.lat,authUser.lng)});
	}, [authUser]);

	const saveSchedule = async (e) => {
		e.preventDefault();
		if (scheduleState === "loading" || scheduleState === "error") return;
		const backwards = schedule.find((s) => s.active && !(s.start && s.end && s.start < s.end));
		if (backwards) {
			toast.error(`${DAYS_OF_WEEK[backwards.day]} needs an end time after its start time`);
			return;
		}
		setScheduleLoading(true);
		try {
			const activeAvailability = schedule
				.filter((s) => s.active)
				.map((s) => ({ day: s.day, start: s.start, end: s.end }));

			const providerId = authUser?.custom_id || authUser?.id;
			await api.put(`/api/providers/v1/${providerId}`, {
				availability: activeAvailability,
			});
			setScheduleState("saved");
			toast.success("Hours saved");
		} catch (err) {
			toast.error(err.response?.data?.error || err.response?.data?.message || "Your hours didn't save. Please try again.");
		} finally {
			setScheduleLoading(false);
		}
	};

	useEffect(() => {
		const fetchExistingSchedule = async () => {
			const providerId = authUser?.custom_id || authUser?.id;
			if (!providerId) return;
			setScheduleState("loading");
			try {
				const res = await api.get(`/api/providers/v1/${providerId}`);
				const providerData = res.data?.provider || res.data;
				let dbAvailability = providerData?.availability;

				if (typeof dbAvailability === "string") {
					try {
						dbAvailability = JSON.parse(dbAvailability);
					} catch {
						dbAvailability = [];
					}
				}

				if (Array.isArray(dbAvailability) && dbAvailability.length > 0) {
					const activeDaysMap = new Map();
					dbAvailability.forEach((rule) => {
						const rawDay =
							rule?.day !== undefined ? rule.day : rule?.day_of_week;
						if (rule && rawDay !== undefined && rawDay !== null) {
							const formatTime = (t) =>
								t && typeof t === "string" ? t.slice(0, 5) : "10:00";
							activeDaysMap.set(Number(rawDay), {
								start: formatTime(rule.start || rule.start_time),
								end: formatTime(rule.end || rule.end_time),
							});
						}
					});

					setSchedule(
						[1, 2, 3, 4, 5, 6, 0].map((day) => {
							const rule = activeDaysMap.get(day);
							return {
								day,
								start: rule ? rule.start : "10:00",
								end: rule ? rule.end : "19:00",
								active: Boolean(rule),
							};
						}),
					);
					setScheduleState("saved");
				} else setScheduleState("none");
			} catch (err) {
				setScheduleState("error");
				console.warn(
					"Failed to load existing provider availability:",
					err.message,
				);
			}
		};
		fetchExistingSchedule();
	}, [authUser?.id, authUser?.custom_id, scheduleRetry]);

	useEffect(() => {
		if (location.hash === "#phone" && phoneBoxRef.current) {
			const t = setTimeout(() => {
				phoneBoxRef.current.scrollIntoView({
					behavior: "smooth",
					block: "center",
				});
				phoneBoxRef.current.querySelector("input")?.focus();
			}, 350);
			return () => clearTimeout(t);
		}
	}, [location.hash]);

	const phoneOk =
		!!phone && PHONE_RE.test(normalizePhone(phone).replace(/\s+/g, ""));

	const showPhoneWarning = () => {
		if (phoneOk) return false;
		if (!authUser?.phone) return true;
		return !PHONE_RE.test(
			normalizePhone(String(authUser.phone)).replace(/\s+/g, ""),
		);
	};

	const saveProfile = async (e) => {
		e.preventDefault();
		const normalizedPhone = normalizePhone(phone);
		if (!PHONE_RE.test(normalizedPhone.replace(/\s/g, ""))) {
			toast.error("Enter a valid Indian mobile number");
			phoneBoxRef.current?.querySelector("input")?.focus();
			return;
		}

		if(!baseLocation.confirmed || !validCoordinates(baseLocation.lat,baseLocation.lng)){toast.error("Set where you travel from before saving");return;}
		setProfileLoading(true);
		try {
			const formData = new FormData();
			formData.append("name", name);
			formData.append("phone", normalizedPhone);
			formData.append("bio", bio);

			const locationVal =
				city && state ? `${city},${state}` : authUser?.location || null;
			if (locationVal) formData.append("location", locationVal.replaceAll("_"," "));
			formData.append("lat",String(baseLocation.lat));formData.append("lng",String(baseLocation.lng));
			if (selectedFile) formData.append("photo", selectedFile);

			const response = await api.put(`/api/users/${authUser.id}`, formData, {
				headers: { "Content-Type": "multipart/form-data" },
			});

			const freshUser = response.data?.user;
			if (freshUser) syncUser(freshUser);

			setSelectedFile(null);
			setProfileSaved(true);
			toast.success("Profile saved");
			setTimeout(() => setProfileSaved(false), 3000);
		} catch (err) {
			toast.error(err.response?.data?.error || "Failed to save profile");
		} finally {
			setProfileLoading(false);
		}
	};

	const savePassword = async (e) => {
		e.preventDefault();
		if (pwd.next !== pwd.confirm) {
			toast.error("Passwords don't match");
			return;
		}
		if (pwd.next.length < 8) {
			toast.error("Use at least 8 characters");
			return;
		}
		setPwdLoading(true);
		try {
			const { data } = await api.post("/api/auth/update-password", {
				currentPassword: pwd.current,
				newPassword: pwd.next,
			});
			if (data.token) localStorage.setItem("token", data.token);
			syncUser({ isGoogleUser: false });
			setDevicesKey((n) => n + 1);
			setPwd({ current: "", next: "", confirm: "" });
			setPwdSaved(true);
			toast.success("Password updated. Your other devices were signed out.");
			setTimeout(() => setPwdSaved(false), 3000);
		} catch (err) {
			toast.error(err.response?.data?.error || "Failed to update password");
		} finally {
			setPwdLoading(false);
		}
	};

	const deleteAccount = async () => {
		if (phrase !== "DELETE MY ACCOUNT") return;
		setDeleteLoading(true);
		try {
			await api.delete(`/api/users/${authUser.id}`);
			logout();
			navigate("/");
		} catch (err) {
			toast.error(err.response?.data?.error || "Failed to delete account");
			setDeleteLoading(false);
		}
	};

	const pwdStrength = (() => {
		const v = pwd.next;
		return (
			(v.length >= 8 ? 1 : 0) +
			(/[A-Z]/.test(v) ? 1 : 0) +
			(/\d/.test(v) ? 1 : 0) +
			(/[^a-zA-Z0-9]/.test(v) ? 1 : 0)
		);
	})();
	const strengthColor =
		["bg-rust", "bg-lamp", "bg-sea", "bg-leaf"][
			pwdStrength - 1
		] || "bg-mist";

	return (
		<div className="bricolage-grotesque space-y-5 max-w-[640px]">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-line">
				<div>
					<h1 className="text-3xl text-ink sm:text-4xl">
						Settings
					</h1>
					<p className="mt-1.5 text-ink-2">
						Your public profile, working hours and password.
					</p>
				</div>
				{showPhoneWarning() && (
					<motion.button
						initial={{ opacity: 0, scale: 0.95 }}
						animate={{ opacity: 1, scale: 1 }}
						onClick={() => {
							phoneBoxRef.current?.scrollIntoView({
								behavior: "smooth",
								block: "center",
							});
							phoneBoxRef.current?.querySelector("input")?.focus();
						}}
						className="flex items-center gap-2 px-3 py-2 bg-lamp-tint border border-lamp/60 rounded-xl text-lamp-ink text-xs font-bold cursor-pointer hover:bg-lamp-tint transition-colors shrink-0"
					>
						<AlertTriangle size={12} />
						Add your phone number
						<ChevronRight size={12} />
					</motion.button>
				)}
			</div>

			<Card
				id="profile"
				title="Public profile"
				subtitle="Shown to customers who find you."
			>
				<form onSubmit={saveProfile} className="space-y-6">
					<div className="flex items-center gap-4 sm:gap-5">
						<Avatar name={name || authUser?.name || ""} photo={photo} size="h-20 w-20" className="shrink-0 text-2xl" />
						<div className="min-w-0">
							<p className="font-semibold text-ink">Profile photo</p>
							<p className="text-[15px] text-ink-2">A clear photo of your face. JPG, PNG or WEBP, up to 2 MB.</p>
							<div className="mt-2 flex flex-wrap items-center gap-2">
								<label className="inline-flex min-h-11 cursor-pointer items-center rounded-full puff px-4 text-[15px] font-semibold text-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-genie">
									{photo ? "Change photo" : "Add a photo"}
									<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
										onChange={(e) => {
											const file = e.target.files[0];
											e.target.value = "";
											if (!file) return;
											if (file.size > 2 * 1024 * 1024) { toast.error("That photo is over 2 MB. Pick a smaller one."); return; }
											setSelectedFile(file);
											setPhoto(URL.createObjectURL(file));
										}} />
								</label>
								{selectedFile && <button type="button" onClick={() => { setPhoto(authUser?.photo || ""); setSelectedFile(null); }} className="min-h-11 px-2 text-[15px] font-semibold text-rust">Undo</button>}
							</div>
						</div>
					</div>

						<div>
							<Label htmlFor="ps-name">Full name</Label>
							<TextInput
								id="ps-name"
								type="text"
								required
								minLength={3}
								placeholder="Name customers will see"
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
						</div>

					<div
						ref={phoneBoxRef}
						className={`rounded-xl p-4 border transition-all duration-300 ${phoneOk ? "border-line bg-transparent" : "border-lamp/60 bg-lamp-tint"}`}
					>
						<Label htmlFor="ps-phone">Phone number</Label>
						<TextInput
							id="ps-phone"
							type="tel"
							placeholder="+91 98765 43210"
							value={phone}
							onChange={(e) => setPhone(e.target.value)}
							className={
								!phoneOk ? "border-lamp/60 focus:border-lamp/60" : ""
							}
						/>
						<Hint>{phoneOk ? "Used to contact you about your bookings." : "Enter a 10-digit Indian mobile number starting with +91."}</Hint>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div>
							<Label htmlFor="ps-state">State</Label>
							<div className="relative">
								<select
									id="ps-state"
									value={state}
									onChange={(e) => {
										setState(e.target.value);
										setCity("");
										setBaseLocation({lat:null,lng:null,confirmed:false});
									}}
									className={selectCls}
								>
									<option value="">Select state</option>
									{withCurrent(Object.keys(LOCATION_DATA), state).map((st) => (
										<option key={st} value={st}>
											{st.replaceAll("_", " ")}
										</option>
									))}
								</select>
							</div>
						</div>
						<div>
							<Label htmlFor="ps-city">City</Label>
							<div className="relative">
								<select
									id="ps-city"
									value={city}
									disabled={!state}
									onChange={(e) => {setCity(e.target.value);setBaseLocation({lat:null,lng:null,confirmed:false});}}
									className={selectCls}
								>
									<option value="">Select city</option>
									{state &&
										withCurrent(LOCATION_DATA[state] || [], city).map((ct) => (
											<option key={ct} value={ct}>
												{ct}
											</option>
										))}
								</select>
							</div>
						</div>
					</div>

					<ServiceBaseLocation key={`${city},${state}`} value={baseLocation} onChange={setBaseLocation} />
					<div>
						<Label htmlFor="ps-bio">Bio</Label>
						<div className="relative">
							<textarea
								id="ps-bio"
								maxLength={500}
								rows={4}
								placeholder="What you do, how long you've done it, and what customers can expect"
								value={bio}
								onChange={(e) => setBio(e.target.value)}
								className="w-full resize-none rounded-xl border border-line-2 bg-sheet p-3.5 text-ink placeholder:text-ink-3"
							/>
						</div>
						<div className="flex justify-end mt-1">
							<span className="text-sm text-ink-2">
								{bio.length} / 500
							</span>
						</div>
					</div>

					<div className="flex justify-end pt-1">
						<SubmitBtn loading={profileLoading} saved={profileSaved}>
							Save changes
						</SubmitBtn>
					</div>
				</form>
			</Card>
			<Card
				id="availability"
				title="Working hours"
				subtitle="Customers can only book inside these times."
			>
				<form onSubmit={saveSchedule} className="space-y-4">
					{scheduleState === "error" && (
						<div role="alert" className="rounded-2xl bg-rust-tint p-4 text-ink">
							<p className="font-semibold">Your saved hours didn't load</p>
							<p className="mt-0.5 text-[15px]">Editing is off so nothing gets overwritten.</p>
							<button type="button" onClick={() => setScheduleRetry((n) => n + 1)} className="mt-2 min-h-10 font-semibold text-genie underline underline-offset-4">Try again</button>
						</div>
					)}
					{scheduleState === "none" && <p className="rounded-2xl bg-lamp-tint p-4 text-[15px] font-medium text-ink">You haven't saved any hours yet. Adjust these and save so customers can book you.</p>}
					<fieldset disabled={scheduleState === "loading" || scheduleState === "error"} className="space-y-2.5 disabled:opacity-50">
						{schedule.map((rule) => (
							<div
								key={rule.day}
								className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border border-line bg-white/70 p-3 sm:px-4"
							>
								<label className="flex min-h-11 cursor-pointer items-center gap-3">
									<input
										type="checkbox"
										checked={rule.active}
										onChange={() => handleScheduleToggle(rule.day)}
										className="h-5 w-5 cursor-pointer accent-genie"
									/>
									<span className="w-28 font-semibold text-ink">
										{DAYS_OF_WEEK[rule.day]}
									</span>
								</label>

								{rule.active ? (
									<div className="flex items-center gap-2">
										<input
											type="time"
											aria-label={`${DAYS_OF_WEEK[rule.day]} start time`}
											value={rule.start}
											onChange={(e) =>
												handleScheduleTimeChange(
													rule.day,
													"start",
													e.target.value,
												)
											}
											className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-2 bg-sheet px-2.5 text-ink sm:w-32 sm:flex-none"
										/>
										<span className="text-ink-2">to</span>
										<input
											type="time"
											aria-label={`${DAYS_OF_WEEK[rule.day]} end time`}
											value={rule.end}
											onChange={(e) =>
												handleScheduleTimeChange(
													rule.day,
													"end",
													e.target.value,
												)
											}
											className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-2 bg-sheet px-2.5 text-ink sm:w-32 sm:flex-none"
										/>
									</div>
								) : (
									<span className="text-[15px] text-ink-2">
										Day off
									</span>
								)}
							</div>
						))}
					</fieldset>

					<div className="flex justify-end pt-2">
						<SubmitBtn loading={scheduleLoading} disabled={scheduleState === "loading" || scheduleState === "error"}>Save hours</SubmitBtn>
					</div>
				</form>
			</Card>

			<Card id="days-off" title="Days off" subtitle="Close single days or a whole holiday. Your weekly hours stay as they are.">
				<DaysOff providerId={authUser?.custom_id || authUser?.id} />
			</Card>

			<Card id="email" title="Email" subtitle="Where we send updates about your bookings. Customers don't see it.">
				<ChangeEmail email={authUser?.email} onChanged={syncUser} />
			</Card>

			<Card
				id="password"
				title="Change password"
				subtitle="Use a strong password you don't reuse."
			>
				<form onSubmit={savePassword} className="space-y-4">
					{[
						{
							key: "current",
							label: "Current password",
							placeholder: "Your current password",
						},
						{
							key: "next",
							label: "New password",
							placeholder: "At least 8 characters",
						},
						{
							key: "confirm",
							label: "Confirm password",
							placeholder: "Repeat new password",
						},
					].filter(({ key }) => key !== "current" || !authUser?.isGoogleUser).map(({ key, label, placeholder }) => (
						<div key={key}>
							<Label htmlFor={`ps-pwd-${key}`}>{label}</Label>
							<TextInput
								id={`ps-pwd-${key}`}
								autoComplete={key === "current" ? "current-password" : "new-password"}
								type={showPwd[key] ? "text" : "password"}
								placeholder={placeholder}
								value={pwd[key]}
								onChange={setPwdField(key)}
								rightSlot={
									<button
										type="button"
										onClick={toggleShow(key)}
										aria-label={showPwd[key] ? "Hide password" : "Show password"}
										className="flex h-10 w-10 cursor-pointer items-center justify-center text-ink-2 hover:text-genie"
									>
										{showPwd[key] ? <EyeOff size={18} /> : <Eye size={18} />}
									</button>
								}
							/>
							{key === "next" && pwd.next.length > 0 && (
								<div className="flex gap-1.5 mt-2">
									{[1, 2, 3, 4].map((n) => (
										<div
											key={n}
											className={`h-[3px] flex-1 rounded-full transition-all duration-300 ${n <= pwdStrength ? strengthColor : "bg-mist"}`}
										/>
									))}
								</div>
							)}
						</div>
					))}
					<div className="flex justify-end pt-1">
						<SubmitBtn loading={pwdLoading} saved={pwdSaved}>
							Update password
						</SubmitBtn>
					</div>
				</form>
			</Card>

			<Card id="devices" title="Your devices" subtitle="Sign out anything you don't recognise, then change your password.">
				<SignedInDevices key={devicesKey} />
			</Card>

			<Card
				id="danger"
				title="Delete account"
				subtitle="This can't be undone."
			>
				<p className="mb-5 text-ink-2">
					This removes your profile, services, hours and documents for good. Past
					bookings and payments stay on record without your name.
				</p>
				{!deleteOpen ? (
					<button
						type="button"
						onClick={() => setDeleteOpen(true)}
						className="cursor-pointer flex items-center gap-2 px-4 py-2.5 bg-rust-tint hover:bg-rust-tint border border-rust/25 hover:border-rust/50 text-rust rounded-xl text-sm font-bold transition-all"
					>
						<Trash2 size={14} /> Delete provider account
					</button>
				) : (
					<AnimatePresence>
						<motion.div
							initial={{ opacity: 0, y: -6 }}
							animate={{ opacity: 1, y: 0 }}
							exit={{ opacity: 0 }}
							className="space-y-3 p-4 bg-rust-tint border border-rust/25 rounded-xl"
						>
							<p className="text-[15px] text-ink">
								Type{" "}
								<span className="font-bold font-mono">
									DELETE MY ACCOUNT
								</span>{" "}
								to confirm permanently.
							</p>
							<input
								type="text"
								placeholder="DELETE MY ACCOUNT"
								value={phrase}
								onChange={(e) => setPhrase(e.target.value)}
								className="w-full px-4 py-2.5 bg-sheet border border-rust/25 focus:border-rust/25 rounded-xl text-sm text-ink font-mono placeholder-ink-3 focus:outline-none transition-all"
							/>
							<div className="flex gap-2 pt-1">
								<button
									type="button"
									onClick={() => {
										setDeleteOpen(false);
										setPhrase("");
									}}
									className="flex-1 py-2.5 text-sm font-medium text-ink-3 bg-sheet border border-line rounded-xl hover:bg-mist transition-colors"
								>
									Cancel
								</button>
								<button
									type="button"
									disabled={phrase !== "DELETE MY ACCOUNT" || deleteLoading}
									onClick={deleteAccount}
									className="cursor-pointer flex-1 py-2.5 text-sm font-bold text-white bg-rust hover:bg-rust/90 disabled:opacity-50 rounded-xl transition-all flex items-center justify-center gap-2"
								>
									{deleteLoading ? (
										<span className="inline-flex items-center justify-center w-4 h-4 scale-[0.35] origin-center -mx-1">
											<FadeLoader color="#ffffff" />
										</span>
									) : (
										<Trash2 size={13} />
									)}{" "}
									Confirm delete
								</button>
							</div>
						</motion.div>
					</AnimatePresence>
				)}
			</Card>

		</div>
	);
}
