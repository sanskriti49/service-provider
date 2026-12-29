import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
	AlertTriangle,
	Hourglass,
	CheckCircle2,
	RotateCw,
	CreditCard,
	Clock,
	XCircle,
	ArrowRight,
	Copy,
	Check,
	LifeBuoy,
	ShieldCheck,
	Calendar,
	Sparkles,
	ExternalLink,
	RefreshCw,
	HelpCircle,
	Tag,
} from "lucide-react";
import api from "../../api/axiosInstance";
import { useAuth } from "../../contexts/AuthContext";
import SupportTicketModal from "../../ui/SupportTicketModal";
import { EmptyState } from "../../ui/kit";

const formatINR = (n) => {
	if (n === null || n === undefined || isNaN(n)) return "Amount under review";
	const num = Number(n);
	const hasPaise = num % 1 !== 0;
	return new Intl.NumberFormat("en-IN", {
		style: "currency",
		currency: "INR",
		minimumFractionDigits: hasPaise ? 2 : 0,
		maximumFractionDigits: 2,
	}).format(num);
};

function formatCountdown(seconds) {
	if (seconds <= 0) return "Expired";
	const mins = Math.floor(seconds / 60);
	const secs = seconds % 60;
	return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const loadRazorpayScript = () =>
	new Promise((resolve) => {
		if (typeof window !== "undefined" && window.Razorpay) return resolve(true);
		const script = document.createElement("script");
		script.src = "https://checkout.razorpay.com/v1/checkout.js";
		script.onload = () => resolve(true);
		script.onerror = () => resolve(false);
		document.body.appendChild(script);
	});

export default function BookingPaymentRecovery({
	initialData = null,
	onRecoveryDataChange = null,
	onOpenTicketModal = null,
	onRecoveryCountChange = null,
}) {
	const navigate = useNavigate();
	const [searchParams] = useSearchParams();
	const referencedBooking = searchParams.get("booking");
	const activeAction = useRef(false);
	const { user } = useAuth();

	const [loading, setLoading] = useState(!initialData);
	const [, setRefreshing] = useState(false);
	const [recoveryData, setRecoveryData] = useState(
		initialData || {
			interrupted_checkouts: [],
			refunds: [],
			summary: {
				interrupted_count: 0,
				active_holds_count: 0,
				pending_refunds_count: 0,
				failed_refunds_count: 0,
				uncertain_refunds_count: 0,
				total_refund_amount_pending: 0,
				has_actionable_items: false,
			},
		},
	);

	// Sub-section filter: 'all' | 'checkouts' | 'refunds'
	const [refundFilter, setRefundFilter] = useState("all"); // 'all' | 'pending' | 'failed' | 'processed'
	const [refundPage, setRefundPage] = useState(1);
	const REFUNDS_PER_PAGE = 5;

	// Reset page when filter changes
	useEffect(() => {
		setRefundPage(1);
	}, [refundFilter]);

	// Local state for actions
	const [resumingBookingId, setResumingBookingId] = useState(null);
	const [reconcilingRefundId, setReconcilingRefundId] = useState(null);
	const [releasingBookingId, setReleasingBookingId] = useState(null);
	const [copiedKey, setCopiedKey] = useState(null);

	// Support Ticket prefill modal state
	const [supportModalOpen, setSupportModalOpen] = useState(false);
	const [supportCategory, setSupportCategory] = useState("refund");
	const [supportSubject, setSupportSubject] = useState("");
	const [supportMessage, setSupportMessage] = useState("");

	// 1. Fetch Recovery Items
	const fetchRecoveryData = useCallback(async (isSilent = false) => {
		if (!isSilent) setLoading(true);
		else setRefreshing(true);

		try {
			const res = await api.get("/api/bookings/recovery/items");
			if (res.data?.success) {
				setRecoveryData(res.data);
				if (onRecoveryDataChange) onRecoveryDataChange(res.data);
				if (onRecoveryCountChange) {
					const count =
						(res.data.summary?.active_holds_count || 0) +
						(res.data.summary?.failed_refunds_count || 0) +
						(res.data.summary?.uncertain_refunds_count || 0);
					onRecoveryCountChange(count);
				}
			}
		} catch (err) {
			console.error("Failed to load recovery items:", err);
			toast.error("Could not load payment recovery data.");
		} finally {
			setLoading(false);
			setRefreshing(false);
		}
	}, [onRecoveryDataChange, onRecoveryCountChange]);

	useEffect(() => {
		fetchRecoveryData();
	}, [fetchRecoveryData]);

	// Live Countdown Tick for Active Holds (anchored to hold_expires_at timestamp to avoid drift)
	useEffect(() => {
		const interval = setInterval(() => {
			setRecoveryData((prev) => {
				let changed = false;
				const now = Date.now();
				const updatedCheckouts = prev.interrupted_checkouts.map((item) => {
					if (!item.hold_expires_at) return item;
					const expiryMs = new Date(item.hold_expires_at).getTime();
					if (isNaN(expiryMs)) return item;
					const remaining = Math.max(0, Math.floor((expiryMs - now) / 1000));
					const isActive = remaining > 0 && item.status === "pending";
					if (remaining !== item.seconds_remaining || isActive !== item.is_hold_active) {
						changed = true;
						return {
							...item,
							seconds_remaining: remaining,
							is_hold_active: isActive,
						};
					}
					return item;
				});

				if (!changed) return prev;
				return {
					...prev,
					interrupted_checkouts: updatedCheckouts,
					summary: {
						...prev.summary,
						active_holds_count: updatedCheckouts.filter((c) => c.is_hold_active).length,
					},
				};
			});
		}, 1000);
		return () => clearInterval(interval);
	}, []);

	// Copy to clipboard helper
	const handleCopy = (text, key) => {
		if (!text) return;
		navigator.clipboard.writeText(text);
		setCopiedKey(key);
		setTimeout(() => setCopiedKey(null), 2000);
		toast.success("Copied reference to clipboard");
	};

	// 2. Resume Checkout Handler
	const handleResumeCheckout = async (checkout) => {
		if (activeAction.current) return;
		activeAction.current = true;
		setResumingBookingId(checkout.booking_id);
		let modalOpen = false;
		let verifying = false;
		const finish = () => {
			activeAction.current = false;
			setResumingBookingId(null);
		};
		try {
			const res = await api.post(`/api/bookings/${checkout.booking_id}/resume-checkout`, null, { timeout: 30000 });
			if (!res.data?.can_pay) {
				const { code, booking, message } = res.data;
				if (code === "PAYMENT_CONFIRMED") {
					navigate("/booking-success", { state: { success: true, booking, address: booking.address }, replace: true });
					return;
				}
				if (code === "REFUND_STATUS") {
					toast.info("Payment was received. See the current refund status below.");
				} else if (code === "BOOKING_CANCELLED") {
					toast.info("This booking was cancelled.");
				} else {
					toast.warning(message || "Checkout cannot be resumed yet.");
				}
				fetchRecoveryData(true);
				return;
			}

			const orderId = res.data.razorpay_order;
			const ok = await loadRazorpayScript();
			if (!ok) {
				toast.error("Could not load payment gateway. Please check your internet connection.");
				return;
			}

			const rzpKey = import.meta.env.VITE_RAZORPAY_KEY_ID;
			const rzpAmount = Math.round(Number(res.data.booking.price) * 100);

			const rzpOptions = {
				key: rzpKey,
				retry: { enabled: false },
				amount: rzpAmount,
				currency: "INR",
				name: "TaskGenie",
				description: `Payment for ${checkout.service_name || "Home Service"}`,
				order_id: orderId,
				handler: async (response) => {
					verifying = true;
					try {
						toast.loading("Verifying transaction...");
						const verifyRes = await api.post("/api/bookings/verify-payment", {
							...response,
							razorpay_order_id: response.razorpay_order_id || orderId,
							booking_id: checkout.booking_id,
						}, { timeout: 20000 });

						toast.dismiss();
						if (verifyRes.data?.refund_pending) {
							toast.error("Payment received. Check your refund status below.");
							fetchRecoveryData(true);
							return;
						}

						if (verifyRes.data?.booking) {
							toast.success("Payment received");
							navigate("/booking-success", {
								state: {
									success: true,
									booking: verifyRes.data.booking,
									address: res.data.booking.address,
								},
								replace: true,
							});
						} else {
							toast.error("Payment verification failed. Please contact support.");
							fetchRecoveryData(true);
						}
					} catch (verErr) {
						toast.dismiss();
						console.error("Verification error:", verErr);
						toast.warning("Payment confirmation pending. Please do not re-pay. We are reconciling status with the payment gateway.");
						fetchRecoveryData(true);
					} finally { finish(); }
				},
				modal: {
					ondismiss: () => {
						if (verifying) return;
						finish();
						toast("Payment paused. Check its status before retrying.");
						fetchRecoveryData(true);
					},
				},
				prefill: {
					name: user?.name || "Customer",
					email: user?.email || "customer@taskgenie.com",
					contact: user?.phone || "+919876543210",
				},
				theme: { color: "#7c3aed" },
			};

			const rzp = new window.Razorpay(rzpOptions);
			rzp.on("payment.failed", () => {
				toast.warning("Payment wasn’t confirmed. Check its status before trying again.");
			});
			rzp.open();
			modalOpen = true;
		} catch (err) {
			console.error("Resume checkout error:", err);
			const msg = err.response?.data?.message || "Failed to resume checkout.";
			toast.error(msg);
			fetchRecoveryData(true);
		} finally {
			if (!modalOpen) finish();
		}
	};

	// 3. Cancel & Release Unpaid Booking Slot
	const handleReleaseSlot = async (bookingId) => {
		if (activeAction.current) return;
		activeAction.current = true;
		setReleasingBookingId(bookingId);
		try {
			const { data } = await api.delete(`/api/bookings/${bookingId}/unpaid`, { timeout: 30000 });
			if (!data.success) {
				toast.warning(data.message || "We could not confirm that the slot was released.");
				return;
			}
			toast.success("Held slot released successfully.");
			fetchRecoveryData(true);
		} catch (err) {
			console.error("Failed to release slot:", err);
			toast.error(err.response?.data?.message || "Could not release slot.");
		} finally {
			activeAction.current = false;
			setReleasingBookingId(null);
		}
	};

	// 4. Reconcile Customer Refund Live
	const handleReconcileRefund = async (refundId, canReconcile = true) => {
		if (canReconcile === false || String(refundId).startsWith("synth-")) {
			toast.error("We can't check this one automatically. Open a ticket and we'll look into it.");
			return;
		}
		setReconcilingRefundId(refundId);
		try {
			const res = await api.post(`/api/bookings/recovery/reconcile-refund/${refundId}`);
			if (res.data?.synced) {
				toast.success("Refund status is up to date.");
			} else {
				toast.warning(res.data?.message || "We couldn't reach the payment company. This is the last status we have.");
			}
			fetchRecoveryData(true);
		} catch (err) {
			console.error("Reconcile error:", err);
			const msg = err.response?.data?.message || "We couldn't check just now. Try again shortly.";
			toast.warning(msg);
			fetchRecoveryData(true);
		} finally {
			setReconcilingRefundId(null);
		}
	};

	// 5. Open Prefilled Support Ticket
	const handleOpenTicketForRefund = (refund) => {
		const subject = `Refund inquiry: ${refund.service_name} (Booking #${refund.booking_id.slice(0, 8)})`;
		const message = `I need help with this refund:\n- Service: ${refund.service_name}\n- Provider: ${refund.provider_name}\n- Amount: ${formatINR(refund.amount_inr)}\n- Current Status: ${refund.status_label}\n- Refund reference: ${refund.gateway_refund_id || "Pending"}\n- Payment ID: ${refund.payment_id || "N/A"}\n${refund.last_error ? `- Note / Error: ${refund.last_error}\n` : ""}`;

		setSupportCategory("refund");
		setSupportSubject(subject);
		setSupportMessage(message);

		if (onOpenTicketModal) {
			onOpenTicketModal({
				category: "refund",
				subject,
				message,
			});
		} else {
			setSupportModalOpen(true);
		}
	};

	// Filtered Refunds & Pagination
	const filteredRefunds = useMemo(() => {
		if (refundFilter === "all") return recoveryData.refunds;
		if (refundFilter === "pending") return recoveryData.refunds.filter((r) => r.is_pending);
		if (refundFilter === "failed") return recoveryData.refunds.filter((r) => r.is_failed || r.is_uncertain);
		if (refundFilter === "processed") return recoveryData.refunds.filter((r) => r.is_processed);
		return recoveryData.refunds;
	}, [recoveryData.refunds, refundFilter]);

	const totalRefundPages = Math.max(1, Math.ceil(filteredRefunds.length / REFUNDS_PER_PAGE));
	const paginatedRefunds = useMemo(() => {
		const start = (refundPage - 1) * REFUNDS_PER_PAGE;
		return filteredRefunds.slice(start, start + REFUNDS_PER_PAGE);
	}, [filteredRefunds, refundPage]);

	const hasCheckouts = recoveryData.interrupted_checkouts.length > 0;
	const hasRefunds = recoveryData.refunds.length > 0;

	if (loading) {
		return (
			<div className="py-20 text-center space-y-3">
				<div className="w-9 h-9 border-2 border-genie/50 border-t-transparent rounded-full animate-spin mx-auto" />
				<p className="text-sm text-ink-2">Loading your payments</p>
			</div>
		);
	}

	return (
		<div className="space-y-6">
			{/* SECTION 1: Interrupted Checkouts */}
			{(hasCheckouts || referencedBooking) && (
				<section className="space-y-3">
					<div>
						<h2 className="font-display text-2xl text-ink">Unfinished payments</h2>
						<p className="mt-1 text-ink-2">Pay to confirm these bookings, or let the time go.</p>
					</div>

					{referencedBooking && !recoveryData.interrupted_checkouts.some((item) => item.booking_id === referencedBooking) && (
						<button type="button" disabled={!!resumingBookingId || !!releasingBookingId}
							onClick={() => handleResumeCheckout({ booking_id: referencedBooking })}
							className="mb-4 rounded-lg border border-genie/25 px-3 py-2 text-sm text-genie">
							Check this booking
						</button>
					)}
					{hasCheckouts && (
						<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
							{recoveryData.interrupted_checkouts.map((checkout) => (
								<div
									key={checkout.booking_id}
									className={`p-5 rounded-3xl border transition-all ${
										checkout.is_hold_active
											? "bg-genie-tint border-genie/25 shadow-soft"
											: "glass"
									}`}
								>
									{/* Top Meta Bar */}
									<div className="flex items-start justify-between gap-2 pb-3 border-b border-line">
										<div>
											<span className="text-sm font-mono text-ink-2 block">
												#{checkout.booking_id.slice(0, 8)}
											</span>
											<h3 className="text-lg font-bold text-ink mt-0.5">
												{checkout.service_name}
											</h3>
											<p className="text-sm text-ink-2 mt-0.5">
												Provider: <span className="text-ink">{checkout.provider_name}</span>
											</p>
										</div>

										<div className="text-right">
											<div className="font-display text-xl font-bold text-ink">
												{formatINR(checkout.price)}
											</div>
											{checkout.is_hold_active ? (
												<span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-sm font-bold bg-lamp-tint text-lamp-ink border border-lamp/60 mt-1">
																										Held for {formatCountdown(checkout.seconds_remaining)}
												</span>
											) : (
												<span className="inline-flex items-center px-2 py-0.5 rounded-full text-sm font-semibold bg-mist text-ink-2 mt-1">
													Time no longer held
												</span>
											)}
										</div>
									</div>

									{/* Schedule & Address Details */}
									<div className="py-3 grid grid-cols-2 gap-2 text-sm text-ink-2">
										<div>
											<span className="text-sm text-ink-3 block">
												When
											</span>
											<span className="font-medium mt-0.5 block">
												{checkout.date} • {checkout.start_time.slice(0, 5)}
											</span>
										</div>
										<div>
											<span className="text-sm text-ink-3 block">
												Location
											</span>
											<span className="truncate block font-medium mt-0.5 text-ink-2">
												{checkout.address}
											</span>
										</div>
									</div>

									{/* Actions */}
									<div className="pt-3 border-t border-line flex items-center justify-between gap-2">
										<button
											type="button"
											onClick={() => handleReleaseSlot(checkout.booking_id)}
											disabled={!!releasingBookingId || !!resumingBookingId}
											className="min-h-11 px-4 rounded-full puff text-[15px] font-semibold text-ink cursor-pointer"
										>
											{releasingBookingId === checkout.booking_id ? "Releasing..." : "Release Slot"}
										</button>

										<button
											type="button"
											onClick={() => handleResumeCheckout(checkout)}
											disabled={!!releasingBookingId || !!resumingBookingId}
											className="min-h-11 px-4 rounded-full jelly bg-genie text-white text-[15px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
										>
											{resumingBookingId === checkout.booking_id ? (
												<>
													<span className="w-3.5 h-3.5 border-2 border-line-2 border-t-transparent rounded-full animate-spin" />
													Resuming...
												</>
											) : (
												<>
													<CreditCard size={13} />
													{checkout.is_hold_active ? "Check payment & resume" : "Check payment & slot"}
												</>
											)}
										</button>
									</div>
								</div>
							))}
						</div>
					)}
				</section>
			)}

			{/* SECTION 2: Refund Status Center */}
			{hasRefunds && (
				<section className="space-y-3 pt-2">
					<div className="flex flex-wrap items-end justify-between gap-3">
						<div>
							<h2 className="font-display text-2xl text-ink">Refunds</h2>
							<p className="mt-1 text-ink-2">Money on its way back to you, and what's already been returned.</p>
						</div>
						{recoveryData.refunds.length > 3 && (
							<label className="flex items-center gap-2 text-[15px] text-ink-2">Show
								<select value={refundFilter} onChange={(event) => setRefundFilter(event.target.value)} className="min-h-11 rounded-xl border border-line-2 bg-sheet px-3 text-ink">
									<option value="all">All</option><option value="pending">On the way</option><option value="failed">Needs attention</option><option value="processed">Refunded</option>
								</select>
							</label>
						)}
					</div>

					{filteredRefunds.length === 0 ? <p className="rounded-3xl glass p-5 text-ink-2">None in this group.</p> : (
						<div className="space-y-3">
							{paginatedRefunds.map((refund) => (
								<div
									key={refund.refund_id}
									className={`p-5 rounded-3xl border transition-all ${
										refund.is_failed
											? "bg-rust-tint border-rust/25"
											: refund.is_uncertain
												? "bg-genie-tint border-genie/25"
												: refund.is_processed
													? "glass"
													: "glass"
									}`}
								>
									{/* Top Bar */}
									<div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-line">
										<div>
											<div className="flex items-center gap-2">
												<h3 className="text-lg font-bold text-ink">
													{refund.service_name}
												</h3>
												<span className="text-sm font-mono text-ink-2">
													Booking #{refund.booking_id.slice(0, 8)}
												</span>
											</div>
											<p className="text-sm text-ink-2 mt-0.5">
												Reason: <span className="text-ink">{refund.reason_label}</span>
											</p>
										</div>

										<div className="flex items-center gap-3">
											<div className="text-right">
												<div
													className={`font-display text-xl font-bold ${
														refund.is_amount_unknown ? "text-lamp-ink text-sm italic font-normal" : "text-ink"
													}`}
												>
													{formatINR(refund.amount_inr)}
												</div>
												{refund.is_amount_unknown && (
													<span className="text-sm text-lamp-ink block">
														We're confirming the amount
													</span>
												)}
												<span className="text-sm text-ink-2 block">
													{new Date(refund.created_at).toLocaleDateString("en-IN", {
														day: "numeric",
														month: "short",
														year: "numeric",
													})}
												</span>
											</div>

											{/* Status Badge */}
											{refund.is_processed && (
												<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-bold bg-leaf-tint text-leaf border border-leaf/25">
													<CheckCircle2 size={13} />
													Refunded
												</span>
											)}
											{refund.is_pending && (
												<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-bold bg-sea-tint text-sea border border-sea/25">
													<Hourglass size={13} className="animate-spin text-sea" />
													Processing
												</span>
											)}
											{refund.is_failed && (
												<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-bold bg-rust-tint text-rust border border-rust/25">
													<AlertTriangle size={13} />
													Didn't reach your bank
												</span>
											)}
											{refund.is_uncertain && (
												<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-bold bg-lamp-tint text-lamp-ink border border-lamp/60">
													<HelpCircle size={13} />
													Being checked
												</span>
											)}
										</div>
									</div>

									{/* Banking Rail Details */}
									<div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
										<div>
											<span className="text-sm text-ink-3 block">
												Refund reference
											</span>
											{refund.gateway_refund_id ? (
												<div className="flex items-center gap-1 mt-0.5">
													<span className="font-mono text-ink select-all">
														{refund.gateway_refund_id}
													</span>
													<button
														type="button"
														onClick={() => handleCopy(refund.gateway_refund_id, refund.refund_id)}
														className="text-ink-2 hover:text-ink p-0.5 cursor-pointer"
														title="Copy reference"
													>
														{copiedKey === refund.refund_id ? (
															<Check size={14} className="text-leaf" />
														) : (
															<Copy size={14} />
														)}
													</button>
												</div>
											) : (
												<span className="text-ink-3 font-mono mt-0.5 block">
													Not issued yet
												</span>
											)}
										</div>

										<div>
											<span className="text-sm text-ink-3 block">
												Payment reference
											</span>
											<span className="font-mono text-ink mt-0.5 block truncate select-all">
												{refund.payment_id || "N/A"}
											</span>
										</div>

										<div>
											<span className="text-sm text-ink-3 block">
												When to expect it
											</span>
											<span className="text-ink mt-0.5 block font-medium">
												{refund.is_processed
													? "Returned to how you paid"
													: refund.is_failed
														? "Open a ticket so we can sort it out"
														: "Usually 5 to 7 working days"}
											</span>
										</div>
									</div>

									{/* Failure or Review Callout Note */}
									{(refund.last_error || refund.is_uncertain || refund.is_failed) && (
										<div className="mb-3 p-3 rounded-xl bg-mist border border-rust/25 text-sm flex items-start gap-2.5">
											<AlertTriangle size={15} className="text-rust shrink-0 mt-0.5" />
											<div className="space-y-0.5">
												<span className="font-bold text-rust block">
													{refund.is_failed ? "What went wrong" : "What's happening"}
												</span>
												<p className="text-ink-2 leading-relaxed text-sm">
													{refund.last_error ||
														"We're checking this with the payment company. If the money hasn't arrived after 7 days, open a ticket."}
												</p>
											</div>
										</div>
									)}

									{/* Action Footer */}
									<div className="pt-2.5 border-t border-line flex items-center justify-between gap-2">
										<span className="text-sm text-ink-3">
											Status: <strong className="text-ink-2">{refund.status_label}</strong>
										</span>

										<div className="flex items-center gap-2">
											{refund.can_reconcile !== false ? (
												<button
													type="button"
													onClick={() => handleReconcileRefund(refund.refund_id, refund.can_reconcile)}
													disabled={reconcilingRefundId === refund.refund_id}
													className="min-h-11 px-4 rounded-full puff text-[15px] font-semibold text-ink flex items-center gap-1.5 cursor-pointer"
												>
													<RotateCw
														size={12}
														className={reconcilingRefundId === refund.refund_id ? "animate-spin" : ""}
													/>
													Check now
												</button>
											) : (
												<span className="px-2.5 py-1 rounded-lg bg-lamp-tint border border-lamp/60 text-sm font-medium text-lamp-ink flex items-center gap-1.5">
													<AlertTriangle size={12} />
													We're checking this by hand
												</span>
											)}

											{(refund.is_failed || refund.is_uncertain || !refund.is_processed || refund.is_synthetic) && (
												<button
													type="button"
													onClick={() => handleOpenTicketForRefund(refund)}
													className="min-h-11 px-4 rounded-full puff text-[15px] font-semibold text-genie flex items-center gap-1.5 cursor-pointer"
												>
													<LifeBuoy size={12} />
													Get help
												</button>
											)}
										</div>
									</div>
								</div>
							))}

							{/* Pagination Controls */}
							{totalRefundPages > 1 && (
								<div className="mt-4 pt-3 border-t border-line flex items-center justify-between text-sm text-ink-2">
									<span>
										Showing {(refundPage - 1) * REFUNDS_PER_PAGE + 1}–{Math.min(refundPage * REFUNDS_PER_PAGE, filteredRefunds.length)} of {filteredRefunds.length} refunds
									</span>
									<div className="flex items-center gap-2">
										<button
											type="button"
											onClick={() => setRefundPage((p) => Math.max(1, p - 1))}
											disabled={refundPage === 1}
											className="px-2.5 py-1 rounded-md border border-line text-ink-2 hover:bg-mist disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
										>
											Previous
										</button>
										<span className="text-ink-2 font-mono text-sm">
											{refundPage} / {totalRefundPages}
										</span>
										<button
											type="button"
											onClick={() => setRefundPage((p) => Math.min(totalRefundPages, p + 1))}
											disabled={refundPage === totalRefundPages}
											className="px-2.5 py-1 rounded-md border border-line text-ink-2 hover:bg-mist disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
										>
											Next
										</button>
									</div>
								</div>
							)}
						</div>
					)}
				</section>
			)}

			{!hasCheckouts && !hasRefunds && !referencedBooking && (
				<EmptyState scene="paperTrail" title="No payments to sort out">Payments you didn't finish and refunds on their way back show up here.</EmptyState>
			)}

			{/* Support Ticket Modal for Customer Inquiries */}
			<SupportTicketModal
				isOpen={supportModalOpen}
				onClose={() => setSupportModalOpen(false)}
				defaultRole="customer"
				defaultCategory={supportCategory}
				defaultSubject={supportSubject}
				defaultMessage={supportMessage}
			/>
		</div>
	);
}
