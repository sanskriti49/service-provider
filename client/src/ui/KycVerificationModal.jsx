import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Check, FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import { downloadKycDocument } from "../utils/kycDocument";
import Sheet from "./Sheet";
import ServiceIllustration from "./ServiceIllustration";
import VerifiedBadge from "./VerifiedBadge";
import { Button, ErrorState, Skeleton, Spinner } from "./kit";

const DOC_TYPES = [
	{ id: "aadhaar", label: "Aadhaar", hint: "A masked copy is fine, with only the last 4 digits showing.", example: "XXXX XXXX 4412", back: true },
	{ id: "driving_license", label: "Driving licence", hint: "As printed on the card.", example: "MH-02-2018-0091242", back: true },
	{ id: "pan", label: "PAN card", hint: "As printed on the card.", example: "ABCDE1234F", back: false },
	{ id: "certificate", label: "Trade certificate", hint: "As printed on the certificate.", example: "PLUMB-90211", back: false },
];
const typeFor = (id) => DOC_TYPES.find((type) => type.id === id);
const lastFour = (number = "") => (number.length > 4 ? `ending ${number.slice(-4)}` : number);
const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

function UploadField({ id, label, value, busy, onFile }) {
	return (
		<label htmlFor={id} className={`relative flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 p-4 text-center focus-within:outline-3 focus-within:outline-genie ${value ? "border-leaf/40 bg-leaf-tint" : "border-dashed border-line-2 bg-sheet hover:border-genie"}`}>
			<input id={id} type="file" accept={ACCEPTED.join(",")} disabled={busy} className="sr-only"
				onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onFile(file); }} />
			{busy ? <Spinner className="h-6 w-6 text-genie" /> : value ? <Check size={24} className="text-leaf" aria-hidden="true" /> : <Upload size={24} className="text-genie" aria-hidden="true" />}
			<span className="font-semibold text-ink">{label}</span>
			<span className="text-sm text-ink-2">{busy ? "Uploading" : value ? "Added. Tap to change" : "Photo or PDF, up to 5 MB"}</span>
		</label>
	);
}

