import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MotionConfig, motion } from "framer-motion";
import {
	ArrowLeft,
	ArrowUpRight,
	Bell,
	CalendarCheck,
	Check,
	CheckCircle2,
	ChevronRight,
	Clock,
	Copy,
	HelpCircle,
	LogOut,
	Mail,
	MapPin,
	MessageSquare,
	Pencil,
	Phone,
	Plus,
	Settings,
	Share2,
	Sparkles,
	Users,
	Wallet,
	Zap,
} from "lucide-react";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import { useAuth } from "../../contexts/AuthContext";
import ConfirmDialog from "../../ui/ConfirmDialog";
import { Avatar } from "../../ui/kit";
import Logo from "../../ui/Logo";
import { formatTime } from "../../utils/format";
import SavedAddressesModal from "./SavedAddressesModal";
import SavedPaymentsModal from "./SavedPaymentsModal";
import FeedbackModal from "./FeedbackModal";
import ReferralModal from "./ReferralModal";


const formatINR = (n) =>
	new Intl.NumberFormat("en-IN", {
		style: "currency",
		currency: "INR",
		maximumFractionDigits: 0,
	}).format(n || 0);

const ACTIVE_STATUSES = ["pending", "booked", "confirmed", "in_progress"];

const STATUS = {
	pending: { label: "Pending", dot: "bg-lamp", text: "text-lamp-ink" },
	booked: { label: "Confirmed", dot: "bg-genie", text: "text-genie" },
	confirmed: {
		label: "Confirmed",
		dot: "bg-genie",
		text: "text-genie",
	},
	in_progress: {
		label: "In progress",
		dot: "bg-sea",
		text: "text-sea",
	},
};

const bookingTime = (b) => {
	const d = b?.date ? new Date(b.date) : null;
	return d && !isNaN(d) ? d.getTime() : Infinity;
};

const sortSoonest = (a, b) =>
	bookingTime(a) - bookingTime(b) ||
	String(a.start_time || "").localeCompare(String(b.start_time || ""));

const startOfDay = (d) => {
	const x = new Date(d);
	x.setHours(0, 0, 0, 0);
	return x.getTime();
};

function relativeDay(dateStr) {
	const d = dateStr ? new Date(dateStr) : null;
	if (!d || isNaN(d)) return "Scheduled";
	const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
	if (diff === 0) return "Today";
	if (diff === 1) return "Tomorrow";
	if (diff > 1 && diff < 7) return `In ${diff} days`;
	return d.toLocaleDateString("en-IN", {
		weekday: "short",
		day: "numeric",
		month: "short",
	});
}

const primaryBtn =
	"bg-genie text-white font-semibold hover:bg-genie-deep transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie";

const containerVariants = {
	hidden: {},
	show: { transition: { staggerChildren: 0.07, delayChildren: 0.02 } },
};
const itemVariants = {
	hidden: { opacity: 0, y: 12 },
	show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: "easeOut" } },
};

/* One meaning-colour per icon chip, same tones as the dashboard */
const TONES = {
	sky: "bg-sea-tint text-sea",
	emerald: "bg-leaf-tint text-leaf",
	amber: "bg-lamp-tint text-lamp-ink",
	violet: "bg-genie-tint text-genie",
	fuchsia: "bg-genie-tint text-genie",
};


function Fact({ label, children }) {
	return (
		<div className="min-w-0">
			<dt className="text-xs text-ink-3">{label}</dt>
			<dd className="mt-1.5 text-sm text-ink">{children}</dd>
		</div>
	);
}

