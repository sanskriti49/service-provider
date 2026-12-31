import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { CircleAlert, RotateCw, Star } from "lucide-react";
import { bookingStep, BOOKING_STEPS, displayStatus, statusMeta } from "../utils/bookingStatus";
import ServiceIllustration from "./ServiceIllustration";

const VARIANTS = {
	primary: "jelly bg-genie text-white hover:bg-genie-deep",
	ink: "jelly bg-ink text-white hover:bg-genie-deep",
	secondary: "puff text-ink",
	quiet: "text-genie transition-colors duration-150 hover:bg-genie-tint",
	danger: "puff text-rust",
	leaf: "jelly bg-leaf text-white",
};
const SIZES = {
	sm: "min-h-10 px-4 text-sm rounded-full",
	md: "min-h-11 px-5 text-[15px] rounded-full",
	lg: "min-h-13 px-7 text-lg rounded-full",
};

/** Renders a router link when `to` is given, an anchor for `href`, otherwise a button. */
export function Button({ variant = "primary", size = "md", icon: Icon, loading = false, to, href, className = "", children, disabled, type = "button", ...rest }) {
	const cls = `inline-flex items-center justify-center gap-2 font-semibold text-center disabled:opacity-55 disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${className}`;
	const body = <>
		{loading ? <Spinner /> : Icon && <Icon size={size === "sm" ? 15 : 17} aria-hidden="true" className="shrink-0" />}
		{children}
	</>;
	if (to) return <Link to={to} className={cls} {...rest}>{body}</Link>;
	if (href) return <a href={href} className={cls} {...rest}>{body}</a>;
	return <button type={type} disabled={disabled || loading} className={cls} {...rest}>{body}</button>;
}

export function Spinner({ className = "h-4 w-4" }) {
	return <span aria-hidden="true" className={`${className} shrink-0 rounded-full border-2 border-current border-r-transparent animate-spin`} />;
}

/** The job slip: details above the perforation, money or codes on the stub below. */
export function Slip({ stub, className = "", topClassName = "p-5 sm:p-6", stubClassName = "p-5 sm:p-6", children, as: Tag = "div", ...rest }) {
	return (
		<Tag className={`slip ${className}`} {...rest}>
			<div className={`slip-top ${topClassName}`}>{children}</div>
			<div className={`slip-stub ${stubClassName}`}>{stub}</div>
		</Tag>
	);
}

