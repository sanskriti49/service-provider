import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { ArrowRight, ChevronDown, LayoutDashboard, LogOut } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import useModal from "../hooks/useModal";
import AccountMenu from "./AccountMenu";
import { Button } from "./kit";
import Logo from "./Logo";
import NavServices from "./NavServices";
import NotificationBell from "./NotificationBell";
import ServicePicture from "./ServicePicture";

const LINKS = [
	{ key: "home", to: "/#hero", label: "Home" },
	{ key: "services", label: "Services" },
	{ key: "how-it-works", to: "/#how-it-works", label: "How It Works" },
	{ key: "work-with-us", to: "/#work-with-us", label: "Provider" },
	{ key: "contact", to: "/#contact", label: "Contact" },
];
const MENU_LINKS = [
	["/#hero", "Home"],
	["/#services", "Popular services"],
	["/#how-it-works", "How It Works"],
	["/reviews", "Reviews"],
	["/#work-with-us", "Become a Provider"],
	["/#contact", "Contact"],
	["/help", "Help"],
];
const MENU_SERVICES = [
	["house-cleaning", "Cleaning"],
	["plumbing", "Plumbing"],
	["electrical-repair", "Electrical"],
	["mens-haircut", "Haircut"],
];
const SECTIONS = ["contact", "work-with-us", "how-it-works", "services"];

/** Whether the page has moved, and which landing section is under the bar. */
function useScrollPlace(pathname) {
	const [moved, setMoved] = useState(false);
	const [section, setSection] = useState("home");
	useEffect(() => {
		let frame = 0;
		const read = () => {
			frame = 0;
			setMoved(window.scrollY > 20);
			setSection(
				pathname === "/"
					? SECTIONS.find((id) => {
							const node = document.getElementById(id);
							return node && node.getBoundingClientRect().top < 220;
						}) || "home"
					: "",
			);
		};
		const onScroll = () => {
			frame ||= requestAnimationFrame(read);
		};
		read();
		window.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			window.removeEventListener("scroll", onScroll);
			cancelAnimationFrame(frame);
		};
	}, [pathname]);
	return { moved, section };
}

/** The lit pill behind an item, and the balloon that drifts along under the bar to follow it. */
const Marker = () => (
	<>
		<motion.span
			layoutId="nav-pill"
			className="absolute inset-0 -z-10 rounded-full chosen"
			transition={{ type: "spring", stiffness: 420, damping: 34 }}
		/>
		<motion.span
			layoutId="nav-balloon"
			aria-hidden="true"
			className="pointer-events-none absolute left-1/2 top-full -ml-3 mt-1 w-6"
			transition={{ type: "spring", stiffness: 130, damping: 15 }}
		>
			<img
				src="/images/town/balloon-1.webp"
				alt=""
				width="240"
				height="340"
				className="nav-balloon w-full"
			/>
		</motion.span>
	</>
);

const itemClass = (lit) =>
	`relative z-0 flex h-11 items-center gap-1 whitespace-nowrap rounded-full px-3 text-base font-semibold transition-colors xl:px-4 ${lit ? "text-genie-deep" : "text-ink-2 hover:text-ink"}`;

