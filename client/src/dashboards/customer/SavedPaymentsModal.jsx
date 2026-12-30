import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
	CreditCard,
	Plus,
	Trash2,
	Check,
	X,
	Star,
	ShieldCheck,
	Loader2,
	Smartphone,
	Building2,
	Lock,
} from "lucide-react";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import { useModal } from "../../hooks/useModal";

const PAYMENT_TABS = [
	{ id: "card", label: "Credit / Debit Card", icon: CreditCard },
	{ id: "upi", label: "UPI ID / VPA", icon: Smartphone },
	{ id: "bank_account", label: "Bank Account", icon: Building2 },
];

/** Replaces everything but the last four characters with zeros, keeping the length. */
const maskDigits = (value = "") => value.replace(/\s/g, "").replace(/.(?=.{4})/g, "0");

export default function SavedPaymentsModal({ isOpen, onClose, onUpdate }) {
	const [paymentMethods, setPaymentMethods] = useState([]);
	const [loading, setLoading] = useState(true);
	const [showForm, setShowForm] = useState(false);
	const [activeTab, setActiveTab] = useState("card");
	const [submitting, setSubmitting] = useState(false);

	const [formData, setFormData] = useState({
		type: "card",
		cardholder_name: "",
		card_number: "",
		card_expiry: "",
		card_brand: "",
		nickname: "",
		upi_id: "",
		bank_name: "",
		account_number: "",
		is_default: false,
	});

	useModal({
		isOpen,
		onClose,
		id: "saved-payments-modal",
		lockScroll: true,
	});

	const onUpdateRef = useRef(onUpdate);
	onUpdateRef.current = onUpdate;

	const fetchPaymentMethods = useCallback(async () => {
		try {
			setLoading(true);
			const res = await api.get("/api/account/payment-methods");
			const list = res.data?.payment_methods || [];
			setPaymentMethods(list);
			if (onUpdateRef.current) onUpdateRef.current(list);
		} catch (err) {
			console.error("Failed to load payment methods:", err);
			toast.error("Your payment methods didn't load. Please try again.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (isOpen) {
			fetchPaymentMethods();
			setShowForm(false);
		}
	}, [isOpen, fetchPaymentMethods]);

	const resetForm = () => {
		setFormData({
			type: activeTab,
			cardholder_name: "",
			card_number: "",
			card_expiry: "",
			card_brand: "",
			nickname: "",
			upi_id: "",
			bank_name: "",
			account_number: "",
			is_default: paymentMethods.length === 0,
		});
		setShowForm(false);
	};

	const formatCardNumber = (value) => {
		const v = value.replace(/\s+/g, "").replace(/[^0-9]/gi, "");
		const matches = v.match(/\d{4,16}/g);
		const match = (matches && matches[0]) || "";
		const parts = [];
		for (let i = 0, len = match.length; i < len; i += 4) {
			parts.push(match.substring(i, i + 4));
		}
		if (parts.length) {
			return parts.join(" ");
		}
		return v;
	};

	const formatExpiry = (value) => {
		const clean = value.replace(/\D/g, "");
		if (clean.length >= 2) {
			return `${clean.slice(0, 2)}/${clean.slice(2, 4)}`;
		}
		return clean;
	};

	const handleCardNumberChange = (e) => {
		const formatted = formatCardNumber(e.target.value);
		const digits = formatted.replace(/\D/g, "");
		let brand = "";
		if (/^4/.test(digits)) brand = "visa";
		else if (/^5[1-5]/.test(digits)) brand = "mastercard";
		else if (/^(60|65|81|82)/.test(digits)) brand = "rupay";
		else if (/^3[47]/.test(digits)) brand = "amex";

		setFormData((prev) => ({
			...prev,
			card_number: formatted,
			card_brand: brand,
		}));
	};

	const handleSubmit = async (e) => {
		e.preventDefault();
		setSubmitting(true);
		try {
			const payload = {
				...formData,
				type: activeTab,
			};

			if (activeTab === "card") {
				if (!payload.card_number || payload.card_number.replace(/\s/g, "").length < 12) {
					toast.error("Please enter a valid card number.");
					setSubmitting(false);
					return;
				}
				if (!payload.cardholder_name.trim()) {
					toast.error("Cardholder name is required.");
					setSubmitting(false);
					return;
				}
			} else if (activeTab === "upi") {
				if (!payload.upi_id || !payload.upi_id.includes("@")) {
					toast.error("Please provide a valid UPI ID (e.g., name@okhdfcbank).");
					setSubmitting(false);
					return;
				}
			} else if (activeTab === "bank_account") {
				if (!payload.account_number || payload.account_number.length < 6) {
					toast.error("Please enter a valid account number.");
					setSubmitting(false);
					return;
				}
			}

			// Only the last four digits are ever kept, so the rest never leaves this device.
			payload.card_number = maskDigits(payload.card_number);
			payload.account_number = maskDigits(payload.account_number);

			await api.post("/api/account/payment-methods", payload);
			toast.success("Payment method saved");
			resetForm();
			fetchPaymentMethods();
		} catch (err) {
			console.error("Save payment method error:", err);
			toast.error(err.response?.data?.error || "That didn't save. Please try again.");
		} finally {
			setSubmitting(false);
		}
	};

	const handleSetDefault = async (id) => {
		try {
			await api.patch(`/api/account/payment-methods/${id}/default`);
			toast.success("Default updated");
			fetchPaymentMethods();
		} catch (err) {
			console.error("Set default payment error:", err);
			toast.error("That wasn't changed. Please try again.");
		}
	};

	const handleDelete = async (id) => {
		try {
			await api.delete(`/api/account/payment-methods/${id}`);
			toast.success("Removed");
			fetchPaymentMethods();
		} catch (err) {
			console.error("Delete payment error:", err);
			toast.error("That wasn't removed. Please try again.");
		}
	};

	if (typeof document === "undefined") return null;

	return createPortal(
		<AnimatePresence>
			{isOpen && (
				<div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto bricolage-grotesque">
					{/* Backdrop */}
					<motion.div
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						onClick={onClose}
						className="fixed inset-0 bg-ink/35 backdrop-blur-[6px]"
					/>

					{/* Modal Dialog */}
					<motion.div
						initial={{ opacity: 0, scale: 0.96, y: 14 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.96, y: 14 }}
						transition={{ duration: 0.25, ease: "easeOut" }}
						className="relative w-full max-w-xl glass-strong rounded-[2rem] text-ink overflow-hidden z-10 my-8"
					>

						{/* Header */}
						<div className="relative px-6 py-5 border-b border-line flex items-center justify-between">
							<div className="flex items-center gap-3">
								<div>
									<h2 className="font-display text-2xl text-ink">
										Cards and UPI
									</h2>
									<p className="text-[15px] text-ink-2 flex items-center gap-1.5">
										A note of what you use. You still choose how to pay each time you book.
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={onClose}
								aria-label="Close"
								className="w-11 h-11 rounded-full flex items-center justify-center text-ink-2 hover:text-ink hover:bg-mist transition-colors"
							>
								<X size={18} />
							</button>
						</div>

						{/* Content */}
						<div className="p-6 max-h-[75vh] overflow-y-auto space-y-6">
							{/* Toggle Add Form Button */}
							{!showForm && (
								<button
									type="button"
									onClick={() => {
										resetForm();
										setShowForm(true);
									}}
									className="w-full py-3.5 px-4 rounded-xl border border-dashed border-line-2 bg-sheet hover:bg-mist hover:border-leaf/50 text-ink text-sm font-medium flex items-center justify-center gap-2 transition-all group"
								>
									<Plus
										size={16}
										className="text-leaf group-hover:scale-110 transition-transform"
									/>
									<span>Add a payment method</span>
								</button>
							)}

							{/* Add Payment Form */}
							<AnimatePresence>
								{showForm && (
									<motion.form
										initial={{ opacity: 0, height: 0 }}
										animate={{ opacity: 1, height: "auto" }}
										exit={{ opacity: 0, height: 0 }}
										onSubmit={handleSubmit}
										className="rounded-2xl border border-leaf/25 bg-leaf-tint p-5 space-y-4"
									>
										<div className="flex items-center justify-between pb-2 border-b border-line">
											<span className="text-sm font-semibold text-ink">
												New payment method
											</span>
											<button
												type="button"
												onClick={() => setShowForm(false)}
												className="text-[15px] text-ink-2 hover:text-ink"
											>
												Cancel
											</button>
										</div>

										{/* Payment Category Tabs */}
										<div className="grid grid-cols-3 gap-2">
											{PAYMENT_TABS.map(({ id, label, icon: Icon }) => {
												const active = activeTab === id;
												return (
													<button
														key={id}
														type="button"
														onClick={() => {
															setActiveTab(id);
															setFormData((prev) => ({ ...prev, type: id }));
														}}
														className={`h-9 px-2 rounded-lg border text-[15px] font-medium flex items-center justify-center gap-1.5 transition-all ${
															active
																? "border-leaf/25 bg-leaf-tint text-leaf"
																: "border-line bg-sheet text-ink-2 hover:bg-mist hover:text-ink"
														}`}
													>
														<Icon size={14} />
														<span className="truncate">{label.split(" ")[0]}</span>
													</button>
												);
											})}
										</div>

										{/* CARD FIELDS */}
										{activeTab === "card" && (
											<div className="space-y-3">
												<div>
													<label htmlFor="pm-1" className="block font-semibold text-ink mb-1">
														Name on card
													</label>
													<input id="pm-1"
														type="text"
														required
														placeholder="Full name as printed on card"
														value={formData.cardholder_name}
														onChange={(e) =>
															setFormData((prev) => ({
																...prev,
																cardholder_name: e.target.value,
															}))
														}
														className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 placeholder:text-ink-3 focus:outline-none focus:border-leaf/25"
													/>
												</div>

												<div>
													<div className="flex justify-between items-center mb-1">
														<label htmlFor="pm-2" className="text-[15px] font-medium text-ink-2">
															Card number
														</label>
														{formData.card_brand && (
															<span className="text-[15px] font-mono font-semibold text-leaf">
																{formData.card_brand}
															</span>
														)}
													</div>
													<input id="pm-2"
														type="text"
														required
														maxLength={19}
														placeholder="1234 5678 9012 3456"
														value={formData.card_number}
														onChange={handleCardNumberChange}
														className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 font-mono placeholder:text-ink-3 focus:outline-none focus:border-leaf/25"
													/>
												</div>

												<div className="grid grid-cols-2 gap-3">
													<div>
														<label htmlFor="pm-3" className="block font-semibold text-ink mb-1">
															Expiry (MM/YY)
														</label>
														<input id="pm-3"
															type="text"
															required
															maxLength={5}
															placeholder="12/28"
															value={formData.card_expiry}
															onChange={(e) =>
																setFormData((prev) => ({
																	...prev,
																	card_expiry: formatExpiry(e.target.value),
																}))
															}
															className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 font-mono placeholder:text-ink-3 focus:outline-none focus:border-leaf/25 text-center"
														/>
													</div>
													<div>
														<label htmlFor="pm-4" className="block font-semibold text-ink mb-1">
															Nickname (optional)
														</label>
														<input id="pm-4"
															type="text"
															placeholder="e.g. Salary Card"
															value={formData.nickname}
															onChange={(e) =>
																setFormData((prev) => ({
																	...prev,
																	nickname: e.target.value,
																}))
															}
															className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 placeholder:text-ink-3 focus:outline-none focus:border-leaf/25"
														/>
													</div>
												</div>
											</div>
										)}

										{/* UPI FIELDS */}
										{activeTab === "upi" && (
											<div className="space-y-3">
												<div>
													<label htmlFor="pm-5" className="block font-semibold text-ink mb-1">
														UPI ID
													</label>
													<input id="pm-5"
														type="text"
														required
														placeholder="e.g. yourname@okhdfcbank or 9876543210@paytm"
														value={formData.upi_id}
														onChange={(e) =>
															setFormData((prev) => ({
																...prev,
																upi_id: e.target.value,
															}))
														}
														className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 placeholder:text-ink-3 focus:outline-none focus:border-leaf/25 font-mono"
													/>
												</div>
												<div>
													<label htmlFor="pm-6" className="block font-semibold text-ink mb-1">
														Nickname (optional)
													</label>
													<input id="pm-6"
														type="text"
														placeholder="e.g. Google Pay / PhonePe"
														value={formData.nickname}
														onChange={(e) =>
															setFormData((prev) => ({
																...prev,
																nickname: e.target.value,
															}))
														}
														className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 placeholder:text-ink-3 focus:outline-none focus:border-leaf/25"
													/>
												</div>
											</div>
										)}

										{/* BANK ACCOUNT FIELDS */}
										{activeTab === "bank_account" && (
											<div className="space-y-3">
												<div>
													<label htmlFor="pm-7" className="block font-semibold text-ink mb-1">
														Bank
													</label>
													<input id="pm-7"
														type="text"
														required
														placeholder="e.g. HDFC Bank, SBI, ICICI"
														value={formData.bank_name}
														onChange={(e) =>
															setFormData((prev) => ({
																...prev,
																bank_name: e.target.value,
															}))
														}
														className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 placeholder:text-ink-3 focus:outline-none focus:border-leaf/25"
													/>
												</div>
												<div>
													<label htmlFor="pm-8" className="block font-semibold text-ink mb-1">
														Account number
													</label>
													<input id="pm-8"
														type="text"
														required
														
														value={formData.account_number}
														onChange={(e) =>
															setFormData((prev) => ({
																...prev,
																account_number: e.target.value,
															}))
														}
														className="w-full px-3.5 py-2 rounded-xl bg-sheet border border-line-2 text-ink min-h-12 font-mono placeholder:text-ink-3 focus:outline-none focus:border-leaf/25"
													/>
												</div>
											</div>
										)}

										{/* Default Checkbox */}
										<label className="flex items-center gap-2 cursor-pointer pt-1">
											<input
												type="checkbox"
												checked={formData.is_default}
												onChange={(e) =>
													setFormData((prev) => ({
														...prev,
														is_default: e.target.checked,
													}))
												}
												className="rounded bg-mist border-line-2 text-leaf focus:ring-0"
											/>
											<span className="text-[15px] text-ink-2 select-none">
												Make this my default
											</span>
										</label>

										{/* Submit & Cancel */}
										<div className="flex gap-2 pt-2">
											<button
												type="submit"
												disabled={submitting}
												className="flex-1 h-10 rounded-xl bg-leaf text-white text-sm font-semibold flex items-center justify-center gap-2 hover:bg-genie-deep transition-all disabled:opacity-50"
											>
												{submitting ? (
													<Loader2 size={15} className="animate-spin" />
												) : (
													<Lock size={14} />
												)}
												<span>Save payment method</span>
											</button>
											<button
												type="button"
												onClick={resetForm}
												className="h-10 px-4 rounded-xl border border-line text-[15px] font-medium text-ink-2 hover:text-ink"
											>
												Cancel
											</button>
										</div>
									</motion.form>
								)}
							</AnimatePresence>

							{/* Loading skeleton */}
							{loading && (
								<div className="space-y-3">
									{[1, 2].map((i) => (
										<div
											key={i}
											className="h-20 rounded-2xl bg-mist border border-line animate-pulse"
										/>
									))}
								</div>
							)}

							{/* Empty state */}
							{!loading && paymentMethods.length === 0 && !showForm && (
								<div className="py-10 text-center space-y-3">
									<div className="w-12 h-12 rounded-2xl bg-mist text-ink-3 flex items-center justify-center mx-auto border border-line">
										<CreditCard size={22} />
									</div>
									<p className="text-sm font-medium text-ink">
										Nothing saved yet
									</p>
									<p className="text-[15px] text-ink-3 max-w-xs mx-auto">
										Keep a note of the cards, UPI IDs and accounts you use. Only the last four digits are stored.
									</p>
								</div>
							)}

							{/* Cards and UPI List */}
							{!loading && paymentMethods.length > 0 && (
								<div className="space-y-3">
									{paymentMethods.map((pm) => {
										const isCard = pm.type === "card";
										const isUpi = pm.type === "upi";

										return (
											<div
												key={pm.id}
												className={`p-4 rounded-2xl border transition-all relative ${
													pm.is_default
														? "border-leaf/25 bg-leaf-tint"
														: "border-line bg-sheet hover:bg-mist"
												}`}
											>
												<div className="flex items-center justify-between gap-3">
													<div className="flex items-center gap-3.5 min-w-0">
														<span
															className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
																pm.is_default
																	? "bg-leaf-tint text-leaf"
																	: "bg-mist text-ink-2"
															}`}
														>
															{isCard ? (
																<CreditCard size={18} />
															) : isUpi ? (
																<Smartphone size={18} />
															) : (
																<Building2 size={18} />
															)}
														</span>
														<div className="min-w-0">
															<div className="flex items-center gap-2">
																<span className="font-semibold text-sm text-ink truncate">
																	{pm.nickname ||
																		pm.bank_or_provider ||
																		(isCard
																			? "Debit/Credit Card"
																			: isUpi
																				? "UPI Handle"
																				: "Bank Account")}
																</span>
																{pm.is_default && (
																	<span className="h-5 px-2 rounded-full bg-leaf-tint border border-leaf/25 text-[15px] font-semibold text-leaf flex items-center gap-1">
																		<Star size={9} className="fill-leaf" />
																		Default
																	</span>
																)}
															</div>
															<p className="mt-0.5 text-[15px] text-ink-2 font-mono">
																{pm.account_number_masked || pm.upi_id}
															</p>
															{isCard && pm.card_expiry && (
																<p className="text-[15px] text-ink-3">
																	Expires: {pm.card_expiry}
																</p>
															)}
														</div>
													</div>

													{/* Actions */}
													<div className="flex items-center gap-1 shrink-0">
														{!pm.is_default && (
															<button
																type="button"
																onClick={() => handleSetDefault(pm.id)}
																title="Set as Default"
																className="p-1.5 rounded-lg text-ink-2 hover:text-leaf hover:bg-mist transition-colors"
															>
																<Star size={14} />
															</button>
														)}
														<button
															type="button"
															onClick={() => handleDelete(pm.id)}
															title="Remove payment method"
															className="p-1.5 rounded-lg text-ink-2 hover:text-rust hover:bg-rust-tint transition-colors"
														>
															<Trash2 size={14} />
														</button>
													</div>
												</div>
											</div>
										);
									})}
								</div>
							)}
						</div>

						{/* Footer */}
						<div className="px-6 py-4 border-t border-line bg-mist flex items-center justify-between">
							<span className="text-[15px] text-ink-3 flex items-center gap-1.5">
								<Lock size={12} className="text-ink-2" />
								Never share your CVV or UPI PIN
							</span>
							<button
								type="button"
								onClick={onClose}
								className="h-8 px-4 rounded-lg bg-mist hover:bg-mist text-[15px] font-semibold text-ink transition-colors"
							>
								Done
							</button>
						</div>
					</motion.div>
				</div>
			)}
		</AnimatePresence>,
		document.body,
	);
}