const TONES = {
	lamp: "bg-lamp-tint text-lamp-ink",
	genie: "bg-genie-tint text-genie-deep",
	sea: "bg-sea-tint text-sea",
	leaf: "bg-leaf-tint text-leaf",
	rust: "bg-rust-tint text-rust",
	muted: "bg-mist text-ink-2",
};
export function Pill({ tone = "muted", icon: Icon, children, className = "" }) {
	return (
		<span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold leading-none ${TONES[tone]} ${className}`}>
			{Icon && <Icon size={13} aria-hidden="true" />}
			{children}
		</span>
	);
}
export function StatusPill({ booking, audience }) {
	const { label, tone } = statusMeta(displayStatus(booking), audience);
	return <Pill tone={tone}>{label}</Pill>;
}

// Where the van is on the road for each step; at the end it has reached the house.
const VAN_AT = ["0%", "26%", "50%", "64%"];
/** Requested → Confirmed → In progress → Done, as a van on its way to the customer's door. */
export function BookingTrack({ status }) {
	const current = bookingStep(status);
	if (current < 0) return null;
	return (
		<div>
			<div aria-hidden="true" className="relative h-14">
				<span className="absolute inset-x-0 bottom-0 flex h-3 items-center rounded-full bg-ink px-2"><span className="w-full border-t-2 border-dashed border-butter" /></span>
				<img src="/images/town/home.webp" alt="" className="absolute bottom-2.5 right-0 h-12 w-auto" />
				<img src="/images/town/van.webp" alt="" className="van-drive absolute bottom-1 h-10 w-auto" style={{ left: VAN_AT[current] }} />
			</div>
			<ol className="mt-2 grid grid-cols-4 gap-1.5" aria-label={`Booking progress: ${BOOKING_STEPS[current]}`}>
				{BOOKING_STEPS.map((label, i) => (
					<li key={label} aria-current={i === current ? "step" : undefined} className={`text-xs last:text-right ${i === current ? "font-bold text-ink" : "text-ink-3"}`}>{label}</li>
				))}
			</ol>
		</div>
	);
}

const BALLOON = "M32 2C52 2 60 14 60 25C60 38 47 46 40 54H24C17 46 4 38 4 25C4 14 12 2 32 2Z";
const TOWN = ["#fbb3a2", "#8fe3c5", "#cdb5f0", "#fde08a", "#bfe6f3"];
const TRIMS = ["#ea7463", "#3fb58a", "#7f52d3", "#f0b548", "#6ea8da"];
const PATTERNS = [
	<path key="gores" d="M4 0H15V60H4ZM49 0H62V60H49Z" />,
	<path key="zigzag" d="M0 50L6 40L13 50L20 40L26 50L32 40L38 50L44 40L51 50L58 40L64 50V64H0Z" />,
	<path key="dots" d="M10 14a3.4 3.4 0 1 0 .1 0ZM8 27a3.4 3.4 0 1 0 .1 0ZM18 40a3.4 3.4 0 1 0 .1 0ZM54 14a3.4 3.4 0 1 0 .1 0ZM56 27a3.4 3.4 0 1 0 .1 0ZM46 40a3.4 3.4 0 1 0 .1 0ZM32 44a3.4 3.4 0 1 0 .1 0Z" />,
	<path key="bands" d="M0 0H64V11H0ZM0 39H64V46H0Z" />,
];
/** Everyone gets their own hot-air balloon, patterned from their name. A photo they uploaded goes on it instead. */
export function Avatar({ name = "", photo, size = "h-12 w-12", className = "" }) {
	const [broken, setBroken] = useState(null);
	const id = useId();
	const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";
	const seed = [...name].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
	const showPhoto = photo && broken !== photo;
	return (
		<svg viewBox="0 0 64 68" aria-hidden="true" className={`shrink-0 overflow-visible ${size} ${className}`}>
			<clipPath id={id}><path d={BALLOON} /></clipPath>
			<g clipPath={`url(#${id})`}>
				<rect width="64" height="64" fill={TOWN[seed % TOWN.length]} />
				{showPhoto
					? <image href={photo} width="64" height="58" preserveAspectRatio="xMidYMid slice" onError={() => setBroken(photo)} />
					: <><g fill={TRIMS[(seed >>> 5) % TRIMS.length]}>{PATTERNS[(seed >>> 9) % PATTERNS.length]}</g><path d="M60 0V60H40C54 42 58 24 48 0Z" fill="#2c2160" opacity=".13" /></>}
			</g>
			<path d={BALLOON} fill="none" stroke="#2c2160" strokeWidth="3" />
			<path d="M26 58H38L36.500 66H27.500Z" fill="#b07d59" stroke="#2c2160" strokeWidth="2.500" strokeLinejoin="round" />
			{!showPhoto && <text x="32" y="33" textAnchor="middle" fontSize="19" fontWeight="800" fill="#2c2160" stroke={TOWN[seed % TOWN.length]} strokeWidth="5" paintOrder="stroke" strokeLinejoin="round">{initials}</text>}
		</svg>
	);
}

/** Rating with its review count when we have one; says "No ratings yet" rather than inventing stars. */
export function Rating({ value, count, className = "" }) {
	if (value === null || value === undefined || Number(value) === 0) return <span className={`text-ink-3 ${className}`}>No ratings yet</span>;
	return (
		<span className={`inline-flex items-center gap-1 ${className}`}>
			<Star size={14} aria-hidden="true" className="fill-lamp text-lamp" />
			<span className="font-semibold text-ink">{Number(value).toFixed(1)}</span>
			<span className="sr-only">out of 5</span>
			{count > 0 && <span className="text-ink-3">({count})</span>}
		</span>
	);
}

export function EmptyState({ scene = "calendar", title, children, action, className = "" }) {
	return (
		<div className={`rounded-3xl glass px-6 py-10 text-center ${className}`}>
			<ServiceIllustration scene={scene} className="mx-auto h-auto w-60" />
			<p className="mt-4 font-display text-2xl text-ink">{title}</p>
			{children && <p className="mx-auto mt-1.5 max-w-sm text-[15px] text-ink-2">{children}</p>}
			{action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
		</div>
	);
}

export function ErrorState({ title = "This didn't load", children = "Check your connection and try again.", onRetry, className = "" }) {
	return (
		<div role="alert" className={`flex flex-col gap-4 rounded-2xl border border-rust/25 bg-rust-tint p-5 sm:flex-row sm:items-center ${className}`}>
			<CircleAlert size={22} className="shrink-0 text-rust" aria-hidden="true" />
			<div className="flex-1">
				<p className="font-bold text-ink">{title}</p>
				<p className="mt-0.5 text-sm text-ink-2">{children}</p>
			</div>
			{onRetry && <Button variant="secondary" size="sm" icon={RotateCw} onClick={onRetry}>Try again</Button>}
		</div>
	);
}

export const Skeleton = ({ className = "" }) => <div aria-hidden="true" className={`animate-pulse rounded-xl bg-mist ${className}`} />;

export function PageHeader({ title, children, actions }) {
	return (
		<header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
			<div className="min-w-0">
				<h1 className="text-3xl text-ink sm:text-4xl">{title}</h1>
				{children && <p className="mt-2 max-w-xl text-[15px] text-ink-2">{children}</p>}
			</div>
			{actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
		</header>
	);
}