function DesktopLinks({ active }) {
	const [pointed, setPointed] = useState(null);
	const [servicesOpen, setServicesOpen] = useState(false);
	const closing = useRef(0);
	const box = useRef(null);
	const button = useRef(null);
	const lit = servicesOpen ? "services" : pointed || active;

	useEffect(() => () => clearTimeout(closing.current), []);
	useEffect(() => {
		if (!servicesOpen) return;
		const onPointer = (event) => {
			if (!box.current?.contains(event.target)) setServicesOpen(false);
		};
		const onKey = (event) => {
			if (event.key === "Escape") {
				setServicesOpen(false);
				button.current?.focus();
			}
		};
		document.addEventListener("pointerdown", onPointer);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", onPointer);
			document.removeEventListener("keydown", onKey);
		};
	}, [servicesOpen]);

	const enterServices = (event) => {
		if (event.pointerType !== "mouse") return;
		clearTimeout(closing.current);
		closing.current = setTimeout(() => setServicesOpen(true), 90);
	};
	const leaveServices = (event) => {
		if (event.pointerType !== "mouse") return;
		clearTimeout(closing.current);
		closing.current = setTimeout(() => setServicesOpen(false), 180);
	};

	return (
		<nav
			aria-label="Main"
			className="hidden items-center lg:flex"
			onPointerLeave={() => setPointed(null)}
		>
			{LINKS.map(({ key, to, label }) =>
				key === "services" ? (
					<div
						key={key}
						ref={box}
						className="relative"
						onPointerEnter={(event) => {
							setPointed(key);
							enterServices(event);
						}}
						onPointerLeave={leaveServices}
						onBlur={(event) => {
							if (!event.currentTarget.contains(event.relatedTarget))
								setServicesOpen(false);
						}}
					>
						<button
							ref={button}
							type="button"
							aria-expanded={servicesOpen}
							className={itemClass(lit === key)}
							onClick={() => {
								clearTimeout(closing.current);
								setServicesOpen((open) => !open);
							}}
						>
							{lit === key && <Marker />}
							{label}
							<ChevronDown
								size={16}
								aria-hidden="true"
								className={`transition-transform duration-200 ${servicesOpen ? "rotate-180" : ""}`}
							/>
						</button>
						<AnimatePresence>
							{servicesOpen && (
								<motion.div
									initial={{ opacity: 0, y: -8, scale: 0.97 }}
									animate={{ opacity: 1, y: 0, scale: 1 }}
									exit={{ opacity: 0, y: -6, scale: 0.98 }}
									transition={{ duration: 0.16, ease: "easeOut" }}
									style={{ x: "-50%" }}
									className="absolute left-1/2 top-full origin-top pt-5"
								>
									<NavServices onClose={() => setServicesOpen(false)} />
								</motion.div>
							)}
						</AnimatePresence>
					</div>
				) : (
					<Link
						key={key}
						to={to}
						aria-current={active === key ? "location" : undefined}
						onPointerEnter={() => setPointed(key)}
						className={itemClass(lit === key)}
					>
						{lit === key && <Marker />}
						{label}
					</Link>
				),
			)}
		</nav>
	);
}

/** Phones and tablets: the whole screen, with the town along the bottom. */
function PhoneMenu({ user, signedIn, dashboardPath, onClose, onLogout }) {
	useModal({ isOpen: true, onClose, id: "site-menu", lockScroll: true });
	return (
		<motion.div
			id="site-menu"
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			exit={{ opacity: 0 }}
			transition={{ duration: 0.16 }}
			className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-paper bg-[url(/images/background.webp)] bg-cover bg-center lg:hidden"
		>
			<motion.div
				initial={{ y: 18 }}
				animate={{ y: 0 }}
				transition={{ duration: 0.28, ease: "easeOut" }}
				className="mx-auto flex min-h-full max-w-lg flex-col px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-24"
			>
				<ul className="grid grid-cols-4 gap-2.5">
					{MENU_SERVICES.map(([slug, name]) => (
						<li key={slug}>
							<Link
								to={`/services/${slug}`}
								onClick={onClose}
								className="block text-center text-[13px] font-semibold text-ink"
							>
								<ServicePicture
									service={{ slug }}
									className="aspect-square rounded-2xl shadow-soft ring-2 ring-white"
								/>
								<span className="mt-1.5 block">{name}</span>
							</Link>
						</li>
					))}
				</ul>
				<Link
					to="/services"
					onClick={onClose}
					className="mt-4 flex min-h-13 items-center justify-between rounded-full jelly bg-genie px-5 font-semibold text-white"
				>
					All services and prices
					<ArrowRight size={18} aria-hidden="true" />
				</Link>

				<nav aria-label="Menu" className="my-4">
					{MENU_LINKS.map(([to, label]) => (
						<Link
							key={to}
							to={to}
							onClick={onClose}
							className="flex min-h-12 items-center font-display text-[1.65rem] leading-tight text-ink active:text-genie"
						>
							{label}
						</Link>
					))}
				</nav>

				<div
					aria-hidden="true"
					className="skyline -mx-5 mt-auto h-20 shrink-0"
				/>
				<div className="rounded-3xl bg-white p-3 shadow-lift">
					{signedIn ? (
						<div className="flex items-center gap-2">
							<Button
								to={dashboardPath}
								onClick={onClose}
								variant="secondary"
								icon={LayoutDashboard}
								className="flex-1"
							>
								{user?.role === "customer" ? "My bookings" : "Dashboard"}
							</Button>
							<button
								type="button"
								onClick={onLogout}
								className="flex min-h-12 items-center gap-2 rounded-full px-4 font-semibold text-rust hover:bg-rust-tint"
							>
								<LogOut size={17} aria-hidden="true" />
								Log out
							</button>
						</div>
					) : (
						<div className="grid grid-cols-2 gap-2.5">
							<Button to="/login" onClick={onClose} variant="secondary">
								Log in
							</Button>
							<Button to="/sign-up" onClick={onClose}>
								Sign up
							</Button>
						</div>
					)}
				</div>
			</motion.div>
		</motion.div>
	);
}

