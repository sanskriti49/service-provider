import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
	LifeBuoy,
	Send,
	CheckCircle2,
	AlertTriangle,
	X,
	Tag,
	Mail,
	User,
	MessageSquare,
	Key,
	Copy,
	Check,
} from "lucide-react";
import { FadeLoader } from "react-spinners";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import useModal from "../hooks/useModal";

const CATEGORIES_BY_ROLE = {
	provider: [
		{ id: "kyc", label: "KYC & Identity Verification" },
		{ id: "payout", label: "Earnings & payments" },
		{ id: "booking_dispute", label: "Booking / Customer Dispute" },
		{ id: "service_catalog", label: "Services & Availability Settings" },
		{ id: "technical", label: "Technical App Issue / Bug" },
		{ id: "other", label: "General Provider Support" },
	],
	customer: [
		{ id: "booking", label: "Booking Scheduling & Cancellation" },
		{ id: "refund", label: "Payments, Refunds & GST Invoices" },
		{ id: "provider_dispute", label: "Service Quality / No-Show Dispute" },
		{ id: "account", label: "Account & Login Assistance" },
		{ id: "safety", label: "Safety & trust" },
		{ id: "other", label: "General Customer Inquiry" },
	],
};

export default function SupportTicketModal({
	isOpen,
	onClose,
	defaultRole = "customer",
	defaultCategory = null,
	defaultSubject = "",
	defaultMessage = "",
	onViewTicket = null,
}) {
	const { user } = useAuth();

	const activeRole = user?.role || defaultRole;

	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [category, setCategory] = useState(defaultCategory || (activeRole === "provider" ? "kyc" : "booking"));
	const [priority, setPriority] = useState("normal");
	const [subject, setSubject] = useState(defaultSubject || "");
	const [message, setMessage] = useState(defaultMessage || "");

	const [loading, setLoading] = useState(false);
	const [errorMsg, setErrorMsg] = useState("");
	const [ticketResult, setTicketResult] = useState(null);
	const [copiedToken, setCopiedToken] = useState(false);

	const submitButtonRef = useRef(null);
	const submittingRef = useRef(false);
	const pendingRequest = useRef(null);

	// Centralized modal stack & Escape handling
	useModal({
		isOpen,
		onClose,
		id: "support-ticket-modal",
		lockScroll: true,
		submitOnCtrlEnter: !ticketResult,
		onSubmit: () => {
			if (submitButtonRef.current) {
				submitButtonRef.current.click();
			}
		},
	});

	useEffect(() => {
		if (isOpen) {
			setErrorMsg("");
			setTicketResult(null);
			if (user) {
				setName(user.name || "");
				setEmail(user.email || "");
			} else {
				setName("");
				setEmail("");
			}
			if (defaultCategory) {
				setCategory(defaultCategory);
			} else {
				setCategory(activeRole === "provider" ? "kyc" : "booking");
			}
			if (defaultSubject) {
				setSubject(defaultSubject);
			}
			if (defaultMessage) {
				setMessage(defaultMessage);
			}
		}
	}, [isOpen, user, activeRole, defaultCategory, defaultSubject, defaultMessage]);

	const handleSubmit = async (e) => {
		e.preventDefault();
		if (submittingRef.current) return;
		setErrorMsg("");

		if (!name.trim()) {
			setErrorMsg("Please enter your name.");
			return;
		}
		if (!email.trim() || !email.includes("@")) {
			setErrorMsg("Please provide a valid contact email.");
			return;
		}
		if (!subject.trim()) {
			setErrorMsg("Please enter a short subject describing the issue.");
			return;
		}
		if (!message.trim() || message.trim().length < 10) {
			setErrorMsg("Please provide more details in your message (at least 10 characters).");
			return;
		}

		submittingRef.current = true;
		setLoading(true);
		try {
			const payload = {
				user_id: user?.id || null,
				name: name.trim(),
				email: email.trim(),
				role: activeRole,
				category,
				priority,
				subject: subject.trim(),
				message: message.trim(),
			};
			const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
			const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
			if (!pendingRequest.current) { try { pendingRequest.current = JSON.parse(sessionStorage.getItem('support-ticket:pending') || 'null'); } catch { /* In-memory retries remain available. */ } }
			if (!pendingRequest.current || pendingRequest.current.fingerprint !== fingerprint) pendingRequest.current = { fingerprint, id: crypto.randomUUID() };
			try { sessionStorage.setItem('support-ticket:pending', JSON.stringify(pendingRequest.current)); } catch { /* In-memory retries remain available. */ }
			const res = await api.post("/api/support/tickets", payload, { headers: { 'Idempotency-Key': pendingRequest.current.id } });

			if (res.data?.ticket_number && res.data?.ticket_token) {
				try { sessionStorage.setItem(`support-ticket:${res.data.ticket_number}`, res.data.ticket_token); } catch { /* User can copy the token below. */ }
			}
			setTicketResult(res.data);
			pendingRequest.current = null;
			try { sessionStorage.removeItem('support-ticket:pending'); } catch { /* No stored request to clear. */ }
		} catch (err) {
			setErrorMsg(err.response?.data?.error || "Failed to submit ticket. Please try again or reach out on WhatsApp.");
		} finally {
			submittingRef.current = false;
			setLoading(false);
		}
	};

	if (!isOpen) return null;

	const categories = CATEGORIES_BY_ROLE[activeRole] || CATEGORIES_BY_ROLE.customer;

	const modalContent = (
		<AnimatePresence>
			<div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
				{/* Backdrop */}
				<motion.div
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					onClick={onClose}
					className="fixed inset-0 bg-ink/35 backdrop-blur-[6px]"
				/>

				{/* Modal Container */}
				<motion.div
					initial={{ opacity: 0, scale: 0.95, y: 15 }}
					animate={{ opacity: 1, scale: 1, y: 0 }}
					exit={{ opacity: 0, scale: 0.95, y: 15 }}
					transition={{ duration: 0.2, ease: "easeOut" }}
					className="relative w-full max-w-xl glass-strong text-ink rounded-[2rem] overflow-hidden my-auto z-10"
				>
					{/* Modal Header */}
					<div className="relative px-6 sm:px-8 pt-7 pb-5 flex items-start justify-between">
						<div className="space-y-1">
							<div className="flex items-center gap-2.5">
								<h2 className="font-display text-2xl font-bold text-ink tracking-tight">
									{ticketResult ? "Ticket sent" : "Open a support ticket"}
								</h2>
							</div>
							<p className="bricolage-grotesque text-xs sm:text-sm text-ink-3">
								{ticketResult ? null : activeRole === "provider"
									? "Ask about verification, earnings or a dispute."
									: "Ask about a booking, a cancellation or a refund."}
							</p>
						</div>

						<button
							onClick={onClose}
							className="p-2 rounded-xl text-ink-3 hover:text-ink hover:bg-mist transition-colors cursor-pointer"
							aria-label="Close"
						>
							<X className="w-5 h-5" />
						</button>
					</div>

					{/* Modal Body */}
					<div className="px-6 sm:px-8 py-6 max-h-[70vh] overflow-y-auto">
						{ticketResult ? (
							/* SUCCESS CONFIRMATION VIEW */
							<div className="space-y-6 py-3 text-center">
								<div className="inline-flex p-4 rounded-2xl bg-leaf-tint text-leaf border border-leaf/25 shadow-soft">
									<CheckCircle2 className="w-12 h-12" />
								</div>

								<div className="space-y-2">
									<h3 className="font-display text-2xl font-bold text-ink">
										Support Ticket Generated
									</h3>
									<div className="inline-block px-4 py-1.5 rounded-full bg-genie-tint text-genie-deep font-mono text-sm font-bold">
										#{ticketResult.ticket_number}
									</div>
									<p className="bricolage-grotesque text-sm text-ink-2 max-w-md mx-auto pt-1">
										Replies show up in the ticket itself. We don't send them by email, so check back there.
									</p>
								</div>

								{ticketResult.ticket_token && (
									<div className="p-3.5 bg-genie-tint rounded-2xl border border-genie/25 text-left space-y-1.5">
										<div className="flex items-center justify-between">
											<span className="text-xs font-bold text-ink flex items-center gap-1.5">
												<Key className="w-3.5 h-3.5 text-genie" /> Ticket code
											</span>
											<button
												type="button"
												onClick={() => {
													navigator.clipboard?.writeText(ticketResult.ticket_token);
													setCopiedToken(true);
													setTimeout(() => setCopiedToken(false), 2000);
												}}
												className="text-xs font-semibold text-genie hover:text-ink flex items-center gap-1 cursor-pointer bg-sheet px-2 py-0.5 rounded border border-genie/25"
											>
												{copiedToken ? (
													<>
														<Check className="w-3 h-3 text-leaf" /> Copied
													</>
												) : (
													<>
														<Copy className="w-3 h-3" /> Copy code
													</>
												)}
											</button>
										</div>
										<p className="font-mono text-xs text-ink-2 bg-sheet p-2 rounded-lg border border-genie/25 break-all select-all">
											{ticketResult.ticket_token}
										</p>
										<p className="text-xs text-genie">
													Keep this code and your ticket number. You'll need both to read the reply. The code works for 30 days.</p>
									</div>
								)}

								<div className="flex flex-col sm:flex-row items-center gap-2.5 pt-2">
									<button
										type="button"
										onClick={() => {
											onClose();
											if (onViewTicket) {
												onViewTicket(ticketResult);
											} else {
												window.dispatchEvent(
													new CustomEvent("open:support-ticket", {
														detail: {
															ticketNumber: ticketResult.ticket_number,
															token: ticketResult.ticket_token,
														},
													})
												);
											}
										}}
										className="w-full min-h-12 rounded-full jelly bg-genie text-white font-semibold cursor-pointer flex items-center justify-center gap-2"
									>
										<MessageSquare className="w-4 h-4" />
										Open the ticket
									</button>
									<button
										type="button"
										onClick={onClose}
										className="w-full sm:w-auto min-h-12 px-6 rounded-full puff text-ink font-semibold cursor-pointer"
									>
										Done
									</button>
								</div>
							</div>
						) : (
							/* TICKET SUBMISSION FORM */
							<form onSubmit={handleSubmit} className="space-y-5">
								{errorMsg && (
									<div className="p-3.5 rounded-2xl bg-rust-tint border border-rust/25 text-rust text-xs sm:text-sm flex items-start gap-2.5">
										<AlertTriangle className="w-4 h-4 text-rust shrink-0 mt-0.5" />
										<span>{errorMsg}</span>
									</div>
								)}

								{/* Name & Email inputs */}
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
									<div>
										<label htmlFor="tk-1" className="font-semibold text-ink block mb-1.5">
											Your name
										</label>
										<div className="relative">
											<input id="tk-1"
												type="text"
												value={name}
												onChange={(e) => setName(e.target.value)}
												placeholder="Your Name"
												className="w-full min-h-12 px-3.5 rounded-xl border border-line-2 bg-sheet text-ink focus:outline-none focus:border-genie/50 focus:ring-1 focus:ring-genie"
												required
											/>
										</div>
									</div>

									<div>
										<label htmlFor="tk-2" className="font-semibold text-ink block mb-1.5">
											Email
										</label>
										<div className="relative">
											<input id="tk-2"
												type="email"
												value={email}
												onChange={(e) => setEmail(e.target.value)}
												placeholder="you@domain.com"
												className="w-full min-h-12 px-3.5 rounded-xl border border-line-2 bg-sheet text-ink focus:outline-none focus:border-genie/50 focus:ring-1 focus:ring-genie"
												required
											/>
										</div>
									</div>
								</div>

								{/* Category Selection */}
								<div>
									<label htmlFor="tk-3" className="font-semibold text-ink block mb-1.5">
										What's it about?
									</label>
									<div className="relative">
										<select id="tk-3"
											value={category}
											onChange={(e) => setCategory(e.target.value)}
											className="w-full min-h-12 px-3.5 rounded-xl border border-line-2 bg-sheet text-ink bg-sheet focus:outline-none focus:border-genie/50 focus:ring-1 focus:ring-genie cursor-pointer"
										>
											{categories.map((c) => (
												<option key={c.id} value={c.id}>
													{c.label}
												</option>
											))}
										</select>
									</div>
								</div>

								{/* Priority Selector */}
								<div>
									<p className="font-semibold text-ink block mb-1.5">
										How urgent is it?
									</p>
									<div className="grid grid-cols-2 gap-3">
										<button
											type="button"
											onClick={() => setPriority("normal")}
											className={`min-h-12 p-2.5 rounded-xl border text-[15px] font-semibold text-center transition-all cursor-pointer ${
												priority === "normal"
													? "border-genie bg-genie-tint text-genie-deep"
													: "bg-sheet border-line-2 text-ink-2 hover:border-line-2"
											}`}
										>
											Not urgent
										</button>
										<button
											type="button"
											onClick={() => setPriority("urgent")}
											className={`min-h-12 p-2.5 rounded-xl border text-[15px] font-semibold text-center transition-all cursor-pointer ${
												priority === "urgent"
													? "bg-rust-tint border-rust/50 text-rust shadow-soft"
													: "bg-sheet border-line-2 text-ink-2 hover:border-rust/50"
											}`}
										>
											Urgent, a job is on now
										</button>
									</div>
								</div>

								{/* Subject */}
								<div>
									<label htmlFor="tk-4" className="font-semibold text-ink block mb-1.5">
										Subject
									</label>
									<input id="tk-4"
										type="text"
										value={subject}
										onChange={(e) => setSubject(e.target.value)}
										placeholder={activeRole === "provider" ? "My ID check is still waiting" : "My provider didn't arrive"}
										className="w-full min-h-12 px-3.5 py-2.5 rounded-xl border border-line-2 bg-sheet text-ink focus:outline-none focus:border-genie/50 focus:ring-1 focus:ring-genie"
										required
									/>
								</div>

								{/* Message */}
								<div>
									<label htmlFor="tk-5" className="font-semibold text-ink block mb-1.5">
										What happened?
									</label>
									<div className="relative">
										<textarea id="tk-5"
											rows={4}
											value={message}
											onChange={(e) => setMessage(e.target.value)}
											placeholder="Please provide any relevant details (booking IDs, date, explanation of what happened)..."
											className="w-full min-h-12 px-3.5 py-2.5 rounded-xl border border-line-2 bg-sheet text-ink focus:outline-none focus:border-genie/50 focus:ring-1 focus:ring-genie resize-none"
											required
										/>
									</div>
								</div>

								{/* Actions */}
								<div className="flex items-center justify-between gap-3 pt-3 border-t border-line">

									<div className="flex items-center gap-2 ml-auto">
										<button
											type="button"
											onClick={onClose}
											className="px-4 py-2 rounded-xl border border-line text-xs font-bold text-ink-2 hover:bg-mist transition-colors cursor-pointer"
										>
											Cancel
										</button>
										<button
											type="submit"
											ref={submitButtonRef}
											disabled={loading}
											className="px-5 py-2 rounded-xl bg-genie hover:bg-genie-deep disabled:opacity-50 text-white text-xs font-bold shadow-soft transition-all flex items-center gap-2 cursor-pointer"
										>
											{loading ? (
												<>
													<span className="inline-flex items-center justify-center w-4 h-4 scale-[0.35] origin-center -mx-1">
														<FadeLoader color="#ffffff" />
													</span>
													Submitting...
												</>
											) : (
												<>
													<Send className="w-4 h-4" />
													Submit Ticket
												</>
											)}
										</button>
									</div>
								</div>
							</form>
						)}
					</div>
				</motion.div>
			</div>
		</AnimatePresence>
	);

	return createPortal(modalContent, document.body);
}
