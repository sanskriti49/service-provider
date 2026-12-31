import { useCallback, useEffect, useState } from "react";
import { Percent } from "lucide-react";
import api from "../../api/axiosInstance";
import { FormError } from "../../ui/AuthForm";
import { Button, ErrorState, PageHeader, Skeleton } from "../../ui/kit";
import { formatINR } from "../../utils/format";
import { told } from "./adminHooks";
import { DecisionDialog, TextInput } from "./adminKit";

const EXAMPLE = 1000;
const isAmount = (value, max) => /^\d+(\.\d{1,2})?$/.test(value.trim()) && Number(value) <= max;

export default function AdminFees() {
	const [saved, setSaved] = useState(null);
	const [form, setForm] = useState({ percentage: "", min_fee: "" });
	const [failed, setFailed] = useState(false);
	const [error, setError] = useState("");
	const [decision, setDecision] = useState(null);

	const load = useCallback(async () => {
		setFailed(false);
		try {
			const { commission_rate: fee } = (await api.get("/api/admin/settings")).data.settings;
			const current = { percentage: String(fee.percentage ?? ""), min_fee: String(fee.min_fee ?? "") };
			setSaved(current);
			setForm(current);
		} catch { setFailed(true); }
	}, []);
	useEffect(() => { load(); }, [load]);

	const change = (event) => { setForm((current) => ({ ...current, [event.target.name]: event.target.value })); setError(""); };
	const valid = isAmount(form.percentage, 100) && isAmount(form.min_fee, 100000);
	const changed = saved && (form.percentage !== saved.percentage || form.min_fee !== saved.min_fee);
	const fee = valid ? Math.min(EXAMPLE, Math.max((EXAMPLE * Number(form.percentage)) / 100, Number(form.min_fee))) : null;

	const submit = (event) => {
		event.preventDefault();
		if (!isAmount(form.percentage, 100)) { setError("The fee must be a number from 0 to 100."); return; }
		if (!isAmount(form.min_fee, 100000)) { setError("The smallest fee must be an amount in rupees, 0 or more."); return; }
		const next = { percentage: form.percentage.trim(), min_fee: form.min_fee.trim() };
		setDecision({
			title: "Change the fee?", description: `TaskGenie will keep ${Number(next.percentage)}% of each job, and at least ${formatINR(next.min_fee)}. Bookings already paid for keep the fee they started with.`, confirmText: "Change fee", variant: "warning", icon: Percent,
			run: async () => {
				await api.put("/api/admin/settings", { commission_rate: { percentage: Number(next.percentage), min_fee: Number(next.min_fee) } });
				setSaved(next);
				setForm(next);
				told("Fee changed");
			},
		});
	};

	return (
		<div className="space-y-6">
			<PageHeader title="Fees">What TaskGenie keeps from each finished job.</PageHeader>
			{failed ? <ErrorState title="The current fee didn't load" onRetry={load}>You can change it once it has.</ErrorState>
				: !saved ? <Skeleton className="h-72" />
					: (
						<form onSubmit={submit} noValidate className="max-w-xl space-y-5 rounded-3xl glass p-5 sm:p-7">
							<TextInput label="Fee, as a percentage of the price" name="percentage" inputMode="decimal" value={form.percentage} onChange={change} hint="From 0 to 100. Use 0 to charge nothing." />
							<TextInput label="Smallest fee per job, in rupees" name="min_fee" inputMode="decimal" value={form.min_fee} onChange={change} hint="Used when the percentage comes to less than this." />
							{fee !== null && <p className="rounded-2xl bg-mist px-4 py-3 text-[15px] text-ink">On a {formatINR(EXAMPLE)} job, TaskGenie keeps <strong>{formatINR(fee)}</strong> and the provider keeps <strong>{formatINR(EXAMPLE - fee)}</strong>.</p>}
							<FormError>{error}</FormError>
							<Button type="submit" disabled={!changed}>Save</Button>
						</form>
					)}
			<DecisionDialog decision={decision} onClose={() => setDecision(null)} />
		</div>
	);
}