/** Customer identity as a ticket, echoing the booking page's summary ticket. */
function IdentityTicket({ user }) {
	const [copied, setCopied] = useState(false);

	const handleCopy = useCallback(async () => {
		if (!user?.custom_id) return;
		try {
			await navigator.clipboard.writeText(user.custom_id);
			setCopied(true);
			toast.success("Customer ID copied");
			setTimeout(() => setCopied(false), 2000);
		} catch {
			toast.error("Couldn't copy. Select the ID and copy it by hand.");
		}
	}, [user?.custom_id]);

	const joined = user?.created_at ? new Date(user.created_at) : null;
	const joinedLabel =
		joined && !isNaN(joined)
			? joined.toLocaleDateString("en-IN", { month: "long", year: "numeric" })
			: "–";

	return (
		<div className="relative rounded-3xl glass h-full">
			<div className="p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-5">
				<Avatar name={user?.name || "?"} photo={user?.photo} size="h-24 w-24" />

				<div className="min-w-0 flex-1">
					<h2 className="font-display text-2xl sm:text-3xl font-bold text-ink tracking-tight truncate">
						{user?.name || "Customer"}
					</h2>
					<div className="mt-2 flex flex-col gap-1 text-sm text-ink-2">
						{user?.email && (
							<p className="flex items-center gap-2 min-w-0">
								<Mail size={14} className="shrink-0 text-ink-3" />
								<span className="truncate">{user.email}</span>
							</p>
						)}
						{user?.phone && (
							<p className="flex items-center gap-2">
								<Phone size={14} className="shrink-0 text-ink-3" />
								{user.phone}
							</p>
						)}
					</div>
				</div>

				<Link
					to="/account/settings"
					className="self-start sm:self-center h-9 px-3.5 inline-flex items-center gap-2 rounded-lg border border-line-2 text-sm text-ink hover:bg-mist hover:text-ink transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie"
				>
					<Pencil size={14} />
					Edit profile
				</Link>
			</div>

			{/* Perforation */}
			<div className="relative">
				<div className="mx-6 border-t border-dashed border-line-2" />
			</div>

			<dl className="p-6 sm:p-7 grid grid-cols-1 sm:grid-cols-3 gap-5">
				<Fact label="Customer ID">
					{user?.custom_id ? (
						<button
							type="button"
							onClick={handleCopy}
							aria-label="Copy customer ID"
							className="group inline-flex items-center gap-2 max-w-full text-ink hover:text-genie-deep transition-colors"
						>
							<span className="font-mono truncate">{user.custom_id}</span>
							{copied ? (
								<Check size={13} className="shrink-0 text-leaf" />
							) : (
								<Copy
									size={13}
									className="shrink-0 text-ink-3 group-hover:text-genie-deep transition-colors"
								/>
							)}
						</button>
					) : (
						<span className="text-ink-3">Not assigned</span>
					)}
				</Fact>
				<Fact label="Member since">{joinedLabel}</Fact>
				<Fact label="Location">
					{user?.location ? (
						<span className="inline-flex items-center gap-1.5">
							<MapPin size={13} className="text-genie shrink-0" />
							{user.location}
						</span>
					) : (
						<span className="text-ink-3">Not set</span>
					)}
				</Fact>
			</dl>
		</div>
	);
}

/** The one booking that matters right now, or a nudge to make one. */
function UpNextCard({ booking, loading }) {
	if (loading) {
		return (
			<div className="h-full min-h-[220px] rounded-3xl glass animate-pulse" />
		);
	}

	if (!booking) {
		return (
			<div className="h-full flex flex-col justify-between gap-6 rounded-3xl glass p-6">
				<div>
					<span className="w-10 h-10 rounded-xl bg-genie-tint text-genie flex items-center justify-center">
						<Sparkles size={18} />
					</span>
					<p className="mt-4 text-sm font-medium text-ink">
						Nothing scheduled
					</p>
					<p className="mt-1 text-sm text-ink-3">
						Compare local providers by price, rating and distance.
					</p>
				</div>
				<Link
					to="/services"
					className={`h-10 px-4 inline-flex items-center justify-center gap-2 rounded-full text-sm ${primaryBtn}`}
				>
					<Plus size={15} />
					Book a service
				</Link>
			</div>
		);
	}

	const st = STATUS[booking.status] || STATUS.pending;
	const provider = booking.provider?.name || booking.provider_name;

	return (
		<div className="relative overflow-hidden h-full flex flex-col justify-between gap-6 rounded-3xl glass-tint bg-lilac p-6">
			<div className="relative">
				<div className="flex items-center justify-between gap-3">
					<p className="inline-flex items-center gap-2 text-sm font-medium text-genie">
						<Clock size={14} />
						Up next
					</p>
					<span className="text-sm font-medium text-lamp-ink">
						{relativeDay(booking.date)}
					</span>
				</div>
				<h3 className="mt-4 font-display text-xl font-bold text-ink leading-snug">
					{booking.service_name || "Home service"}
				</h3>
				<p className="mt-1 text-sm text-ink-2 truncate">
					{[formatTime(booking.start_time), provider].filter(Boolean).join(", ")}
				</p>
				<span
					className={`mt-3 inline-flex items-center gap-1.5 text-xs ${st.text}`}
				>
					<span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
					{st.label}
				</span>
			</div>
			<Link
				to="/dashboard/bookings"
				className="relative h-10 px-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-2 text-sm font-medium text-ink hover:bg-mist transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie"
			>
				View booking
				<ChevronRight size={15} />
			</Link>
		</div>
	);
}

