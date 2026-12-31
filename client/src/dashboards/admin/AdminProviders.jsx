import { useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { Ban, Check, Download, ShieldCheck, ShieldOff, X } from "lucide-react";
import api from "../../api/axiosInstance";
import Sheet from "../../ui/Sheet";
import { Avatar, Button, PageHeader, Pill, Skeleton } from "../../ui/kit";
import { formatINR, unitSuffix } from "../../utils/format";
import { loadKycDocument } from "../../utils/kycDocument";
import { problem, told, useAdminList, useOpenItem, when } from "./adminHooks";
import { Choices, DecisionDialog, Facts, ListBody, Pager, Quote, Row, SearchBox } from "./adminKit";

const DEFAULTS = { status: "all", search: "" };
const STATUS = {
	pending: ["Waiting for approval", "lamp"],
	approved: ["Approved", "leaf"],
	suspended: ["Suspended", "rust"],
	rejected: ["Turned down", "rust"],
	not_applied: ["Hasn't applied", "muted"],
};
const DOCUMENTS = { aadhaar: "Aadhaar", pan: "PAN card", driving_license: "Driving licence", certificate: "Trade certificate" };
const idToCheck = (p) => p.kyc_status === "pending";
const StatusPill = ({ provider }) => { const [label, tone] = STATUS[provider.status] || STATUS.pending; return <Pill tone={tone}>{label}</Pill>; };

export default function AdminProviders() {
	const { overview, refresh } = useOutletContext();
	const list = useAdminList("/api/admin/providers", DEFAULTS);
	const { filters, change, page } = list;
	const items = useMemo(() => list.data?.data || [], [list.data]);
	const [open, setOpen] = useOpenItem(items, "user_id");
	const [decision, setDecision] = useState(null);
	const todo = overview?.overview || {};

	const saved = (provider, changes, message) => {
		setOpen((current) => (current?.user_id === provider.user_id ? { ...current, ...changes } : current));
		told(message);
		list.reload();
		refresh();
	};
	const setStatus = async (provider, status, message, reason) => {
		await api.put(`/api/admin/providers/${provider.user_id}/status`, { status, rejection_reason: reason });
		const checked = ["verified", "approved"].includes(provider.kyc_status);
		saved(provider, { status, rejection_reason: reason || null, is_verified: status === "approved" ? checked : false }, message);
	};
	const setId = async (provider, kyc_status, message, reason, revoke = false) => {
		try {
			const { data } = await api.put(`/api/admin/providers/${provider.user_id}/kyc`, { kyc_status, kyc_version: provider.kyc_version, rejection_reason: reason, revoke });
			saved(provider, { kyc_status, kyc_version: data.kyc_version, is_verified: data.is_verified, kyc_rejection_reason: reason || null }, message);
		} catch (error) {
			if (error.response?.status === 409) list.reload();
			throw error;
		}
	};

	const reason = (label, required) => [{ name: "reason", label, hint: "They'll see this, so say what they can do about it.", required }];
	const ask = {
		approve: (p) => setDecision({
			title: `Approve ${p.name}?`, description: "Customers will be able to find and book them. Checking their ID is a separate step.", confirmText: "Approve", variant: "default", icon: Check,
			run: () => setStatus(p, "approved", `${p.name} is approved`),
		}),
		reject: (p) => setDecision({
			title: `Turn down ${p.name}?`, description: "They won't appear to customers.", confirmText: "Turn down", icon: X, fields: reason("Why?", "Say why, so they know what to fix."),
			run: (v) => setStatus(p, "rejected", `${p.name} was turned down`, v.reason),
		}),
		suspend: (p) => setDecision({
			title: `Suspend ${p.name}?`, description: "Customers can't find or book them until you bring them back. Bookings they already have aren't cancelled.", confirmText: "Suspend", icon: Ban, fields: reason("Why?", "Say why they're being suspended."),
			run: (v) => setStatus(p, "suspended", `${p.name} is suspended`, v.reason),
		}),
		restore: (p) => setDecision({
			title: `Bring ${p.name} back?`, description: "Customers will be able to find and book them again.", confirmText: "Bring back", variant: "default", icon: Check,
			run: () => setStatus(p, "approved", `${p.name} is back`),
		}),
		acceptId: (p) => setDecision({
			title: "Accept this ID?", description: `Only accept it if the document is readable and the name matches ${p.name}. Customers will see an ID verified mark.`, confirmText: "Accept ID", variant: "default", icon: ShieldCheck,
			run: () => setId(p, "verified", "ID accepted"),
		}),
		rejectId: (p) => setDecision({
			title: "Turn down this ID?", description: "They can send a new document afterwards.", confirmText: "Turn down", icon: X, fields: reason("What's wrong with it?", "Say what's wrong with the document."),
			run: (v) => setId(p, "rejected", "ID turned down", v.reason),
		}),
		revokeId: (p) => setDecision({
			title: "Remove the ID verified mark?", description: "Customers will stop seeing it. The provider can send a document again.", confirmText: "Remove mark", icon: ShieldOff, fields: reason("Why?", "Say why the mark is being removed."),
			run: (v) => setId(p, "rejected", "ID verified mark removed", v.reason, true),
		}),
	};

	return (
		<div className="space-y-6">
			<PageHeader title="Providers">Decide who can join, check IDs, and suspend anyone who breaks the rules.</PageHeader>
			<SearchBox label="Search providers" placeholder="Name, email, phone, ID or place" value={filters.search} onChange={(search) => change({ search })} />
			<Choices label="Show" value={filters.status} onChange={(status) => change({ status })} options={[
				["all", "Everyone"], ["pending", "To approve", todo.pending_approvals], ["id_check", "IDs to check", todo.pending_id_checks], ["approved", "Approved"], ["suspended", "Suspended"], ["rejected", "Turned down"], ["not_applied", "Hasn't applied"],
			]} />
			<ListBody list={list} items={items} scene="crew" empty="No providers yet" emptyText="They'll appear here when someone signs up to offer a service."
				filtered={filters.status !== "all" || Boolean(filters.search)} onClear={() => change(DEFAULTS)}>
				{items.map((p) => (
					<Row key={p.user_id} onOpen={() => setOpen(p)} title={p.name} lead={<Avatar name={p.name} photo={p.photo} />}
						pills={<><StatusPill provider={p} />{idToCheck(p) && <Pill tone="lamp">ID to check</Pill>}</>}
						meta={[p.services?.map((s) => s.name).join(", ") || "No services yet", p.location].filter(Boolean).join(" · ")}
						side={<>Joined<br />{when(p.created_at)}</>} />
				))}
			</ListBody>
			<Pager page={page} pages={list.data?.meta?.total_pages} loading={list.loading} onPage={(next) => change({ page: next })} />
			<AnimatePresence>{open && <ProviderSheet key="provider" provider={open} ask={ask} onClose={() => setOpen(null)} />}</AnimatePresence>
			<DecisionDialog decision={decision} onClose={() => setDecision(null)} />
		</div>
	);
}

function ProviderSheet({ provider: p, ask, onClose }) {
	const actions = {
		pending: <><Button icon={Check} onClick={() => ask.approve(p)}>Approve</Button><Button variant="danger" onClick={() => ask.reject(p)}>Turn down</Button></>,
		approved: <Button variant="danger" icon={Ban} onClick={() => ask.suspend(p)}>Suspend</Button>,
		suspended: <Button icon={Check} onClick={() => ask.restore(p)}>Bring back</Button>,
		rejected: <Button icon={Check} onClick={() => ask.approve(p)}>Approve after all</Button>,
	}[p.status];
	return (
		<Sheet id="admin-provider" title={p.name} subtitle={<StatusPill provider={p} />} onClose={onClose}
			footer={actions && <div className="flex flex-wrap gap-2">{actions}</div>}>
			{p.status === "not_applied" && <p className="rounded-2xl bg-mist px-4 py-3 text-[15px] text-ink-2">They made a provider account but haven't sent an application, so there's nothing to decide yet.</p>}
			{p.rejection_reason && ["suspended", "rejected"].includes(p.status) && <Quote title={p.status === "suspended" ? "Why they're suspended" : "Why they were turned down"}>{p.rejection_reason}</Quote>}
			<Facts items={[["Email", p.email], ["Phone", p.phone], ["Place", p.location], ["Provider ID", p.custom_id], ["Joined", when(p.created_at)], ["Rating", p.rating ? `${Number(p.rating).toFixed(1)} out of 5` : "No ratings yet"]]} />
			{p.services?.length > 0 && <section><h3 className="mb-1.5 font-bold text-ink">Services</h3><Facts items={p.services.map((s) => [s.name, `${formatINR(s.price)} ${unitSuffix(s.price_unit)}`])} /></section>}
			{p.bio && <Quote title="About them">{p.bio}</Quote>}
			{p.status !== "not_applied" && <IdCheck provider={p} ask={ask} />}
		</Sheet>
	);
}

function IdCheck({ provider: p, ask }) {
	const sides = ["front", "back"].filter((side) => p[`kyc_doc_${side}`]);
	const text = p.is_verified
		? sides.length ? `Checked${p.verified_at ? ` on ${when(p.verified_at)}` : ""}. Customers see an ID verified mark.` : "Customers see an ID verified mark, but there's no document on file."
		: idToCheck(p) ? `Sent ${when(p.kyc_submitted_at) || "recently"}. Check that it's readable and that the name matches.`
			: p.kyc_status === "rejected" ? `Not accepted: ${p.kyc_rejection_reason || "no reason was kept"}`
				: ["verified", "approved"].includes(p.kyc_status) ? "Accepted earlier. The mark is hidden while they aren't approved." : "They haven't sent an ID document.";
	return (
		<section className="space-y-3">
			<div><h3 className="font-bold text-ink">ID check</h3><p className="mt-1 text-[15px] text-ink-2">{text}</p></div>
			{sides.length > 0 && <Facts items={[["Document", DOCUMENTS[p.kyc_doc_type] || p.kyc_doc_type], ["Number", p.kyc_doc_number]]} />}
			{sides.map((side) => <IdDocument key={`${p.user_id}-${p.kyc_version}-${side}`} providerId={p.user_id} side={side} />)}
			<div className="flex flex-wrap gap-2">
				{idToCheck(p) && <><Button variant="leaf" icon={ShieldCheck} onClick={() => ask.acceptId(p)}>Accept ID</Button><Button variant="danger" onClick={() => ask.rejectId(p)}>Turn down ID</Button></>}
				{p.is_verified && !idToCheck(p) && <Button variant="danger" size="sm" icon={ShieldOff} onClick={() => ask.revokeId(p)}>Remove ID verified mark</Button>}
			</div>
		</section>
	);
}

/** Loaded only when asked for, and dropped from memory when the sheet closes. */
function IdDocument({ providerId, side }) {
	const [wanted, setWanted] = useState(false);
	const [file, setFile] = useState(null);
	const [error, setError] = useState("");
	useEffect(() => {
		if (!wanted) return undefined;
		const controller = new AbortController();
		let url;
		loadKycDocument(providerId, side, controller.signal)
			.then((loaded) => { url = loaded.url; if (controller.signal.aborted) URL.revokeObjectURL(url); else setFile(loaded); })
			.catch((err) => { if (!controller.signal.aborted) { setError(err.response?.status === 404 ? "This file is missing. Turn the ID down so they can send it again." : problem(null, "This file didn't open. Turn the ID down if it keeps happening, so they can send it again.")); setWanted(false); } });
		return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
	}, [wanted, providerId, side]);
	const label = side === "front" ? "Front" : "Back";
	if (file) {
		return (
			<figure className="overflow-hidden rounded-2xl border border-line bg-sheet">
				{file.type.startsWith("image/") && <img src={file.url} alt={`${label} of the ID document`} className="w-full" />}
				<figcaption className="flex items-center justify-between gap-3 px-4 py-2 text-[15px] font-semibold text-ink">{label}{file.type === "application/pdf" && " (PDF)"}<a href={file.url} download={file.name} className="inline-flex min-h-10 items-center gap-1.5 text-genie"><Download size={16} aria-hidden="true" />Save</a></figcaption>
			</figure>
		);
	}
	return (
		<div>
			{wanted ? <Skeleton className="h-44" /> : <Button variant="secondary" size="sm" onClick={() => { setError(""); setWanted(true); }}>Show the {side}</Button>}
			{error && <p role="alert" className="mt-2 text-[15px] text-rust">{error}</p>}
		</div>
	);
}