export default function Navbar() {
	const { user, isValid, logout } = useAuth();
	const location = useLocation();
	const navigate = useNavigate();
	const [menuOpen, setMenuOpen] = useState(false);
	const { moved, section } = useScrollPlace(location.pathname);
	const closeMenu = useCallback(() => setMenuOpen(false), []);

	useEffect(() => {
		setMenuOpen(false);
	}, [location]);
	// Turning a tablet sideways can bring the desktop bar in while the menu is open.
	useEffect(() => {
		const wide = window.matchMedia("(min-width: 1024px)");
		const onChange = () => wide.matches && setMenuOpen(false);
		wide.addEventListener("change", onChange);
		return () => wide.removeEventListener("change", onChange);
	}, []);

	const active = location.pathname.startsWith("/services")
		? "services"
		: section;
	const dashboardPath =
		user?.role === "provider"
			? "/provider/dashboard"
			: user?.role === "admin"
				? "/admin"
				: "/dashboard";
	const signOut = () => {
		setMenuOpen(false);
		logout();
		navigate("/login");
	};

	const joined = moved && !menuOpen;
	const backing =
		"before:absolute before:inset-0 before:-z-10 before:rounded-full before:island before:transition-opacity before:duration-300";

	return (
		<MotionConfig reducedMotion="user">
			<div className="pointer-events-none sticky top-0 z-50 w-full px-3 pt-3 sm:px-5">
				{/* At the top of the page the logo stands free beside the menu. Once the page moves, both share one bar and the logo settles to its size. */}
				<div
					className={`relative z-50 mx-auto flex h-16 items-center justify-between sm:max-w-xl lg:w-fit lg:max-w-full lg:gap-3 xl:gap-6 ${backing} ${joined ? "before:opacity-100" : "before:opacity-0"}`}
				>
					<div
						className={`pointer-events-auto flex h-16 origin-left items-center pl-3 transition-transform duration-300 motion-reduce:transition-none sm:pl-4 ${joined ? "scale-[0.84]" : ""}`}
					>
						<Logo
							to="/"
							size={location.pathname === "/" ? "hero" : "lg"}
							theme="primary"
						/>
					</div>
					<div
						className={`pointer-events-auto relative flex h-full items-center gap-1.5 rounded-full px-1.5 sm:gap-2 sm:px-2.5 lg:gap-5 xl:gap-9 ${backing} ${joined ? "before:opacity-0" : "before:opacity-100"}`}
					>
						<DesktopLinks active={active} />

						<div className="flex items-center gap-1.5 sm:gap-2">
							{isValid ? (
								<>
									<Button
										to={dashboardPath}
										variant="secondary"
										size="sm"
										icon={LayoutDashboard}
										className="whitespace-nowrap max-md:!hidden"
									>
										{user.role === "customer" ? "My bookings" : "Dashboard"}
									</Button>
									<NotificationBell />
									<AccountMenu user={user} />
								</>
							) : (
								<>
									<Button
										to="/login"
										variant="quiet"
										size="sm"
										className="max-lg:!hidden"
									>
										Log in
									</Button>
									<Button
										to="/sign-up"
										size="sm"
										className="max-[359px]:!hidden"
									>
										Sign up
									</Button>
								</>
							)}
							<button
								type="button"
								onClick={() => setMenuOpen((open) => !open)}
								aria-label="Toggle Navigation Menu"
								aria-expanded={menuOpen}
								aria-controls="site-menu"
								className="flex h-11 w-11 shrink-0 flex-col items-center justify-center gap-[5px] rounded-full puff text-ink lg:hidden"
							>
								<span
									className={`h-[2.5px] w-[18px] rounded-full bg-current transition-transform duration-200 ${menuOpen ? "translate-y-[3.75px] rotate-45" : ""}`}
								/>
								<span
									className={`h-[2.5px] rounded-full bg-current transition-all duration-200 ${menuOpen ? "w-[18px] -translate-y-[3.75px] -rotate-45" : "w-3 translate-x-[3px]"}`}
								/>
							</button>
						</div>
					</div>
				</div>
				<AnimatePresence>
					{menuOpen && (
						<div className="pointer-events-auto">
							<PhoneMenu
								user={user}
								signedIn={isValid}
								dashboardPath={dashboardPath}
								onClose={closeMenu}
								onLogout={signOut}
							/>
						</div>
					)}
				</AnimatePresence>
			</div>
		</MotionConfig>
	);
}