function Stat({ label, value, hint, icon: Icon, tone, to, loading }) {
	const inner = (
		<div className="h-full p-4 rounded-3xl glass transition-all duration-200 group-hover:-translate-y-0.5 group-hover:bg-mist">
			<div className="flex items-center justify-between">
				<span
					className={`w-8 h-8 rounded-lg flex items-center justify-center ${TONES[tone]}`}
				>
					<Icon size={15} />
				</span>
				{to && (
					<ArrowUpRight
						size={14}
						className="text-ink-3 group-hover:text-ink transition-colors"
					/>
				)}
			</div>
			{loading ? (
				<div className="mt-4 h-8 w-16 rounded bg-mist animate-pulse" />
			) : (
				<p className="mt-4 font-display text-3xl font-bold tabular-nums text-ink truncate">
					{value}
				</p>
			)}
			<p className="mt-1 text-sm text-ink-2">{label}</p>
			<p className="mt-0.5 text-xs text-ink-3">{hint}</p>
		</div>
	);
	return to ? (
		<Link
			to={to}
			className="group block h-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie rounded-xl"
		>
			{inner}
		</Link>
	) : (
		<div className="group h-full">{inner}</div>
	);
}

/** A shortcut row. Real links navigate; unbuilt ones show as "Soon" instead of doing nothing. */
function MenuRow({ icon: Icon, title, desc, tone, to, onClick, soon, danger }) {
	const body = (
		<>
			<span
				className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center ${
					danger ? "bg-rust-tint text-rust" : TONES[tone]
				}`}
			>
				<Icon size={16} />
			</span>
			<span className="min-w-0 flex-1 text-left">
				<span
					className={`block text-sm font-medium ${danger ? "text-rust" : "text-ink"}`}
				>
					{title}
				</span>
				<span className="block text-xs text-ink-3 truncate">{desc}</span>
			</span>
			{soon ? (
				<span className="shrink-0 h-5 px-2 rounded-full bg-mist text-xs text-ink-2 flex items-center">
					Soon
				</span>
			) : (
				<ChevronRight
					size={15}
					className={`shrink-0 transition-all group-hover:translate-x-0.5 ${
						danger
							? "text-rust group-hover:text-rust"
							: "text-ink-3 group-hover:text-genie-deep"
					}`}
				/>
			)}
		</>
	);

	const base =
		"group w-full flex items-center gap-3.5 px-4 py-3.5 transition-colors";
	const focus =
		"focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-genie";

	if (soon) {
		return (
			<div aria-disabled="true" className={`${base} opacity-60 cursor-default`}>
				{body}
			</div>
		);
	}
	if (to) {
		return (
			<Link to={to} className={`${base} hover:bg-mist ${focus}`}>
				{body}
			</Link>
		);
	}
	return (
		<button
			type="button"
			onClick={onClick}
			className={`${base} ${focus} ${danger ? "hover:bg-rust-tint" : "hover:bg-mist"}`}
		>
			{body}
		</button>
	);
}

function MenuGroup({ title, children }) {
	return (
		<section>
			<h2 className="mb-4 font-display text-xl font-bold text-ink">
				{title}
			</h2>
			<div className="rounded-3xl glass divide-y divide-line overflow-hidden">
				{children}
			</div>
		</section>
	);
}

function ProfileSkeleton() {
	return (
		<div className="space-y-8 animate-pulse" aria-busy="true">
			<div className="h-10 w-48 rounded-xl bg-mist" />
			<div className="grid lg:grid-cols-12 gap-6">
				<div className="lg:col-span-8 h-[300px] rounded-2xl bg-mist border border-line" />
				<div className="lg:col-span-4 h-[300px] rounded-2xl bg-sheet border border-line" />
			</div>
			<div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
				{[...Array(4)].map((_, i) => (
					<div
						key={i}
						className="h-[136px] rounded-xl bg-sheet border border-line"
					/>
				))}
			</div>
			<div className="grid md:grid-cols-2 gap-6">
				<div className="h-56 rounded-2xl bg-sheet" />
				<div className="h-56 rounded-2xl bg-sheet" />
			</div>
		</div>
	);
}


export default function CustomerProfile() {
	const navigate = useNavigate();
	const { user: authUser, logout } = useAuth();

	// Start from the signed-in user so the page paints immediately, then refresh.
	const [user, setUser] = useState(authUser || null);
	const [bookings, setBookings] = useState([]);
	const [stats, setStats] = useState(null);
	const [loading, setLoading] = useState(true);
	const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

	// Modals for Saved Addresses, Payment Accounts, Feedback, and Referral
	const [showAddressModal, setShowAddressModal] = useState(false);
	const [showPaymentModal, setShowPaymentModal] = useState(false);
	const [showFeedbackModal, setShowFeedbackModal] = useState(false);
	const [showReferralModal, setShowReferralModal] = useState(false);
	const [addressCount, setAddressCount] = useState(0);
	const [paymentCount, setPaymentCount] = useState(0);

	useEffect(() => {
		const searchParams = new URLSearchParams(window.location.search);
		const openParam =
			searchParams.get("open") ||
			searchParams.get("tab") ||
			window.location.hash.replace("#", "");
		if (openParam === "addresses" || openParam === "address") {
			setShowAddressModal(true);
		} else if (openParam === "payments" || openParam === "payment") {
			setShowPaymentModal(true);
		} else if (openParam === "feedback") {
			setShowFeedbackModal(true);
		} else if (openParam === "referral" || openParam === "refer") {
			setShowReferralModal(true);
		}
	}, []);

	useEffect(() => {
		let alive = true;
		(async () => {
			const [meRes, bookingsRes, addrRes, payRes, statsRes] = await Promise.allSettled([
				api.get("/api/auth/me"),
				api.get("/api/bookings/my-bookings"),
				api.get("/api/account/addresses"),
				api.get("/api/account/payment-methods"),
				api.get("/api/dashboard/customer"),
			]);
			if (!alive) return;

			if (meRes.status === "fulfilled" && meRes.value.data?.user) {
				setUser(meRes.value.data.user);
			}
			if (bookingsRes.status === "fulfilled") {
				const data = bookingsRes.value.data?.bookings ?? bookingsRes.value.data;
				setBookings(Array.isArray(data) ? data : []);
			} else {
				toast.error("Couldn't load your booking stats");
			}
			if (statsRes.status === "fulfilled") setStats(statsRes.value.data?.stats || null);
			if (addrRes.status === "fulfilled") {
				setAddressCount(addrRes.value.data?.addresses?.length || 0);
			}
			if (payRes.status === "fulfilled") {
				setPaymentCount(payRes.value.data?.payment_methods?.length || 0);
			}
			setLoading(false);
		})();
		return () => {
			alive = false;
		};
	}, []);

	const nextBooking = useMemo(
		() =>
			bookings
				.filter((b) => ACTIVE_STATUSES.includes(b.status))
				.sort(sortSoonest)[0] || null,
		[bookings],
	);

	const handleLogout = useCallback(() => setShowLogoutConfirm(true), []);
	const executeLogout = useCallback(() => {
		setShowLogoutConfirm(false);
		logout();
		navigate("/login");
	}, [logout, navigate]);

	return (
		<MotionConfig reducedMotion="user">
			<div className="min-h-screen text-ink bricolage-grotesque antialiased selection:bg-genie-tint">
				<div
					aria-hidden
					className="fixed inset-x-0 top-0 h-[460px] pointer-events-none"
				/>

				<header className="pointer-events-none sticky top-0 z-40 px-3 pt-3 sm:px-5">
					<div className="max-w-5xl pointer-events-auto mx-auto px-4 sm:px-5 h-15 rounded-full island flex items-center gap-3">
						<Link
							to="/dashboard"
							className="-ml-1.5 h-11 px-3 inline-flex items-center gap-2 rounded-full text-[15px] font-semibold text-ink-2 hover:text-ink hover:bg-mist transition-colors"
						>
							<ArrowLeft size={17} />
							Dashboard
						</Link>
						<span className="flex-1" />
						<Logo to="/" size="md" theme="light" />
					</div>
				</header>

				<main className="relative max-w-5xl mx-auto px-4 sm:px-8 lg:px-12 py-8 lg:py-12 pb-20">
					{!user && loading ? (
						<ProfileSkeleton />
					) : (
						<motion.div
							variants={containerVariants}
							initial="hidden"
							animate="show"
							className="space-y-10"
						>
							<motion.header variants={itemVariants}>
								<h1 className="font-display text-3xl sm:text-4xl text-ink">
									Profile
								</h1>
								<p className="mt-2 text-sm text-ink-2">
									Your details, your activity, and shortcuts to everything else.
								</p>
							</motion.header>

							<motion.section
								variants={itemVariants}
								className="grid lg:grid-cols-12 gap-6"
							>
								<div className="lg:col-span-8">
									<IdentityTicket user={user} />
								</div>
								<div className="lg:col-span-4">
									<UpNextCard booking={nextBooking} loading={loading} />
								</div>
							</motion.section>

							<motion.section
								variants={itemVariants}
								aria-label="Your activity"
								className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4"
							>
								<Stat label="Active bookings" value={stats?.active_tasks ?? "–"} icon={CalendarCheck} tone="sky" to="/dashboard/bookings" loading={loading} />
								<Stat label="Jobs done" value={stats?.total_completed ?? "–"} icon={CheckCircle2} tone="emerald" to="/dashboard/bookings?tab=history" loading={loading} />
								<Stat label="Spent on finished jobs" value={stats ? formatINR(stats.total_spent) : "–"} icon={Wallet} tone="amber" loading={loading} />
							</motion.section>

							<motion.div
								variants={itemVariants}
								className="grid md:grid-cols-2 gap-6 lg:gap-8"
							>
								<MenuGroup title="Account">
									<MenuRow
										icon={Settings}
										title="Settings"
										desc="Name, password and preferences"
										tone="violet"
										to="/account/settings"
									/>
									<MenuRow
										icon={Bell}
										title="Notifications"
										desc="Updates from your providers"
										tone="fuchsia"
										to="/notifications"
									/>
									<MenuRow
										icon={CalendarCheck}
										title="My bookings"
										desc="Upcoming and past services"
										tone="sky"
										to="/dashboard/bookings"
									/>
									<MenuRow
										icon={Wallet}
										title="Payments"
										desc={
											paymentCount > 0
												? `${paymentCount} saved account${paymentCount > 1 ? "s" : ""}`
												: "Cards, UPI and wallets"
										}
										tone="emerald"
										onClick={() => setShowPaymentModal(true)}
									/>
									<MenuRow
										icon={MapPin}
										title="Saved addresses"
										desc={
											addressCount > 0
												? `${addressCount} saved address${addressCount > 1 ? "es" : ""}`
												: "Book faster from home or work"
										}
										tone="amber"
										onClick={() => setShowAddressModal(true)}
									/>
								</MenuGroup>

								<MenuGroup title="Help and community">
									<MenuRow
										icon={HelpCircle}
										title="Help and support"
										desc="Get answers or contact us"
										tone="sky"
										to="/help"
									/>
									<MenuRow
										icon={Share2}
										title="Share TaskGenie"
										desc="Send a friend the link"
										tone="violet"
										onClick={() => setShowReferralModal(true)}
									/>
									<MenuRow
										icon={MessageSquare}
										title="Feedback"
										desc="Tell us what to improve"
										tone="amber"
										onClick={() => setShowFeedbackModal(true)}
									/>
									<MenuRow
										icon={LogOut}
										title="Sign out"
										desc="End this session on this device"
										danger
										onClick={handleLogout}
									/>
								</MenuGroup>
							</motion.div>

						</motion.div>
					)}
				</main>

				<ConfirmDialog
					isOpen={showLogoutConfirm}
					onClose={() => setShowLogoutConfirm(false)}
					onConfirm={executeLogout}
					title="Sign out?"
					description="You'll need to sign in again to access your customer account."
					confirmText="Sign out"
					cancelText="Cancel"
					variant="danger"
					icon={LogOut}
				/>

				<SavedAddressesModal
					isOpen={showAddressModal}
					onClose={() => setShowAddressModal(false)}
					onUpdate={(list) => setAddressCount(list.length)}
				/>

				<SavedPaymentsModal
					isOpen={showPaymentModal}
					onClose={() => setShowPaymentModal(false)}
					onUpdate={(list) => setPaymentCount(list.length)}
				/>

				<FeedbackModal
					isOpen={showFeedbackModal}
					onClose={() => setShowFeedbackModal(false)}
				/>

				<ReferralModal
					isOpen={showReferralModal}
					onClose={() => setShowReferralModal(false)}
					user={user}
				/>
			</div>
		</MotionConfig>
	);
}
