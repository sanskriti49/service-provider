import { useEffect, useId, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { Button, EmptyState, ErrorState, Skeleton } from "../../ui/kit";
import ConfirmDialog from "../../ui/ConfirmDialog";
import { FormError } from "../../ui/AuthForm";
import { problem } from "./adminHooks";

const fieldCls = "min-h-11 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-[15px] text-ink placeholder:text-ink-3";

/** Raised chips, one picked. `options` are [value, label, count?]. */
export function Choices({ label, options, value, onChange }) {
	return (
		// One row that slides sideways on phones, so the filters don't push the list off the screen.
		<div role="group" aria-label={label}>
			<div className="-mx-5 -my-2 flex gap-2 overflow-x-auto px-5 py-2 [scrollbar-width:none] sm:flex-wrap">
				{options.map(([key, text, count]) => (
					<button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
						className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[15px] font-semibold ${value === key ? "picked" : "puff text-ink-2"}`}>
						{text}{count > 0 && <span className="text-sm">{count}</span>}
					</button>
				))}
			</div>
		</div>
	);
}

/** Searches shortly after typing stops, or at once on Enter. */
export function SearchBox({ label, placeholder, value, onChange }) {
	const [text, setText] = useState(value);
	useEffect(() => { setText(value); }, [value]);
	useEffect(() => {
		const next = text.trim();
		if (next === value) return undefined;
		const timer = setTimeout(() => onChange(next), 400);
		return () => clearTimeout(timer);
	}, [text, value, onChange]);
	return (
		<form role="search" onSubmit={(event) => { event.preventDefault(); onChange(text.trim()); }} className="relative">
			<Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" />
			<input type="search" aria-label={label} placeholder={placeholder} value={text} onChange={(event) => setText(event.target.value)} className={`${fieldCls} !pl-10`} />
		</form>
	);
}

export function Select({ label, value, onChange, options, hideLabel = false, ...rest }) {
	const id = useId();
	return (
		<div>
			<label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1.5 block font-semibold text-ink"}>{label}</label>
			<select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={fieldCls} {...rest}>
				{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
			</select>
		</div>
	);
}

export function TextInput({ label, hint, ...rest }) {
	const id = useId();
	return (
		<div>
			<label htmlFor={id} className="mb-1.5 block font-semibold text-ink">{label}</label>
			<input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...rest} className={fieldCls} />
			{hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-ink-2">{hint}</p>}
		</div>
	);
}

export function TextArea({ label, hint, ...rest }) {
	const id = useId();
	return (
		<div>
			<label htmlFor={id} className="mb-1.5 block font-semibold text-ink">{label}</label>
			<textarea id={id} rows={3} maxLength={1000} aria-describedby={hint ? `${id}-hint` : undefined} {...rest} className={`${fieldCls} py-2.5`} />
			{hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-ink-2">{hint}</p>}
		</div>
	);
}

/** The list itself, or why there isn't one. `items` are rendered as rows by `children`. */
export function ListBody({ list, items, empty, emptyText, scene, filtered, onClear, children }) {
	if (list.error) return <ErrorState onRetry={list.reload}>{problem(list.error, "Check your connection and try again.")}</ErrorState>;
	if (!list.data) return <div role="status" aria-label="Loading" className="space-y-3">{[0, 1, 2, 3].map((n) => <Skeleton key={n} className="h-20 !rounded-3xl" />)}</div>;
	if (!items.length) {
		return filtered
			? <EmptyState scene="search" title="Nothing matches" action={<Button variant="secondary" onClick={onClear}>Clear filters</Button>}>Try a different search or filter.</EmptyState>
			: <EmptyState scene={scene} title={empty}>{emptyText}</EmptyState>;
	}
	return <ul aria-busy={list.loading} className={`divide-y divide-line overflow-hidden rounded-3xl glass transition-opacity ${list.loading ? "opacity-60" : ""}`}>{children}</ul>;
}

/** One row that opens a sheet. The whole row is the button. */
export function Row({ onOpen, title, meta, lead, pills, side }) {
	return (
		<li>
			<button type="button" onClick={onOpen} className="flex w-full items-center gap-3.5 px-4 py-4 text-left transition-colors hover:bg-white/70 sm:px-5">
				{lead}
				<span className="min-w-0 flex-1">
					<span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5"><span className="min-w-0 max-w-full truncate font-bold text-ink">{title}</span>{pills}</span>
					<span className="mt-1 block text-[15px] text-ink-2 [overflow-wrap:anywhere]">{meta}</span>
				</span>
				{side && <span className="hidden shrink-0 text-right text-sm text-ink-2 sm:block">{side}</span>}
				<ChevronRight size={18} aria-hidden="true" className="shrink-0 text-ink-3" />
			</button>
		</li>
	);
}

export function Pager({ page, pages, loading, onPage }) {
	// Someone else's change can empty the page you were on; go back to the last one there is.
	useEffect(() => { if (!loading && pages >= 1 && page > pages) onPage(pages); }, [loading, page, pages, onPage]);
	if (!(pages > 1)) return null;
	const go = (next) => { onPage(next); window.scrollTo({ top: 0 }); };
	return (
		<nav aria-label="Pages" className="flex items-center justify-between">
			<Button variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => go(page - 1)}>Previous</Button>
			<p className="text-sm text-ink-2">Page {page} of {pages}</p>
			<Button variant="secondary" size="sm" disabled={page >= pages || loading} onClick={() => go(page + 1)}>Next</Button>
		</nav>
	);
}

/**
 * Asks before anything that matters. A decision is { title, description, confirmText, variant, icon,
 * fields: [{ name, label, hint, required, value, input }], run(values) }. It closes itself once `run` succeeds.
 */
export function DecisionDialog({ decision, onClose }) {
	const [values, setValues] = useState({});
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		setValues(Object.fromEntries((decision?.fields || []).map((field) => [field.name, field.value || ""])));
		setError("");
	}, [decision]);
	const { fields = [], run, ...dialog } = decision || {};
	const confirm = async () => {
		const missing = fields.find((field) => field.required && !String(values[field.name] || "").trim());
		if (missing) { setError(missing.required); return; }
		setBusy(true);
		setError("");
		try { await run(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value).trim()]))); onClose(); }
		catch (err) { setError(problem(err)); }
		finally { setBusy(false); }
	};
	return (
		<ConfirmDialog cancelText="Go back" {...dialog} isOpen={Boolean(decision)} onClose={onClose} onConfirm={confirm} loading={busy}>
			{fields.map(({ name, label, hint, input }) => {
				const props = { label, hint, value: values[name] ?? "", onChange: (event) => setValues((current) => ({ ...current, [name]: event.target.value })) };
				return input ? <TextInput key={name} {...props} {...input} /> : <TextArea key={name} {...props} />;
			})}
			<FormError>{error}</FormError>
		</ConfirmDialog>
	);
}

/** Label and value pairs. Pairs without a value are left out. */
export function Facts({ items }) {
	return (
		<dl className="divide-y divide-line rounded-2xl border border-line bg-sheet px-4">
			{items.filter(([, value]) => value !== null && value !== undefined && value !== "").map(([label, value]) => (
				<div key={label} className="flex justify-between gap-4 py-2.5 text-[15px]"><dt className="shrink-0 text-ink-2">{label}</dt><dd className="min-w-0 text-right font-semibold text-ink [overflow-wrap:anywhere]">{value}</dd></div>
			))}
		</dl>
	);
}

export const Quote = ({ title, children }) => (
	<section><h3 className="font-bold text-ink">{title}</h3><p className="mt-1.5 whitespace-pre-wrap rounded-2xl bg-mist px-4 py-3 text-[15px] text-ink [overflow-wrap:anywhere]">{children}</p></section>
);

/** Who is looking after a ticket or report. */
export function Handler({ item, admins, me, busy, onAssign }) {
	const known = admins.some((admin) => admin.id === item.assigned_to);
	const options = [["", "Nobody yet"], ...admins.map((admin) => [admin.id, admin.id === me ? `${admin.name || admin.email} (you)` : admin.name || admin.email])];
	if (item.assigned_to && !known) options.push([item.assigned_to, item.assigned_to_name || "Someone else"]);
	return (
		<div className="flex items-end gap-2">
			<div className="flex-1"><Select label="Handled by" value={item.assigned_to || ""} disabled={busy} onChange={onAssign} options={options} /></div>
			{item.assigned_to !== me && <Button variant="secondary" disabled={busy} onClick={() => onAssign("me")}>Take it</Button>}
		</div>
	);
}
