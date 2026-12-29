import { Copy } from "lucide-react";
import { toast } from "sonner";
import { activeCode } from "../utils/bookingStatus";

/** The code the customer needs right now, large enough to read out at the door. */
export default function CodeBlock({ booking, action }) {
	const current = activeCode(booking);
	if (!current) return null;
	const copy = () => navigator.clipboard.writeText(String(current.code)).then(
		() => toast.success(`${current.label} copied`), () => toast.error("Couldn't copy the code"),
	);
	return (
		<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
			<div>
				<p className="font-bold text-ink">{current.label}</p>
				<p className="max-w-60 text-sm text-ink-2">{current.hint}</p>
				{action}
			</div>
			<button type="button" onClick={copy} aria-label={`Copy ${current.label.toLowerCase()} ${[...String(current.code)].join(" ")}`} title="Copy code" className="group flex items-center gap-1.5 rounded-xl">
				{[...String(current.code)].map((digit, i) => (
					<span key={i} aria-hidden="true" className="flex h-13 w-10 items-center justify-center rounded-lg bg-lamp-tint text-2xl font-bold text-ink">{digit}</span>
				))}
				<Copy size={15} aria-hidden="true" className="ml-1 text-ink-3 group-hover:text-genie" />
			</button>
		</div>
	);
}
