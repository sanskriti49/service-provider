import { ShieldCheck } from "lucide-react";

const SIZES = { xs: 12, sm: 14, md: 15, lg: 17, icon: 15 };

/** Shown once an admin has reviewed the provider's identity document. It claims nothing more than that. */
export default function VerifiedBadge({ size = "sm", className = "" }) {
	return (
		<span title="TaskGenie has reviewed this provider's ID document"
			className={`inline-flex items-center gap-1 whitespace-nowrap font-semibold text-leaf ${size === "lg" ? "text-base" : size === "xs" ? "text-xs" : "text-sm"} ${className}`}>
			<ShieldCheck size={SIZES[size] || 14} aria-hidden="true" className="shrink-0" />
			<span className={size === "icon" ? "sr-only" : ""}>ID verified</span>
		</span>
	);
}