function KycSheet({ onClose, onKycUpdated }) {
	const { user, syncUser } = useAuth();
	const [kyc, setKyc] = useState(null);
	const [loadFailed, setLoadFailed] = useState(false);
	const [editing, setEditing] = useState(false);
	const [type, setType] = useState("aadhaar");
	const [drafts, setDrafts] = useState({});
	const [declared, setDeclared] = useState(false);
	const [uploading, setUploading] = useState({});
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const savingRef = useRef(false);

	const draft = drafts[type] || {};
	const updateDraft = (forType, change) => setDrafts((current) => ({ ...current, [forType]: { ...current[forType], ...change } }));

	const load = useCallback(async (isCurrent = () => true) => {
		if (!user?.id) return;
		setLoadFailed(false);
		try {
			const { data } = await api.get(`/api/providers/v1/${user.id}/kyc`);
			if (!isCurrent()) return;
			const record = data?.kyc || {};
			setKyc(record);
			if (typeFor(record.kyc_doc_type)) {
				setType(record.kyc_doc_type);
				setDrafts({ [record.kyc_doc_type]: { number: record.kyc_doc_number || "", front: record.kyc_doc_front || "", back: record.kyc_doc_back || "" } });
			}
		} catch {
			if (isCurrent()) setLoadFailed(true);
		}
	}, [user?.id]);

	useEffect(() => {
		let active = true;
		load(() => active);
		return () => { active = false; };
	}, [load]);

	const upload = async (file, side) => {
		if (!ACCEPTED.includes(file.type)) { setError("Use a JPG, PNG, WebP or PDF file."); return; }
		if (file.size > MAX_BYTES) { setError("That file is over 5 MB. Try a smaller photo."); return; }
		const forType = type;
		setError("");
		setUploading((current) => ({ ...current, [side]: true }));
		try {
			const body = new FormData();
			body.append("document", file);
			const { data } = await api.post("/api/providers/upload-kyc", body, { headers: { "Content-Type": "multipart/form-data" } });
			updateDraft(forType, { [side]: data.url });
		} catch (err) {
			setError(err.response?.data?.error || "That didn't upload. Check your connection and try again.");
		} finally {
			setUploading((current) => ({ ...current, [side]: false }));
		}
	};

	const submit = async (event) => {
		event.preventDefault();
		if (savingRef.current) return;
		const number = (draft.number || "").trim();
		if (number.length < 4) { setError("Enter the number on your document."); return; }
		if (!draft.front) { setError("Add a photo of the front."); return; }
		if (typeFor(type).back && !draft.back) { setError("Add a photo of the back."); return; }
		if (!declared) { setError("Tick the box to confirm this is your document."); return; }
		setError("");
		savingRef.current = true;
		setSaving(true);
		try {
			const { data } = await api.put(`/api/providers/v1/${user.id}/kyc`, {
				kyc_doc_type: type, kyc_doc_number: number, kyc_doc_front: draft.front, kyc_doc_back: draft.back || null, kyc_declaration: true,
			});
			const updated = { ...kyc, kyc_doc_type: type, kyc_doc_number: number, kyc_doc_front: draft.front, kyc_doc_back: draft.back || null, kyc_status: "pending", is_verified: false, verification_badge: null, ...data?.kyc };
			setKyc(updated);
			setEditing(false);
			syncUser({ kyc_status: updated.kyc_status, is_verified: updated.is_verified, verification_badge: updated.verification_badge });
			onKycUpdated?.(updated);
			toast.success("Sent for review");
		} catch (err) {
			setError(err.response?.data?.error || "That didn't send. Check your connection and try again.");
		} finally {
			savingRef.current = false;
			setSaving(false);
		}
	};

	const verified = Boolean(kyc && (kyc.is_verified || kyc.kyc_status === "verified"));
	const pending = Boolean(kyc && !verified && kyc.kyc_status === "pending" && kyc.kyc_doc_front);
	const rejected = Boolean(kyc && !verified && kyc.kyc_status === "rejected");
	const showForm = Boolean(kyc) && (editing || (!verified && !pending));
	const view = (side) => downloadKycDocument(user.id, side).catch(() => toast.error("That file didn't open. Please try again."));
	const documentLine = typeFor(kyc?.kyc_doc_type) && `${typeFor(kyc.kyc_doc_type).label} ${lastFour(kyc.kyc_doc_number || "")}`;

	return (
		<Sheet id="kyc-verification-modal" title="ID check" subtitle="Customers see an ID verified mark once we've checked your document." onClose={onClose}>
			{loadFailed && <ErrorState title="Your ID check didn't load" onRetry={() => load()} />}
			{!kyc && !loadFailed && <div role="status" aria-label="Loading your ID check" className="space-y-3"><Skeleton className="h-32" /><Skeleton className="h-12" /></div>}

			{verified && !editing && (
				<div className="rounded-3xl glass p-6 text-center">
					<ServiceIllustration scene="done" className="mx-auto h-auto w-44" />
					<p className="mt-3 font-display text-2xl text-ink">You're verified</p>
					<VerifiedBadge size="lg" className="mt-2" />
					{documentLine && <p className="mt-3 text-ink-2">{documentLine}</p>}
					<Button variant="quiet" className="mt-5" onClick={() => setEditing(true)}>Send a new document</Button>
				</div>
			)}

			{pending && !editing && (
				<div className="rounded-3xl glass p-6">
					<p className="font-display text-2xl text-ink">We're checking your ID</p>
					<p className="mt-2 text-ink-2">Nothing to do for now. This page and your dashboard update when it's done.</p>
					{documentLine && <p className="mt-4 font-semibold text-ink">{documentLine}</p>}
					<div className="mt-3 flex flex-wrap gap-2">
						{kyc.kyc_doc_front && <Button variant="quiet" size="sm" icon={FileText} onClick={() => view("front")}>View front</Button>}
						{kyc.kyc_doc_back && <Button variant="quiet" size="sm" icon={FileText} onClick={() => view("back")}>View back</Button>}
					</div>
					<button type="button" onClick={() => setEditing(true)} className="mt-3 min-h-11 font-semibold text-genie hover:underline">Send a different document</button>
				</div>
			)}

			{rejected && (
				<div role="status" className="rounded-3xl bg-rust-tint p-5">
					<p className="font-semibold text-rust">We couldn't accept your last document</p>
					<p className="mt-1 text-ink">{kyc.rejection_reason || "Send a clearer photo with all four corners in view, and check the name matches your account."}</p>
				</div>
			)}

			{showForm && (
				<form onSubmit={submit} className="space-y-5" noValidate>
					{editing && verified && <p className="rounded-2xl bg-lamp-tint p-4 text-ink">Your ID verified mark comes off until we've checked the new document.</p>}
					<fieldset>
						<legend className="font-semibold text-ink">Which document?</legend>
						<div className="mt-2.5 grid grid-cols-2 gap-2">
							{DOC_TYPES.map((option) => (
								<button key={option.id} type="button" aria-pressed={type === option.id} disabled={uploading.front || uploading.back} onClick={() => { setType(option.id); setError(""); }}
									className={`min-h-12 rounded-2xl px-3 text-[15px] font-semibold ${type === option.id ? "jelly bg-genie text-white" : "puff text-ink"}`}>{option.label}</button>
							))}
						</div>
					</fieldset>
					<div>
						<label htmlFor="kyc-number" className="font-semibold text-ink">Document number</label>
						<input id="kyc-number" value={draft.number || ""} onChange={(event) => updateDraft(type, { number: event.target.value })} placeholder={typeFor(type).example} aria-describedby="kyc-number-hint" autoComplete="off"
							className="mt-1.5 min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink" />
						<p id="kyc-number-hint" className="mt-1.5 text-sm text-ink-2">{typeFor(type).hint}</p>
					</div>
					<div className="grid grid-cols-2 gap-3">
						<UploadField id="kyc-sheet-front" label="Front" value={draft.front} busy={uploading.front} onFile={(file) => upload(file, "front")} />
						<UploadField id="kyc-sheet-back" label={typeFor(type).back ? "Back" : "Back (optional)"} value={draft.back} busy={uploading.back} onFile={(file) => upload(file, "back")} />
					</div>
					<p className="text-ink-2">Only you and the TaskGenie team can open these files. Customers can't.</p>
					<label className="flex cursor-pointer items-start gap-3 text-ink">
						<input type="checkbox" checked={declared} onChange={(event) => setDeclared(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-genie" />
						<span>This document is real and it's mine. TaskGenie may check it to verify my account.</span>
					</label>
					{error && <p role="alert" className="font-medium text-rust">{error}</p>}
					<div className="flex gap-3">
						<Button type="submit" size="lg" loading={saving} disabled={uploading.front || uploading.back} className="flex-1">Send for review</Button>
						{editing && <Button variant="quiet" size="lg" onClick={() => { setEditing(false); setError(""); }}>Cancel</Button>}
					</div>
				</form>
			)}
		</Sheet>
	);
}

export default function KycVerificationModal({ isOpen, onClose, onKycUpdated }) {
	return <AnimatePresence>{isOpen && <KycSheet onClose={onClose} onKycUpdated={onKycUpdated} />}</AnimatePresence>;
}
