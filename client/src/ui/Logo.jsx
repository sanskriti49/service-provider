import { Link } from "react-router-dom";

/**
 * Standardized TaskGenie Logo Component
 *
 * Consistent across Landing, Admin Dashboard, Provider Dashboard, Auth, and Footer:
 * - Illustrated floating lamp with reduced-motion-aware animation
 * - Original Lobster Two lettering with an ink, orchid, and amber palette
 * - Harmonious theme variants (dark/light/primary)
 * - Optional link wrapping
 */
export default function Logo({
	size = "md", // "xs" | "sm" | "md" | "lg" | "xl" | "hero" | number
	variant = "full", // "full" | "icon" | "wordmark"
	theme = "dark", // "dark" | "light" | "primary"
	to = null, // if provided, wraps in React Router <Link>
	className = "",
	onClick,
}) {
	// Size mapping for icon and typography
	const sizeMap = {
		xs: { icon: "h-6 w-6", text: "text-lg", imgSize: 24 },
		sm: { icon: "h-7 w-7", text: "text-xl", imgSize: 28 },
		md: { icon: "h-8 w-8", text: "text-2xl", imgSize: 32 },
		lg: { icon: "h-10 w-10", text: "text-3xl", imgSize: 40 },
		xl: {
			icon: "h-12 w-12 sm:h-14 sm:w-14",
			text: "text-3xl sm:text-4xl",
			imgSize: 56,
		},
		hero: {
			icon: "h-12 w-12 xl:h-14 xl:w-14",
			text: "text-[1.8rem] xl:text-[2.25rem]",
			imgSize: 64,
		},
	};

	const resolvedSize =
		typeof size === "string"
			? sizeMap[size] || sizeMap.md
			: {
					icon: "",
					text: "text-2xl",
					customIconStyle: { width: `${size}px`, height: `${size}px` },
					customTextStyle: { fontSize: `${Math.round(size * 0.75)}px` },
				};

	// Theme color treatments
	const themeStyles = {
		dark: {
			prefix: "text-[#f6f0ff]",
			suffix: "taskgenie-wordmark-accent--dark",
		},
		light: {
			prefix: "text-[#2f184b]",
			suffix: "taskgenie-wordmark-accent--light",
		},
		primary: {
			prefix: "text-[#2f184b]",
			suffix: "taskgenie-wordmark-accent--light",
		},
	};

	const currentTheme = themeStyles[theme] || themeStyles.dark;

	const Icon = (
		<div
			className={`taskgenie-lamp shrink-0 ${resolvedSize.icon || ""}`}
			style={resolvedSize.customIconStyle}
		>
			<img
				src="/images/taskgenie-lamp-128.webp?v=5"
				srcSet="/images/taskgenie-lamp-128.webp?v=5 128w, /images/taskgenie-lamp-256.webp?v=5 256w"
				sizes={`${resolvedSize.imgSize || size}px`}
				width="128"
				height="128"
				alt={variant === "icon" ? "TaskGenie" : ""}
				className="taskgenie-lamp-art h-full w-full object-contain"
				loading="eager"
			/>
		</div>
	);

	const Wordmark = (
		<span
			className={`font-lobster font-bold select-none leading-normal inline-flex items-baseline ${
				resolvedSize.text || ""
			}`}
			style={resolvedSize.customTextStyle}
		>
			<span className={currentTheme.prefix}>Task</span>
			{/* The padding keeps the left swash of the "G" from being clipped by background-clip: text. */}
			<span
				className={`taskgenie-wordmark-accent inline-block pl-2 -ml-2 pr-1.5 py-0.5 ${currentTheme.suffix}`}
			>
				Genie
			</span>
		</span>
	);

	const content = (
		<div
			className={`taskgenie-brand inline-flex items-center gap-2.5 group select-none ${className}`}
			onClick={onClick}
		>
			{variant !== "wordmark" && Icon}
			{variant !== "icon" && Wordmark}
		</div>
	);

	if (to) {
		return (
			<Link
				to={to}
				aria-label="TaskGenie home"
				className="inline-flex items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-500"
			>
				{content}
			</Link>
		);
	}

	return content;
}
