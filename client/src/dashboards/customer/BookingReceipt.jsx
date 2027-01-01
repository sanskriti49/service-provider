import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { ChevronLeft, Printer } from "lucide-react";
import api from "../../api/axiosInstance";
import Logo from "../../ui/Logo";
import { Button, EmptyState, ErrorState, Skeleton } from "../../ui/kit";
import { formatDay, formatINR, formatTime } from "../../utils/format";

const LONG = { day: "numeric", month: "long", year: "numeric" };
const paidOn = new Intl.DateTimeFormat("en-IN", { ...LONG, timeZone: "Asia/Kolkata" });
const rupees = (paise) => formatINR(paise / 100);

function Row({ label, children }) {
	return <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-6"><dt className="shrink-0 text-ink-2">{label}</dt><dd className="min-w-0 break-words font-semibold text-ink sm:text-right">{children}</dd></div>;
}

/** One page to print or save. The browser's print dialog makes the PDF. */
export default function BookingReceipt() {
	const { bookingId } = useParams();
	const [receipt, setReceipt] = useState(null);
	const [problem, setProblem] = useState(null);
	const [retry, setRetry] = useState(0);

	useEffect(() => {
		const request = new AbortController();
		setProblem(null);
		api.get(`/api/bookings/${encodeURIComponent(bookingId)}/receipt`, { signal: request.signal })
			.then(({ data }) => setReceipt(data))
			.catch((error) => { if (!request.signal.aborted) setProblem({ status: error.response?.status, message: error.response?.data?.message }); });
		return () => request.abort();
	}, [bookingId, retry]);

	// Browsers suggest the page title as the PDF's file name.
	useEffect(() => {
		if (!receipt) return undefined;
		const before = document.title;
		document.title = `TaskGenie receipt ${receipt.number}`;
		return () => { document.title = before; };
	}, [receipt]);

	const online = receipt?.payment_method === "online";
	return (
		<main className="mx-auto min-h-screen w-full max-w-2xl px-4 py-6 sm:py-10 print:max-w-none print:p-0">
			<div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
				<Button to="/dashboard/bookings?tab=history" variant="quiet" size="sm" icon={ChevronLeft} className="-ml-3">My bookings</Button>
				{receipt && <Button icon={Printer} onClick={() => window.print()}>Print or save as PDF</Button>}
			</div>
			{problem ? (
				[404, 409].includes(problem.status)
					? <EmptyState scene="search" title="No receipt for this booking" action={<Button to="/dashboard/bookings">My bookings</Button>}>{problem.status === 409 ? problem.message : "Check the link, or open it from My bookings."}</EmptyState>
					: <ErrorState title="Your receipt didn't load" onRetry={() => setRetry((n) => n + 1)} />
			) : !receipt ? <div role="status" aria-label="Loading receipt"><Skeleton className="h-[32rem]" /></div> : (
				<article className="rounded-3xl border border-line bg-white p-6 text-[15px] sm:p-10 print:rounded-none print:border-0 print:p-0">
					<header className="flex items-start justify-between gap-4 border-b border-line pb-6">
						<Logo size="md" theme="light" />
						<div className="text-right"><h1 className="text-2xl text-ink">Receipt</h1><p className="mt-1 text-ink-2">{receipt.number}</p></div>
					</header>
					<dl className="space-y-3 border-b border-line py-6">
						<Row label="Service">{receipt.service}</Row>
						<Row label="Provider">{receipt.provider}</Row>
						<Row label="For">{receipt.customer}</Row>
						<Row label="Booked for">{formatDay(receipt.date, { weekday: "long", ...LONG })}, {formatTime(receipt.start_time)}</Row>
						{receipt.address && <Row label="Where">{receipt.address}</Row>}
					</dl>
					<dl className="space-y-3 border-b border-line py-6">
						<Row label="Paid">{online ? "Online" : "In cash to the provider"}{receipt.paid_at && `, ${paidOn.format(new Date(receipt.paid_at))}`}</Row>
						{receipt.payment_id && <Row label="Payment reference">{receipt.payment_id}</Row>}
						<Row label="Price">{rupees(receipt.price_paise)}</Row>
						{receipt.refunded_paise > 0 && <Row label="Refunded">−{rupees(receipt.refunded_paise)}</Row>}
						{receipt.refunding_paise > 0 && <Row label="Refund on its way">{rupees(receipt.refunding_paise)}</Row>}
					</dl>
					<p className="flex items-baseline justify-between gap-6 pt-6"><span className="text-lg font-bold text-ink">{receipt.refunded_paise > 0 ? "You paid in the end" : "Total paid"}</span><span className="text-3xl font-bold tracking-tight text-ink">{rupees(receipt.total_paise)}</span></p>
					<p className="mt-8 text-sm text-ink-2">This is a record of your payment, not a GST tax invoice. If you need one, ask your provider.</p>
				</article>
			)}
		</main>
	);
}
