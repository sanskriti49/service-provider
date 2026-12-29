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
import { estimateFee, estimateNet, PLATFORM_FEE_LABEL } from "../../utils/platform";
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

export default function ProviderEarnings() {
	const [summaryReady, setSummaryReady] = useState(false);
	const [txFailed, setTxFailed] = useState(false);
	const [loadError, setLoadError] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [isLoading, setIsLoading] = useState(true);
	const [summary, setSummary] = useState({
		total_earnings: 0,
		this_month: 0,
		last_month: 0,
		pending_payout: 0,
		completed_jobs: 0,
		growth_pct: null,
	});
	const [monthlyData, setMonthlyData] = useState([]);
	const [transactions, setTransactions] = useState([]);
	const [txPage, setTxPage] = useState(1);
	const [txMeta, setTxMeta] = useState({
		total_pages: 1,
		has_next_page: false,
	});
	const [txLoading, setTxLoading] = useState(false);

	useEffect(() => {
		const load = async () => {
			try {
				const [summaryRes, monthlyRes] = await Promise.allSettled([
					api.get("/api/earnings/provider/summary"),
					api.get("/api/earnings/provider/monthly"),
				]);
				setLoadError(summaryRes.status === "rejected" || monthlyRes.status === "rejected");
				setSummaryReady(summaryRes.status === "fulfilled");
				if (summaryRes.status === "fulfilled")
					setSummary(summaryRes.value.data || {});
				if (monthlyRes.status === "fulfilled")
					setMonthlyData(monthlyRes.value.data || []);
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
		const headers = "Date,Booking ID,Service,Type,Amount (INR)\n";
		const rows = transactions
			.map(
				(t) =>
					`"${t.date || t.created_at || ""}","${t.booking_id || ""}","${t.description || t.service_name || "Job"}","${t.type || "credit"}","${t.amount || 0}"`,
			)
			.join("\n");
		const blob = new Blob([headers + rows], { type: "text/csv" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `earnings-report-${new Date().toISOString().slice(0, 10)}.csv`;
		a.click();
		URL.revokeObjectURL(url);
		toast.success("CSV downloaded");
	};

	const chartData = {
		labels: monthlyData.map((m) => m.label),
		datasets: [
			{
				label: "Finished work",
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


	const jobs = summary.completed_jobs || 0;
	const growth = summary.growth_pct;
	const facts = [
		["This month", formatINR(summary.this_month || 0), growth === null || growth === undefined ? null : Number(growth) === 0 ? "Same as last month" : `${growth >= 0 ? "Up" : "Down"} ${Math.abs(growth)}% on last month`],
		["Last month", formatINR(summary.last_month || 0)],
		["Average job", jobs > 0 ? formatINR(Math.round((summary.total_earnings || 0) / jobs)) : "–", `${jobs} finished`],
		["Paid online, still to do", formatINR(summary.pending_payout || 0), "Counts once you finish the job"],
	];

	return (
		<div className="space-y-8">
			<PageHeader title="Earnings" actions={<Button variant="secondary" icon={Download} onClick={handleExportCSV} disabled={!transactions.length}>Download this page (CSV)</Button>}>What you've earned from finished jobs, before and after fees.</PageHeader>
			{(loadError || txFailed) && <ErrorState title="Some earnings didn't load" onRetry={() => setReloadKey((key) => key + 1)} />}

			{/* Never show ₹0 for money we simply failed to load. */}
			{summaryReady && <div className="grid items-start gap-6 lg:grid-cols-[22rem_1fr]">
				<Slip topClassName="p-6" stubClassName="p-6" stub={<>
					<p className="font-bold text-ink">You keep about</p>
					<p className="mt-1 text-4xl font-bold tracking-tight text-leaf">{formatINR(estimateNet(summary.total_earnings || 0))}</p>
				</>}>
					<dl className="space-y-3">
						<div className="flex justify-between"><dt className="text-ink-2">Finished jobs, all time</dt><dd className="font-bold text-ink">{formatINR(summary.total_earnings || 0)}</dd></div>
						<div className="flex justify-between"><dt className="text-ink-2">Platform fee, est. {PLATFORM_FEE_LABEL}</dt><dd className="font-bold text-ink">{summary.total_earnings > 0 ? "−" : ""}{formatINR(estimateFee(summary.total_earnings || 0))}</dd></div>
					</dl>
				</Slip>
				<dl className="grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-line [gap:1px]">
					{facts.map(([label, value, note]) => (
						<div key={label} className="bg-sheet p-4 sm:p-5"><dt className="text-[15px] text-ink-2">{label}</dt><dd className="mt-1 text-2xl font-bold tracking-tight text-ink">{value}</dd>{note && <dd className="mt-0.5 text-sm text-ink-2">{note}</dd>}</div>
					))}
				</dl>
			</div>}

			<section aria-labelledby="monthly-heading" className="rounded-3xl glass p-5 sm:p-6">
				<h2 id="monthly-heading" className="text-xl font-bold text-ink">Finished work by month</h2>
				{monthlyData.length === 0 ? <p className="mt-2 text-ink-2">Your first finished job starts this chart.</p> : <>
					<div className="mt-5 h-60" aria-hidden="true"><Bar data={chartData} options={chartOptions} /></div>
					<p className="sr-only">{monthlyData.map((m) => `${m.label}: ${formatINR(m.amount)}`).join(", ")}</p>
				</>}
			</section>

			<section aria-labelledby="payments-heading">
				<h2 id="payments-heading" className="text-xl font-bold text-ink">Payments</h2>
				<p className="mt-1 text-[15px] text-ink-2">Online payments and cash from finished jobs, at full price.</p>
				{txLoading && !transactions.length ? <Skeleton className="mt-3 h-40" />
					: transactions.length === 0 ? <EmptyState className="mt-3" scene="paperTrail" title="No payments yet">They're listed here once a customer pays.</EmptyState>
						: (
							<ul className="mt-3 divide-y divide-line rounded-3xl glass">
								{transactions.map((tx, i) => (
									<li key={tx.id || tx.booking_id || i} className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
										<div className="min-w-0"><p className="truncate font-semibold text-ink">{tx.description || tx.service_name || "Job"}</p><p className="text-sm text-ink-2">{formatDay(tx.date || tx.created_at, { day: "numeric", month: "short", year: "numeric" })}{tx.booking_id ? `, ${shortRef(tx.booking_id)}` : ""}{tx.type === "deduction" ? ", cancelled" : ""}</p></div>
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
		</div>
	);
}
