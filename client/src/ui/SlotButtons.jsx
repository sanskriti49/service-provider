import { dayParts, formatRange } from "../utils/slots";

export function DayChip({ date, full, selected, onSelect }) {
	const { tag, day, month } = dayParts(date);
	return (
		<button type="button" aria-pressed={selected} disabled={full} onClick={() => onSelect(date)}
			className={`flex w-[76px] shrink-0 snap-start flex-col items-center rounded-xl border py-2.5 ${selected ? "picked" : full ? "border-line bg-mist text-ink-3" : "puff text-ink"}`}>
			<span className="text-xs">{tag}</span>
			<span className="text-xl font-bold leading-snug">{day}</span>
			<span className="text-xs">{full ? "No times" : month}</span>
		</button>
	);
}

export function SlotButton({ slot, selected, onSelect }) {
	return (
		<button type="button" aria-pressed={selected} onClick={() => onSelect(slot)}
			className={`min-h-11 rounded-xl border px-2 text-[15px] font-semibold ${selected ? "picked" : "puff text-ink"}`}>
			{formatRange(slot.start, slot.end)}
		</button>
	);
}
