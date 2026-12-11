import { useEffect, useState } from "react";
import {
	TrendingUp,
	TrendingDown,
	ChevronRight,
	Download,
	ArrowUpRight,
	ArrowDownRight,
	ShieldCheck,
	Activity,
	CreditCard,
	FileText,
	ChevronLeft,
	Info,
} from "lucide-react";
import api from "../../api/axiosInstance";
import { FadeLoader } from "react-spinners";

import {
	Chart as ChartJS,
	CategoryScale,
	LinearScale,
	BarElement,
	Title,
	Tooltip,
	Legend,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

ChartJS.register(
	CategoryScale,
	LinearScale,
	BarElement,
	Title,
	Tooltip,
	Legend,
);

const formatCurrency = (n) =>
	new Intl.NumberFormat("en-IN", {
		style: "currency",
		currency: "INR",
		maximumFractionDigits: 2,
	}).format(Number(n) || 0);

const ENTRY_LABELS = {
	escrow_capture: "Escrow Capture",
	escrow_release: "Escrow Released",
	booking_earning: "Booking Earning",
	platform_commission: "Platform Commission",
	commission_reversal: "Commission Reversal",
	refund_debit: "Refund Deduction",
	dispute_hold_out: "Dispute Hold",
	dispute_hold_in: "Disputed Escrow",
	dispute_release_out: "Dispute Released",
	dispute_release_in: "Dispute Restored",
	chargeback_loss: "Chargeback Loss",
	settlement_debit: "Simulated Settlement",
	settlement_reversal: "Settlement Reversal",
	manual_adjustment: "Adjustment",
};

export default function ProviderEarnings() {
	const navigate = useNavigate();
	const [isLoading, setIsLoading] = useState(true);
	const [summary, setSummary] = useState({
		total_earnings: 0,
		gross_earnings: 0,
		net_earnings: 0,
		commission_deducted: 0,
		refunds_deducted: 0,
		chargebacks_deducted: 0,
		pending_funds: 0,
		available_balance: 0,
		disputed_funds: 0,
		cod_gross_earnings: 0,
		cod_commission_owed: 0,
		settled_total: 0,
		legacy_gross_earnings: 0,
		legacy_completed_jobs: 0,
		this_month: 0,
		last_month: 0,
		pending_payout: 0,
		completed_jobs: 0,
		growth_pct: null,
		settlement_mode: "simulated_internal",
	});
	const [monthlyData, setMonthlyData] = useState([]);
	const [transactions, setTransactions] = useState([]);
	const [settlements, setSettlements] = useState([]);
	const [txPage, setTxPage] = useState(1);
	const [txMeta, setTxMeta] = useState({
		total_pages: 1,
		has_next_page: false,
	});
	const [txLoading, setTxLoading] = useState(false);

	useEffect(() => {
		const load = async () => {
			try {
				const [summaryRes, monthlyRes, settlementsRes] = await Promise.allSettled([
					api.get("/api/earnings/provider/summary"),
					api.get("/api/earnings/provider/monthly"),
					api.get("/api/earnings/provider/settlements?page=1&limit=10"),
				]);
				if (summaryRes.status === "fulfilled" && summaryRes.value.data) {
					setSummary((prev) => ({ ...prev, ...summaryRes.value.data }));
				}
				if (monthlyRes.status === "fulfilled") {
					setMonthlyData(monthlyRes.value.data || []);
				}
				if (settlementsRes.status === "fulfilled") {
					setSettlements(settlementsRes.value.data?.data || []);
				}
			} catch (err) {
				console.error("Earnings load error:", err);
			} finally {
				setIsLoading(false);
			}
		};
		load();
	}, []);

	useEffect(() => {
		const loadTx = async () => {
			setTxLoading(true);
			try {
				const res = await api.get(
					`/api/earnings/provider/transactions?page=${txPage}&limit=10`,
				);
				setTransactions(res.data?.data || []);
				setTxMeta(res.data?.meta || {});
			} catch (err) {
				console.error("Transaction load error:", err);
			} finally {
				setTxLoading(false);
			}
		};
		loadTx();
	}, [txPage]);

	const growthPositive = (summary.growth_pct ?? 0) >= 0;

	const handleExportCSV = () => {
		if (transactions.length === 0) {
			toast.error("No transactions to export");
			return;
		}
		const headers = "Date,Booking ID,Entry Type,Bucket,Description,Direction,Amount (INR)\n";
		const rows = transactions
			.map((t) => {
				const desc = String(t.service_name || t.entry_type || "Ledger Entry").replace(/"/g, '""');
				return `"${t.date || t.created_at || ""}","${t.booking_id || ""}","${t.entry_type || ""}","${t.account_bucket || ""}","${desc}","${t.type || "credit"}","${t.amount || 0}"`;
			})
			.join("\n");
		const blob = new Blob([headers + rows], { type: "text/csv" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `earnings-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
		a.click();
		URL.revokeObjectURL(url);
		toast.success("Ledger statement exported as CSV");
	};

	const chartData = {
		labels: monthlyData.map((m) => m.label),
		datasets: [
			{
				label: "Net Earnings",
				data: monthlyData.map((m) => m.amount),
				backgroundColor: "rgba(124, 58, 237, 0.45)",
				borderColor: "rgba(168, 85, 247, 0.9)",
				borderWidth: 1.5,
				borderRadius: 8,
				hoverBackgroundColor: "rgba(124, 58, 237, 0.75)",
			},
		],
	};

	const chartOptions = {
		responsive: true,
		maintainAspectRatio: false,
		plugins: {
			legend: { display: false },
			tooltip: {
				backgroundColor: "#140b28",
				titleColor: "#94a3b8",
				bodyColor: "#f8fafc",
				borderColor: "rgba(255,255,255,0.1)",
				borderWidth: 1,
				padding: 12,
				cornerRadius: 12,
				displayColors: false,
				callbacks: {
					label(context) {
						return ` Net Earnings: ${formatCurrency(context.raw)}`;
					},
				},
			},
		},
		scales: {
			x: {
				grid: { display: false },
				ticks: { color: "#64748b", font: { size: 11, weight: "bold" } },
			},
			y: {
				grid: { color: "rgba(255,255,255,0.04)" },
				ticks: { color: "#64748b", font: { size: 11 } },
			},
		},
	};

	if (isLoading) {
		return <EarningsSkeleton />;
	}

	const netEarnings = summary.net_earnings ?? summary.total_earnings ?? 0;
	const grossEarnings = summary.gross_earnings ?? 0;
	const commissionDeducted = summary.commission_deducted ?? 0;
	const postLosses = (summary.refunds_deducted || 0) + (summary.chargebacks_deducted || 0);
	const availableBalance = summary.available_balance ?? 0;

	return (
		<div className="space-y-8">
			{/* Top Bar */}
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/[0.06]">
				<div>
					<div className="flex items-center gap-2.5 flex-wrap">
						<h1 className="font-mackinac text-2xl sm:text-3xl font-black text-white tracking-tight">
							Earnings &amp; Ledger
						</h1>
						<span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-300 border border-amber-500/25">
							Simulated Settlements Only
						</span>
					</div>
					<p className="text-xs sm:text-sm text-slate-400 mt-1 font-medium">
						Exact paise-tracked gross volume, snapshotted commissions, escrow holds, COD records, and simulated payouts.
					</p>
				</div>

				<div className="flex items-center gap-2.5">
					<button
						onClick={handleExportCSV}
						className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.08] text-xs font-bold transition-all cursor-pointer"
					>
						<Download size={14} className="text-violet-400" />
						<span>Export CSV Ledger</span>
					</button>
				</div>
			</div>

			{/* Earnings Overview Cards */}
			<div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
				{/* Main Payout Card (7 Cols) */}
				<div className="lg:col-span-7 p-6 sm:p-7 rounded-3xl bg-gradient-to-br from-[#160d31] to-[#0e0820] border border-violet-500/20 shadow-xl shadow-black/50 relative overflow-hidden flex flex-col justify-between space-y-6">
					<div className="flex items-center justify-between flex-wrap gap-2">
						<span className="text-[11px] font-extrabold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
							<ShieldCheck size={14} className="text-emerald-400" />
							Net Earnings (Ledger Verified)
						</span>
						<span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-violet-500/15 text-violet-200 border border-violet-500/25">
							Settled Internally (No Live Payouts)
						</span>
					</div>

					<div className="space-y-1.5">
						<div className="text-3xl sm:text-4xl font-black text-white tracking-tight">
							{formatCurrency(netEarnings)}
						</div>
						<p className="text-xs sm:text-sm text-slate-400">
							Gross Completed:{" "}
							<span className="font-bold text-slate-200">
								{formatCurrency(grossEarnings)}
							</span>{" "}
							· Commission:{" "}
							<span className="font-bold text-slate-200">
								-{formatCurrency(commissionDeducted)}
							</span>
							{postLosses > 0 && (
								<>
									{" "}· Refunds/Chargebacks:{" "}
									<span className="font-bold text-rose-300">
										-{formatCurrency(postLosses)}
									</span>
								</>
							)}
						</p>
					</div>

					{/* 3 Metrics Ribbon */}
					<div className="grid grid-cols-3 gap-3 pt-4 border-t border-white/[0.06]">
						<div>
							<span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
								This Month Net
							</span>
							<span className="text-sm sm:text-base font-extrabold text-white mt-0.5 block">
								{formatCurrency(summary.this_month)}
							</span>
						</div>
						<div>
							<span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
								Last Month Net
							</span>
							<span className="text-sm sm:text-base font-extrabold text-slate-300 mt-0.5 block">
								{formatCurrency(summary.last_month)}
							</span>
						</div>
						<div>
							<span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
								Monthly Change
							</span>
							<span
								className={`text-sm sm:text-base font-extrabold mt-0.5 flex items-center gap-1 ${
									growthPositive ? "text-emerald-400" : "text-slate-400"
								}`}
							>
								{growthPositive ? (
									<TrendingUp size={13} />
								) : (
									<TrendingDown size={13} />
								)}
								{summary.growth_pct !== null ? `${summary.growth_pct}%` : "—"}
							</span>
						</div>
					</div>
				</div>

				{/* Bucket Breakdown (5 Cols) */}
				<div className="lg:col-span-5 grid grid-cols-2 gap-4">
					<div className="p-5 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-lg flex flex-col justify-between">
						<span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
							Available Balance
						</span>
						<div className="mt-3">
							<span
								className={`text-xl sm:text-2xl font-black ${
									availableBalance < 0 ? "text-rose-400" : "text-emerald-300"
								}`}
							>
								{formatCurrency(availableBalance)}
							</span>
							<p className="text-[11.5px] text-slate-500 mt-1">
								{availableBalance < 0
									? "Post-settlement deduction owed"
									: "Online funds ready for simulated settlement"}
							</p>
						</div>
					</div>

					<div className="p-5 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-lg flex flex-col justify-between">
						<span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
							Pending Escrow
						</span>
						<div className="mt-3">
							<span className="text-xl sm:text-2xl font-black text-white">
								{formatCurrency(summary.pending_funds)}
							</span>
							<p className="text-[11.5px] text-slate-500 mt-1">
								{summary.disputed_funds > 0
									? `Held in dispute: ${formatCurrency(summary.disputed_funds)}`
									: "Active online bookings in escrow"}
							</p>
						</div>
					</div>

					<div className="p-5 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-lg flex flex-col justify-between">
						<span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
							COD Memo
						</span>
						<div className="mt-3">
							<span className="text-xl sm:text-2xl font-black text-white">
								{formatCurrency(summary.cod_gross_earnings)}
							</span>
							<p className="text-[11.5px] text-slate-500 mt-1">
								Commission owed: {formatCurrency(summary.cod_commission_owed)}
							</p>
						</div>
					</div>

					<div className="p-5 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-lg flex flex-col justify-between">
						<span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
							Settled &amp; Jobs
						</span>
						<div className="mt-3">
							<span className="text-xl sm:text-2xl font-black text-white">
								{formatCurrency(summary.settled_total)}
							</span>
							<p className="text-[11.5px] text-slate-500 mt-1">
								{summary.completed_jobs ?? 0} completed jobs total
							</p>
						</div>
					</div>
				</div>
			</div>

			{(summary.legacy_completed_jobs || 0) > 0 && (
				<div className="p-4 rounded-2xl bg-slate-900/60 border border-white/[0.08] flex items-start gap-3 text-xs text-slate-300">
					<Info size={16} className="text-violet-400 shrink-0 mt-0.5" />
					<div>
						<span className="font-bold text-white">
							Historical Pre-Ledger Bookings ({summary.legacy_completed_jobs} jobs · {formatCurrency(summary.legacy_gross_earnings)} gross)
						</span>
						<p className="text-slate-400 mt-0.5">
							Completed prior to ledger activation. Preserved for historical record only and excluded from withdrawable available balances.
						</p>
					</div>
				</div>
			)}

			{/* Chart & Activity Stream */}
			<div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
				{/* Revenue History Chart (7 Cols) */}
				<div className="lg:col-span-7 p-6 sm:p-7 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-xl space-y-6">
					<div className="flex items-center justify-between border-b border-white/[0.06] pb-4">
						<div>
							<h3 className="text-base font-extrabold text-white">
								Monthly Net Earnings
							</h3>
							<p className="text-sm text-slate-400">
								Verified ledger credits minus snapshotted commissions and deductions
							</p>
						</div>
						<span className="text-xs text-slate-400 font-mono">6 Months</span>
					</div>

					<div className="h-64 pt-2">
						{monthlyData.length === 0 ? (
							<div className="h-full flex items-center justify-center text-xs text-slate-500">
								No past earnings data available yet
							</div>
						) : (
							<Bar data={chartData} options={chartOptions} />
						)}
					</div>
				</div>

				{/* Transactions Stream Ledger (5 Cols) */}
				<div className="lg:col-span-5 p-6 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-xl flex flex-col justify-between space-y-4">
					<div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
						<h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-200 flex items-center gap-2">
							<Activity size={15} className="text-violet-400" />
							Ledger Entries
						</h3>
						<span className="text-[11px] text-slate-500 font-mono">
							Page {txPage} of {txMeta.total_pages || 1}
						</span>
					</div>

					<div className="flex-1">
						{txLoading ? (
							<div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-slate-500">
								<FadeLoader
									color="#8b5cf6"
									height={8}
									width={2.5}
									radius={1}
									margin={-2}
								/>
								<span className="mt-2 font-medium">
									Loading ledger...
								</span>
							</div>
						) : transactions.length === 0 ? (
							<div className="py-16 text-center text-slate-500 space-y-2">
								<FileText size={24} className="mx-auto text-slate-600" />
								<p className="text-xs">No ledger entries recorded yet</p>
							</div>
						) : (
							<div className="divide-y divide-white/[0.04]">
								{transactions.map((tx, idx) => {
									const isCredit = tx.type !== "deduction";
									const date = new Date(tx.date || tx.created_at);
									const label = ENTRY_LABELS[tx.entry_type] || tx.entry_type || "Entry";

									return (
										<div
											key={tx.id || idx}
											onClick={() => tx.booking_id && navigate("/provider/dashboard/bookings")}
											className="py-3 flex items-center justify-between gap-3 group cursor-pointer hover:bg-white/[0.02] px-2 rounded-xl transition-colors"
										>
											<div className="flex items-center gap-3 min-w-0">
												<div
													className={`w-7 h-7 rounded-lg flex items-center justify-center border shrink-0 ${
														isCredit
															? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
															: "bg-rose-500/10 text-rose-400 border-rose-500/20"
													}`}
												>
													{isCredit ? (
														<ArrowDownRight size={13} />
													) : (
														<ArrowUpRight size={13} />
													)}
												</div>
												<div className="min-w-0">
													<p className="text-sm font-bold text-slate-200 truncate group-hover:text-white transition-colors">
														{tx.service_name || label}
													</p>
													<span className="text-[11px] text-slate-500 font-mono block truncate">
														{label} · {tx.account_bucket || "ledger"} ·{" "}
														{isNaN(date)
															? "—"
															: date.toLocaleDateString("en-IN", {
																	month: "short",
																	day: "numeric",
																})}
														{tx.booking_id
															? ` · #${tx.booking_id.slice(0, 6)}`
															: ""}
													</span>
												</div>
											</div>

											<span
												className={`text-sm font-extrabold font-mono shrink-0 ${
													isCredit ? "text-emerald-400" : "text-rose-400"
												}`}
											>
												{isCredit ? "+" : "-"}
												{formatCurrency(Math.abs(tx.amount))}
											</span>
										</div>
									);
								})}
							</div>
						)}
					</div>

					{txMeta.total_pages > 1 && (
						<div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-xs">
							<button
								disabled={txPage <= 1}
								onClick={() => setTxPage((p) => Math.max(1, p - 1))}
								className="flex items-center gap-1 text-slate-400 hover:text-white disabled:opacity-40 cursor-pointer"
							>
								<ChevronLeft size={14} /> Previous
							</button>
							<button
								disabled={!txMeta.has_next_page}
								onClick={() => setTxPage((p) => p + 1)}
								className="flex items-center gap-1 text-slate-400 hover:text-white disabled:opacity-40 cursor-pointer"
							>
								Next <ChevronRight size={14} />
							</button>
						</div>
					)}
				</div>
			</div>

			{/* Simulated Settlements Section */}
			<div className="p-6 rounded-3xl bg-[#120a22] border border-white/[0.07] shadow-xl space-y-4">
				<div className="flex items-center justify-between flex-wrap gap-2 border-b border-white/[0.06] pb-3">
					<h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-200 flex items-center gap-2">
						<CreditCard size={15} className="text-violet-400" />
						Simulated Settlement History
					</h3>
					<span className="text-[11px] font-mono text-amber-300">
						Simulated Internal Records · No Bank Transfers
					</span>
				</div>
				{settlements.length === 0 ? (
					<p className="text-xs text-slate-500 py-4">
						No simulated settlements recorded yet.
					</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-left text-xs">
							<thead>
								<tr className="text-slate-500 border-b border-white/[0.06]">
									<th className="py-2 pr-4 font-bold uppercase">Reference</th>
									<th className="py-2 pr-4 font-bold uppercase">Mode</th>
									<th className="py-2 pr-4 font-bold uppercase">Status</th>
									<th className="py-2 pr-4 font-bold uppercase">Date</th>
									<th className="py-2 font-bold uppercase text-right">Amount</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-white/[0.04]">
								{settlements.map((s) => (
									<tr key={s.id} className="text-slate-300">
										<td className="py-2.5 pr-4 font-mono text-white">{s.reference_code}</td>
										<td className="py-2.5 pr-4">
											<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/20">
												Simulated Internal
											</span>
										</td>
										<td className="py-2.5 pr-4 capitalize">
											<span
												className={
													s.status === "reversed"
														? "text-rose-400 font-semibold"
														: "text-emerald-400 font-semibold"
												}
											>
												{s.status}
											</span>
										</td>
										<td className="py-2.5 pr-4 text-slate-400">
											{new Date(s.created_at).toLocaleDateString("en-IN")}
										</td>
										<td className="py-2.5 text-right font-mono font-bold text-white">
											{formatCurrency(s.amount)}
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

const EarningsSkeleton = () => (
	<div className="space-y-8 animate-pulse">
		<div className="flex justify-between items-center pb-6 border-b border-white/[0.06]">
			<div className="space-y-2">
				<div className="h-8 bg-white/[0.05] rounded-xl w-64" />
				<div className="h-4 bg-white/[0.03] rounded-lg w-48" />
			</div>
			<div className="h-10 w-36 bg-white/[0.05] rounded-xl" />
		</div>
		<div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
			<div className="lg:col-span-7 h-64 bg-white/[0.03] rounded-3xl border border-white/[0.05]" />
			<div className="lg:col-span-5 grid grid-cols-2 gap-4">
				{[...Array(4)].map((_, i) => (
					<div
						key={i}
						className="h-28 bg-white/[0.03] rounded-3xl border border-white/[0.05]"
					/>
				))}
			</div>
		</div>
	</div>
);
