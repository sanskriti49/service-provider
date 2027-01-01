import { StickyNote } from "lucide-react";

/** What the customer wrote for the provider when booking. */
export default function CustomerNote({ note, title, className = "" }) {
	if (!note) return null;
	return (
		<div className={`flex gap-2.5 rounded-2xl bg-lamp-tint p-4 text-[15px] text-lamp-ink ${className}`}>
			<StickyNote size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
			<div className="min-w-0"><p className="font-bold">{title}</p><p className="mt-0.5 whitespace-pre-line break-words text-ink">{note}</p></div>
		</div>
	);
}
