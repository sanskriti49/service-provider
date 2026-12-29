import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { AlertTriangle, Trash2, LogOut, Info, X } from "lucide-react";
import useModal from "../hooks/useModal";

export default function ConfirmDialog({
	isOpen,
	onClose,
	onConfirm,
	title = "Confirm action?",
	description = "This action cannot be undone.",
	confirmText = "Confirm",
	cancelText = "Cancel",
	variant = "danger", // "danger" | "warning" | "default"
	icon: CustomIcon,
	loading = false,
	children,
}) {
	// Centralized modal stack & Escape handling
	useModal({
		isOpen,
		onClose: !loading ? onClose : null,
		id: "confirm-dialog",
		lockScroll: true,
	});

	if (typeof document === "undefined") return null;

	const getIcon = () => {
		if (CustomIcon) return <CustomIcon size={20} />;
		if (variant === "danger") return <Trash2 size={20} />;
		if (variant === "warning") return <AlertTriangle size={20} />;
		return <Info size={20} />;
	};

	const getIconContainerStyle = () => {
		switch (variant) {
			case "danger":
				return "bg-rust-tint text-rust border-rust/25";
			case "warning":
				return "bg-lamp-tint text-lamp-ink border-lamp/60";
			default:
				return "bg-genie-tint text-genie border-genie/25";
		}
	};

	const getConfirmButtonStyle = () => {
		switch (variant) {
			case "danger":
				return "bg-rust hover:bg-rust/90 text-white";
			case "warning":
				return "bg-lamp text-ink";
			default:
				return "bg-genie hover:bg-genie-deep text-white";
		}
	};

	return createPortal(
		<AnimatePresence>
			{isOpen && (
				<div
					className="fixed inset-0 z-[9999] flex items-center justify-center p-4 antialiased"
					role="dialog"
					aria-modal="true"
					aria-labelledby="confirm-dialog-title"
				>
					{/* Backdrop */}
					<motion.div
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: 0.15 }}
						onClick={!loading ? onClose : undefined}
						className="fixed inset-0 bg-ink/35 backdrop-blur-[6px]"
					/>

					{/* Dialog Card */}
					<motion.div
						initial={{ opacity: 0, scale: 0.96, y: 8 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.96, y: 8 }}
						transition={{ duration: 0.15, ease: "easeOut" }}
						className="relative w-full max-w-[420px] rounded-[2rem] glass-strong overflow-hidden text-ink"
					>
						<div className="p-5 sm:p-6 space-y-4">
							{/* Header Row */}
							<div className="flex items-start justify-between gap-3">
								<div className="flex items-center gap-3">
									<div
										className={`p-2.5 rounded-xl border flex items-center justify-center shrink-0 ${getIconContainerStyle()}`}
									>
										{getIcon()}
									</div>
									<div>
										<h3
											id="confirm-dialog-title"
											className="text-base font-bold text-ink tracking-tight leading-snug"
										>
											{title}
										</h3>
									</div>
								</div>

								<button
									type="button"
									onClick={onClose}
									disabled={loading}
									className="p-1.5 rounded-lg text-ink-2 hover:text-ink hover:bg-mist transition-colors cursor-pointer disabled:opacity-40"
									aria-label="Close dialog"
								>
									<X size={16} />
								</button>
							</div>

							{/* Description */}
							<p className="text-xs sm:text-sm text-ink-2 leading-relaxed pl-0.5">
								{description}
							</p>
							{children}

							{/* Actions Row */}
							<div className="flex items-center justify-end gap-2.5 pt-3 border-t border-line">
								<button
									type="button"
									onClick={onClose}
									disabled={loading}
									className="px-3.5 py-2 rounded-lg text-xs font-semibold text-ink-2 hover:text-ink bg-mist hover:bg-mist border border-line transition-colors cursor-pointer disabled:opacity-40"
								>
									{cancelText}
								</button>
								<button
									type="button"
									onClick={onConfirm}
									disabled={loading}
									className={`px-4 py-2 rounded-lg text-xs font-semibold shadow-soft transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5 min-w-[90px] ${getConfirmButtonStyle()}`}
								>
									{loading ? (
										<div className="w-4 h-4 border-2 border-line-2 border-t-white rounded-full animate-spin" />
									) : (
										confirmText
									)}
								</button>
							</div>
						</div>
					</motion.div>
				</div>
			)}
		</AnimatePresence>,
		document.body,
	);
}
