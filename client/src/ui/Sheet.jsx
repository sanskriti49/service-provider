import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import useModal from "../hooks/useModal";

/** Side sheet on desktop, full width on phones. Wrap in AnimatePresence to animate out. */
export default function Sheet({ id, title, subtitle, onClose, children, footer }) {
	useModal({ isOpen: true, onClose, id, lockScroll: true });
	return createPortal(
		<div className="fixed inset-0 z-[150]" role="dialog" aria-modal="true" aria-label={title}>
			<motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} onClick={onClose} className="absolute inset-0 bg-ink/35 backdrop-blur-[6px]" />
			<motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ duration: 0.24, ease: "easeOut" }} className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col overflow-hidden glass-strong sm:inset-y-3 sm:right-3 sm:rounded-[2rem]">
				<header className="flex items-start justify-between gap-4 px-5 pb-4 pt-5">
					<div className="min-w-0"><h2 className="text-2xl text-ink font-display">{title}</h2>{subtitle && <div className="mt-1 text-sm text-ink-2">{subtitle}</div>}</div>
					<button type="button" onClick={onClose} aria-label="Close" autoFocus className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-mist hover:text-ink"><X size={20} /></button>
				</header>
				<div className="flex-1 space-y-5 overflow-y-auto px-5 pb-6">{children}</div>
				{footer && <footer className="border-t border-line p-4">{footer}</footer>}
			</motion.div>
		</div>,
		document.body,
	);
}
