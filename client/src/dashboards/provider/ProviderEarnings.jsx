import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import api from "../../api/axiosInstance";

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
import { formatDay, formatINR, shortRef } from "../../utils/format";
import { Button, EmptyState, ErrorState, PageHeader, Skeleton, Slip } from "../../ui/kit";
import { toast } from "sonner";

ChartJS.register(
	CategoryScale,
	LinearScale,
	BarElement,
	Title,
	Tooltip,
	Legend,
);

// What each ledger entry means to the person reading it.
const ENTRY_LABELS = {
	escrow_capture: "Customer paid, on hold",
	escrow_release: "Released from hold",
	booking_earning: "Finished job",
	platform_commission: "Platform fee",
	commission_reversal: "Platform fee returned",
	refund_debit: "Refund to customer",
	dispute_hold_out: "Moved to dispute hold",
	dispute_hold_in: "Held while disputed",
	dispute_release_out: "Dispute hold ended",
	dispute_release_in: "Returned after dispute",
	chargeback_loss: "Lost to a chargeback",
	settlement_debit: "Test payout",
	settlement_reversal: "Test payout reversed",
	manual_adjustment: "Adjustment",
};
const entryLabel = (tx) => ENTRY_LABELS[tx.entry_type] || "Entry";
const minus = (n) => `${n > 0 ? "−" : ""}${formatINR(Math.abs(n))}`;
const signed = (n) => `${n < 0 ? "−" : ""}${formatINR(Math.abs(n))}`;

