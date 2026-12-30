import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ArrowLeftRight, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import api from "../../../api/axiosInstance";

export default function SettlementsTab({ formatCurrency }) {
	const [balances, setBalances] = useState([]);
	const [settlements, setSettlements] = useState([]);
	const [loading, setLoading] = useState(true);
	const [selectedProvider, setSelectedProvider] = useState(null);
	const [amountInput, setAmountInput] = useState("");
	const [notesInput, setNotesInput] = useState("");
	const [idempotencyKey, setIdempotencyKey] = useState("");
	const [submitting, setSubmitting] = useState(false);

	const loadData = useCallback(async () => {
		setLoading(true);
		try {
			const [balRes, listRes] = await Promise.all([
				api.get("/api/admin/settlements/balances"),
				api.get("/api/admin/settlements?page=1&limit=25"),
			]);
			setBalances(balRes.data?.balances || []);
			setSettlements(listRes.data?.data || []);
		} catch (err) {
			toast.error(err.response?.data?.error || "Failed to load settlement ledger");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		loadData();
	}, [loadData]);

	const openSettleForm = (provider) => {
		setSelectedProvider(provider);
		setAmountInput(provider.available_balance > 0 ? String(provider.available_balance) : "");
		setNotesInput("");
		setIdempotencyKey(
			typeof crypto !== "undefined" && crypto.randomUUID
				? crypto.randomUUID()
				: `sim-${Date.now()}`,
		);
	};

	const handleCreateSettlement = async (e) => {
		e.preventDefault();
		if (!selectedProvider || submitting) return;
		setSubmitting(true);
		try {
			const res = await api.post(
				"/api/admin/settlements",
				{
					provider_id: selectedProvider.provider_id,
					amount: amountInput,
					notes: notesInput,
				},
				{
					headers: { "Idempotency-Key": idempotencyKey },
				},
			);
			toast.success(
				res.data?.duplicate
					? "Simulated settlement already recorded (idempotent replay)"
					: `Simulated settlement ${res.data?.settlement?.reference_code || ""} recorded`,
			);
			setSelectedProvider(null);
			await loadData();
		} catch (err) {
			toast.error(err.response?.data?.error || "Failed to record simulated settlement");
		} finally {
			setSubmitting(false);
		}
	};

	const handleReverseSettlement = async (settlement) => {
		const reason = window.prompt(
			`Reverse simulated settlement ${settlement.reference_code}? Enter reason:`,
			"Admin reversal adjustment",
		);
		if (reason === null) return;
		try {
			await api.post(`/api/admin/settlements/${settlement.id}/reverse`, { reason });
			toast.success(`Simulated settlement ${settlement.reference_code} reversed`);
			await loadData();
		} catch (err) {
			toast.error(err.response?.data?.error || "Failed to reverse settlement");
		}
	};

	return (
		<div className="space-y-6">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div>
					<h2 className="font-mackinac text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
						<span>Provider Settlements</span>
						<span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
							Simulated / Internal Only
						</span>
					</h2>
					<p className="font-bricolage text-xs sm:text-sm text-slate-400">
						Manage provider ledger balances and record simulated internal settlements or reversals.
					</p>
				</div>
				<button
					type="button"
					onClick={loadData}
					className="self-start sm:self-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 cursor-pointer"
				>
					<RefreshCw size={13} className={loading ? "animate-spin text-violet-400" : ""} />
					<span>Refresh Ledger</span>
				</button>
			</div>

			<div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-3 text-xs text-amber-200">
				<AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
				<div>
					<strong className="text-amber-100">Simulated Internal Settlements Only:</strong>{" "}
					Recording or reversing a settlement updates TaskGenie&apos;s immutable provider ledger only. No real-money bank transfers or external gateway payouts are initiated.
				</div>
			</div>

			{selectedProvider && (
				<form
					onSubmit={handleCreateSettlement}
					className="p-5 rounded-2xl bg-[#130b28] border border-violet-500/30 space-y-4 text-xs"
				>
					<div className="flex items-center justify-between">
						<h3 className="text-sm font-bold text-white">
							Record Simulated Settlement · {selectedProvider.provider_name}
						</h3>
						<button
							type="button"
							onClick={() => setSelectedProvider(null)}
							className="text-slate-400 hover:text-white cursor-pointer"
						>
							Cancel
						</button>
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
						<div>
							<label className="block text-slate-400 mb-1 font-semibold">
								Amount (INR) — Max {formatCurrency(selectedProvider.available_balance)}
							</label>
							<input
								type="number"
								step="0.01"
								min="0.01"
								required
								value={amountInput}
								onChange={(e) => setAmountInput(e.target.value)}
								className="w-full p-2.5 rounded-lg bg-black/40 border border-white/10 text-white font-mono"
							/>
						</div>
						<div className="sm:col-span-2">
							<label className="block text-slate-400 mb-1 font-semibold">
								Internal Notes
							</label>
							<input
								type="text"
								maxLength={300}
								placeholder="Simulated internal batch reference or note"
								value={notesInput}
								onChange={(e) => setNotesInput(e.target.value)}
								className="w-full p-2.5 rounded-lg bg-black/40 border border-white/10 text-white"
							/>
						</div>
					</div>
					<div className="flex items-center justify-between pt-2 border-t border-white/10">
						<span className="font-mono text-[11px] text-slate-500">
							Idempotency-Key: {idempotencyKey}
						</span>
						<button
							type="submit"
							disabled={submitting}
							className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer disabled:opacity-50"
						>
							{submitting ? "Recording..." : "Confirm Simulated Settlement"}
						</button>
					</div>
				</form>
			)}

			{/* Provider Balances */}
			<div className="p-5 rounded-2xl bg-[#110a22] border border-white/[0.07] space-y-3">
				<h3 className="text-sm font-bold text-white uppercase tracking-wider">
					Provider Ledger Balances
				</h3>
				{balances.length === 0 ? (
					<p className="text-xs text-slate-500 py-4">No providers with ledger activity yet.</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-left text-xs">
							<thead>
								<tr className="text-slate-500 border-b border-white/[0.06]">
									<th className="py-2 pr-3 font-bold uppercase">Provider</th>
									<th className="py-2 pr-3 font-bold uppercase text-right">Available</th>
									<th className="py-2 pr-3 font-bold uppercase text-right">Escrow</th>
									<th className="py-2 pr-3 font-bold uppercase text-right">Disputed</th>
									<th className="py-2 pr-3 font-bold uppercase text-right">COD Comm Owed</th>
									<th className="py-2 pr-3 font-bold uppercase text-right">Settled</th>
									<th className="py-2 font-bold uppercase text-right">Action</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-white/[0.04]">
								{balances.map((b) => (
									<tr key={b.provider_id} className="text-slate-300">
										<td className="py-2.5 pr-3">
											<div className="font-semibold text-white">{b.provider_name}</div>
											<div className="text-[11px] text-slate-500">{b.provider_email}</div>
										</td>
										<td
											className={`py-2.5 pr-3 text-right font-mono font-bold ${
												b.available_balance < 0 ? "text-rose-400" : "text-emerald-300"
											}`}
										>
											{formatCurrency(b.available_balance)}
										</td>
										<td className="py-2.5 pr-3 text-right font-mono">{formatCurrency(b.pending_funds)}</td>
										<td className="py-2.5 pr-3 text-right font-mono">{formatCurrency(b.disputed_funds)}</td>
										<td className="py-2.5 pr-3 text-right font-mono">{formatCurrency(b.cod_commission_owed)}</td>
										<td className="py-2.5 pr-3 text-right font-mono">{formatCurrency(b.settled_total)}</td>
										<td className="py-2.5 text-right">
											<button
												type="button"
												disabled={b.available_balance <= 0}
												onClick={() => openSettleForm(b)}
												className="px-3 py-1 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 border border-violet-500/30 text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
											>
												Settle (Simulated)
											</button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>

			{/* Settlement History */}
			<div className="p-5 rounded-2xl bg-[#110a22] border border-white/[0.07] space-y-3">
				<h3 className="text-sm font-bold text-white uppercase tracking-wider">
					Simulated Settlement History
				</h3>
				{settlements.length === 0 ? (
					<p className="text-xs text-slate-500 py-4">No simulated settlements have been recorded yet.</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-left text-xs">
							<thead>
								<tr className="text-slate-500 border-b border-white/[0.06]">
									<th className="py-2 pr-3 font-bold uppercase">Reference</th>
									<th className="py-2 pr-3 font-bold uppercase">Provider</th>
									<th className="py-2 pr-3 font-bold uppercase">Status</th>
									<th className="py-2 pr-3 font-bold uppercase">Mode</th>
									<th className="py-2 pr-3 font-bold uppercase text-right">Amount</th>
									<th className="py-2 font-bold uppercase text-right">Action</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-white/[0.04]">
								{settlements.map((s) => (
									<tr key={s.id} className="text-slate-300">
										<td className="py-2.5 pr-3 font-mono text-white">{s.reference_code}</td>
										<td className="py-2.5 pr-3">{s.provider_name}</td>
										<td className="py-2.5 pr-3 capitalize">
											<span className={s.status === "reversed" ? "text-rose-400 font-semibold" : "text-emerald-400 font-semibold"}>
												{s.status}
											</span>
										</td>
										<td className="py-2.5 pr-3">
											<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/20">
												Simulated Internal
											</span>
										</td>
										<td className="py-2.5 pr-3 text-right font-mono font-bold text-white">
											{formatCurrency(s.amount)}
										</td>
										<td className="py-2.5 text-right">
											{s.status === "completed" && (
												<button
													type="button"
													onClick={() => handleReverseSettlement(s)}
													className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 text-[11px] font-semibold cursor-pointer"
												>
													<ArrowLeftRight size={11} />
													Reverse
												</button>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</div>
	);
}
