import { useCallback, useEffect, useRef, useState } from "react";
import { Undo2, Wallet } from "lucide-react";
import api from "../../api/axiosInstance";
import { Avatar, Button, EmptyState, ErrorState, PageHeader, Pill, Skeleton } from "../../ui/kit";
import { formatINR } from "../../utils/format";
import { problem, refuse, told, useAdminList, when } from "./adminHooks";
import { DecisionDialog, ListBody, Pager } from "./adminKit";

const NONE = {};
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `payout-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function AdminPayouts() {
	const [balances, setBalances] = useState(null);
	const [error, setError] = useState(null);
	const [reloadKey, setReloadKey] = useState(0);
	const [decision, setDecision] = useState(null);
	const history = useAdminList("/api/admin/settlements", NONE);
	const retryKey = useRef(null);

	useEffect(() => {
		const controller = new AbortController();
		setError(null);
		api.get("/api/admin/settlements/balances", { signal: controller.signal })
			.then(({ data }) => setBalances(data.balances || []))
			.catch((err) => { if (!controller.signal.aborted) setError(err); });
		return () => controller.abort();
	}, [reloadKey]);

	const { reload } = history;
	const refresh = useCallback(() => { setReloadKey((key) => key + 1); reload(); }, [reload]);

	const pay = (provider) => {
		// One key per opened form, so pressing the button again after a lost answer can't record it twice.
		retryKey.current = newKey();
		setDecision({
			title: `Record a payout to ${provider.provider_name}?`, description: "This only updates TaskGenie's records. No money is sent to a bank.", confirmText: "Record payout", variant: "default", icon: Wallet,
			fields: [
				{ name: "amount", label: "Amount in rupees", hint: `Up to ${formatINR(provider.available_balance)}.`, value: String(provider.available_balance), required: "Enter an amount.", input: { inputMode: "decimal" } },
				{ name: "notes", label: "Note (optional)", input: { maxLength: 300 } },
			],
			run: async (v) => {
				if (!/^\d+(\.\d{1,2})?$/.test(v.amount) || !(Number(v.amount) > 0) || Number(v.amount) > provider.available_balance) throw refuse(`Enter an amount up to ${formatINR(provider.available_balance)}.`);
				try {
					const { data } = await api.post("/api/admin/settlements", { provider_id: provider.provider_id, amount: v.amount, notes: v.notes }, { headers: { "Idempotency-Key": retryKey.current } });
					told(`Payout ${data.settlement?.reference_code || ""} recorded`);
				} catch (err) {
					if (err.response?.data?.code === "IDEMPOTENCY_PAYLOAD_MISMATCH") { refresh(); throw refuse("Your first try was already recorded. Go back and check the list below."); }
					throw err;
				}
				refresh();
			},
		});
	};
	const reverse = (payout) => setDecision({
		title: `Reverse ${payout.reference_code}?`, description: `${formatINR(payout.amount)} goes back to ${payout.provider_name}'s balance.`, confirmText: "Reverse payout", icon: Undo2,
		fields: [{ name: "reason", label: "Why?", hint: "Kept with the payout.", required: "Say why it's being reversed." }],
		run: async (v) => { await api.post(`/api/admin/settlements/${payout.id}/reverse`, { reason: v.reason }); told("Payout reversed"); refresh(); },
	});
	const payouts = history.data?.data || [];

	return (
		<div className="space-y-8">
			<PageHeader title="Payouts">What each provider is owed, and what's been recorded as paid.</PageHeader>
			<p className="rounded-2xl bg-lamp-tint px-5 py-4 text-[15px] text-ink"><strong>These are test records only.</strong> Recording a payout updates TaskGenie&apos;s books. It doesn&apos;t send money to anyone&apos;s bank.</p>

			<section aria-labelledby="balances-heading">
				<h2 id="balances-heading" className="text-xl font-bold text-ink">Balances</h2>
				<div className="mt-3">
					{error ? <ErrorState title="The balances didn't load" onRetry={refresh}>{problem(error, "Check your connection and try again.")}</ErrorState>
						: !balances ? <div role="status" aria-label="Loading" className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
							: !balances.length ? <EmptyState scene="paperTrail" title="No balances yet">They start once a customer pays online or a job is finished.</EmptyState>
								: <ul className="divide-y divide-line rounded-3xl glass">{balances.map((b) => <Balance key={b.provider_id} balance={b} onPay={() => pay(b)} />)}</ul>}
				</div>
			</section>

			<section aria-labelledby="history-heading" className="space-y-3">
				<h2 id="history-heading" className="text-xl font-bold text-ink">Recorded payouts</h2>
				{history.data && !payouts.length ? <p className="rounded-2xl bg-mist px-5 py-4 text-ink-2">No payouts recorded yet.</p> : (
					<ListBody list={history} items={payouts}>
						{payouts.map((s) => (
							<li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
								<div className="min-w-0 flex-1 basis-full sm:basis-0"><p className="flex flex-wrap items-center gap-2 font-bold text-ink">{s.provider_name}{s.status === "reversed" && <Pill tone="rust">Reversed</Pill>}</p><p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{[s.reference_code, when(s.created_at), s.notes].filter(Boolean).join(" · ")}</p></div>
								<p className={`flex-1 font-bold sm:flex-none ${s.status === "reversed" ? "text-ink-2 line-through" : "text-ink"}`}>{formatINR(s.amount)}</p>
								{s.status === "completed" && <Button variant="secondary" size="sm" icon={Undo2} onClick={() => reverse(s)}>Reverse</Button>}
							</li>
						))}
					</ListBody>
				)}
				<Pager page={history.page} pages={history.data?.meta?.total_pages} loading={history.loading} onPage={(page) => history.change({ page })} />
			</section>
			<DecisionDialog decision={decision} onClose={() => setDecision(null)} />
		</div>
	);
}

function Balance({ balance: b, onPay }) {
	const other = [["On hold until the job is done", b.pending_funds], ["Held in disputes", b.disputed_funds], ["Paid so far", b.settled_total], ["Fees owed from cash jobs", b.cod_commission_owed]].filter(([, amount]) => Number(amount) !== 0);
	return (
		<li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
			<div className="flex min-w-0 flex-1 basis-full items-center gap-4 sm:basis-44">
				<Avatar name={b.provider_name} />
				<div className="min-w-0">
					<p className="truncate font-bold text-ink">{b.provider_name}</p>
					{other.map(([label, amount]) => <p key={label} className="text-sm text-ink-2">{label}: {formatINR(amount)}</p>)}
				</div>
			</div>
			<div className="flex-1 sm:flex-none sm:text-right"><p className="text-sm text-ink-2">{b.available_balance < 0 ? "They owe" : "Ready to pay"}</p><p className={`text-xl font-bold ${b.available_balance < 0 ? "text-rust" : "text-ink"}`}>{formatINR(Math.abs(b.available_balance))}</p></div>
			{b.available_balance > 0 && <Button variant="secondary" size="sm" onClick={onPay}>Record payout</Button>}
		</li>
	);
}