export default function ProviderEarnings() {
	const [summaryReady, setSummaryReady] = useState(false);
	const [txFailed, setTxFailed] = useState(false);
	const [loadError, setLoadError] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [isLoading, setIsLoading] = useState(true);
	const [summary, setSummary] = useState({});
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
				setLoadError([summaryRes, monthlyRes, settlementsRes].some((res) => res.status === "rejected"));
				setSummaryReady(summaryRes.status === "fulfilled");
				if (summaryRes.status === "fulfilled")
					setSummary(summaryRes.value.data || {});
				if (monthlyRes.status === "fulfilled")
					setMonthlyData(monthlyRes.value.data || []);
				if (settlementsRes.status === "fulfilled")
					setSettlements(settlementsRes.value.data?.data || []);
			} catch (err) {
				console.error("Earnings load error:", err);
			} finally {
				setIsLoading(false);
			}
		};
		load();
	}, [reloadKey]);

	useEffect(() => {
		const loadTx = async () => {
			setTxLoading(true);
			try {
				const res = await api.get(
					`/api/earnings/provider/transactions?page=${txPage}&limit=10`,
				);
				setTxFailed(false);
				setTransactions(res.data?.data || []);
				setTxMeta(res.data?.meta || {});
			} catch (err) {
				console.error("Transaction load error:", err);
				setTxFailed(true);
			} finally {
				setTxLoading(false);
			}
		};
		loadTx();
	}, [txPage, reloadKey]);

	// Export CSV
	const handleExportCSV = () => {
		if (transactions.length === 0) {
			toast.error("No transactions to export");
			return;
		}
		const cell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
		const headers = "Date,Booking ID,Entry Type,Bucket,Description,Direction,Amount (INR)\n";
		const rows = transactions
			.map((t) => [t.created_at || t.date, t.booking_id, t.entry_type, t.account_bucket, t.service_name || entryLabel(t), t.type || "credit", t.amount || 0].map(cell).join(","))
			.join("\n");
		const blob = new Blob([headers + rows], { type: "text/csv" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `earnings-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
		a.click();
		URL.revokeObjectURL(url);
		toast.success("CSV downloaded");
	};

	const chartData = {
		labels: monthlyData.map((m) => m.label),
		datasets: [
			{
				label: "Earned after fees",
				data: monthlyData.map((m) => m.amount),
				backgroundColor: "#6a34c8",
				hoverBackgroundColor: "#4d2398",
				borderRadius: 4,
				maxBarThickness: 56,
			},
		],
	};

	const chartOptions = {
		responsive: true,
		maintainAspectRatio: false,
		plugins: {
			legend: { display: false },
			tooltip: {
				backgroundColor: "#221437",
				titleColor: "#e2dcee",
				bodyColor: "#ffffff",
				padding: 12,
				cornerRadius: 12,
				displayColors: false,
				callbacks: {
					label: function (context) {
						return formatINR(context.raw);
					},
				},
			},
		},
		scales: {
			x: {
				grid: { display: false },
				ticks: { color: "#55486d", font: { size: 13 } },
			},
			y: {
				grid: { color: "#e2dcee" },
				ticks: {
					color: "#55486d",
					font: { size: 12 },
					callback: (v) => formatINR(v),
				},
			},
		},
	};

	if (isLoading) {
		return <div role="status" aria-label="Loading earnings" className="space-y-6"><Skeleton className="h-20" /><Skeleton className="h-56" /><Skeleton className="h-64" /></div>;
	}


	const net = summary.net_earnings ?? summary.total_earnings ?? 0;
	const available = summary.available_balance || 0;
	const deductions = [
		["Platform fees", summary.commission_deducted || 0],
		["Refunds", summary.refunds_deducted || 0],
		["Chargebacks", summary.chargebacks_deducted || 0],
	].filter(([label, amount]) => label === "Platform fees" || amount > 0);
	const growth = summary.growth_pct;
	const facts = [
		["This month", signed(summary.this_month || 0), !summary.last_month || growth === null || growth === undefined ? null : Number(growth) === 0 ? "Same as last month" : `${growth >= 0 ? "Up" : "Down"} ${Math.abs(growth)}% on last month`],
		["Last month", signed(summary.last_month || 0)],
		["Balance", signed(available), available < 0 ? "Owed back after a refund or chargeback" : "Online earnings, ready to pay out"],
		["On hold", formatINR(summary.pending_funds || 0), summary.disputed_funds > 0 ? `Plus ${formatINR(summary.disputed_funds)} held in a dispute` : "Paid online, released when you finish the job"],
		["Cash jobs", formatINR(summary.cod_gross_earnings || 0), `${formatINR(summary.cod_commission_owed || 0)} platform fee owed`],
		["Paid out", formatINR(summary.settled_total || 0), "Test payouts so far"],
	];

	return (
		<div className="space-y-8">
			<PageHeader title="Earnings" actions={<Button variant="secondary" icon={Download} onClick={handleExportCSV} disabled={!transactions.length}>Download this page (CSV)</Button>}>What you've earned from finished jobs, after fees and refunds.</PageHeader>
			{(loadError || txFailed) && <ErrorState title="Some earnings didn't load" onRetry={() => setReloadKey((key) => key + 1)} />}

			{/* Never show ₹0 for money we simply failed to load. */}
			{summaryReady && <div className="grid items-start gap-6 lg:grid-cols-[22rem_1fr]">
				<Slip topClassName="p-6" stubClassName="p-6" stub={<>
					<p className="font-bold text-ink">You keep</p>
					<p className="mt-1 text-4xl font-bold tracking-tight text-leaf">{signed(net)}</p>
				</>}>
					<dl className="space-y-3">
						<div className="flex justify-between gap-4"><dt className="text-ink-2">Finished jobs, all time</dt><dd className="font-bold text-ink">{formatINR(summary.gross_earnings || 0)}</dd></div>
						{deductions.map(([label, amount]) => <div key={label} className="flex justify-between gap-4"><dt className="text-ink-2">{label}</dt><dd className="font-bold text-ink">{minus(amount)}</dd></div>)}
						{summary.adjustments_net ? <div className="flex justify-between gap-4"><dt className="text-ink-2">Adjustments</dt><dd className="font-bold text-ink">{signed(summary.adjustments_net)}</dd></div> : null}
					</dl>
				</Slip>
				<dl className="grid grid-cols-2 overflow-hidden rounded-2xl xl:grid-cols-3 border border-line bg-line [gap:1px]">
					{facts.map(([label, value, note]) => (
						<div key={label} className="bg-sheet p-4 sm:p-5"><dt className="text-[15px] text-ink-2">{label}</dt><dd className="mt-1 text-2xl font-bold tracking-tight text-ink">{value}</dd>{note && <dd className="mt-0.5 text-sm text-ink-2">{note}</dd>}</div>
					))}
				</dl>
			</div>}

			{summary.legacy_completed_jobs > 0 && (
				<p className="rounded-2xl bg-mist px-5 py-4 text-[15px] text-ink-2">
					<span className="font-bold text-ink">{summary.legacy_completed_jobs} older {summary.legacy_completed_jobs === 1 ? "job" : "jobs"}, worth {formatINR(summary.legacy_gross_earnings || 0)}, {summary.legacy_completed_jobs === 1 ? "isn't" : "aren't"} counted here.</span> They were finished before exact fee records began, so they don't add to your balance.
				</p>
			)}

			<section aria-labelledby="monthly-heading" className="rounded-3xl glass p-5 sm:p-6">
				<h2 id="monthly-heading" className="text-xl font-bold text-ink">Earned by month, after fees</h2>
				{monthlyData.length === 0 ? <p className="mt-2 text-ink-2">Your first finished job starts this chart.</p> : <>
					<div className="mt-5 h-60" aria-hidden="true"><Bar data={chartData} options={chartOptions} /></div>
					<p className="sr-only">{monthlyData.map((m) => `${m.label}: ${formatINR(m.amount)}`).join(", ")}</p>
				</>}
			</section>

			<section aria-labelledby="payments-heading">
				<h2 id="payments-heading" className="text-xl font-bold text-ink">Every entry</h2>
				<p className="mt-1 text-[15px] text-ink-2">Each payment, fee, hold and refund, newest first.</p>
				{txLoading && !transactions.length ? <Skeleton className="mt-3 h-40" />
					: transactions.length === 0 ? <EmptyState className="mt-3" scene="paperTrail" title="Nothing recorded yet">Entries appear once a customer pays or you finish a job.</EmptyState>
						: (
							<ul className="mt-3 divide-y divide-line rounded-3xl glass">
								{transactions.map((tx, i) => (
									<li key={tx.id || tx.booking_id || i} className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
										<div className="min-w-0"><p className="truncate font-semibold text-ink">{entryLabel(tx)}</p><p className="truncate text-sm text-ink-2">{[formatDay(tx.created_at || tx.date, { day: "numeric", month: "short", year: "numeric" }), tx.booking_id && tx.service_name, tx.booking_id ? shortRef(tx.booking_id) : tx.settlement_reference].filter(Boolean).join(", ")}</p></div>
										<p className={`shrink-0 font-bold ${tx.type === "deduction" ? "text-rust" : "text-ink"}`}>{tx.type === "deduction" ? "−" : ""}{formatINR(Math.abs(tx.amount))}</p>
									</li>
								))}
							</ul>
						)}
				{txMeta.total_pages > 1 && (
					<nav aria-label="Pages" className="mt-4 flex items-center justify-between">
						<Button variant="secondary" size="sm" disabled={txPage <= 1 || txLoading} onClick={() => setTxPage((p) => p - 1)}>Previous</Button>
						<p className="text-sm text-ink-2">Page {txPage} of {txMeta.total_pages}</p>
						<Button variant="secondary" size="sm" disabled={!txMeta.has_next_page || txLoading} onClick={() => setTxPage((p) => p + 1)}>Next</Button>
					</nav>
				)}
			</section>

			<section aria-labelledby="payouts-heading">
				<h2 id="payouts-heading" className="text-xl font-bold text-ink">Payouts</h2>
				<p className="mt-1 text-[15px] text-ink-2">These are test records only. No money is sent to a bank account yet.</p>
				{settlements.length === 0 ? <p className="mt-3 rounded-2xl bg-mist px-5 py-4 text-ink-2">No test payouts yet.</p> : (
					<ul className="mt-3 divide-y divide-line rounded-3xl glass">
						{settlements.map((s) => (
							<li key={s.id} className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
								<div className="min-w-0"><p className="truncate font-semibold text-ink">{s.reference_code}</p><p className="text-sm text-ink-2">{formatDay(s.created_at, { day: "numeric", month: "short", year: "numeric" })}, <span className={s.status === "reversed" ? "text-rust" : ""}>{s.status}</span></p></div>
								<p className={`shrink-0 font-bold ${s.status === "reversed" ? "text-ink-2 line-through" : "text-ink"}`}>{formatINR(s.amount)}</p>
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
