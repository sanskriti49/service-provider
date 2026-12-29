import { useCallback, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, Copy, LifeBuoy, LogOut, Menu, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../contexts/AuthContext";
import useModal from "../hooks/useModal";
import ConfirmDialog from "./ConfirmDialog";
import { Avatar } from "./kit";
import Logo from "./Logo";
import ScrollToTop from "./ScrollToTop";

const Count = ({ value }) => value > 0 && <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-lamp px-1.5 text-xs font-bold text-ink">{value > 99 ? "99+" : value}</span>;

const NavItem = ({ to, end, icon: Icon, label, badge, onClick }) => (
	<NavLink to={to} end={end} onClick={onClick}
		className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-full px-4 text-[15px] font-semibold transition-colors ${isActive ? "jelly bg-genie text-white" : "border border-transparent text-ink-2 hover:bg-white/70 hover:text-ink"}`}>
		<Icon size={18} aria-hidden="true" />{label}<Count value={badge} />
	</NavLink>
);

function Sidebar({ user, nav, accountNav, label, notifications, onNavigate, onSignOut }) {
	const copyId = () => {
		navigator.clipboard.writeText(user.custom_id).then(() => toast.success("ID copied"), () => toast.error("Couldn't copy the ID"));
	};
	return (
		<div className="flex h-full flex-col overflow-hidden rounded-[2rem] glass">
			<div className="flex h-20 shrink-0 items-center px-5"><Logo to="/" size="md" theme="light" /></div>
			<nav aria-label={label} className="flex-1 space-y-1 overflow-y-auto px-3">
				{nav.map((item) => <NavItem key={item.to} {...item} onClick={onNavigate} />)}
				<div className="!my-3 mx-3 h-px bg-line" />
				<NavItem to="/notifications" icon={Bell} label="Notifications" badge={notifications} onClick={onNavigate} />
				{accountNav.map((item) => <NavItem key={item.to} {...item} onClick={onNavigate} />)}
				<NavItem to="/help" icon={LifeBuoy} label="Help" onClick={onNavigate} />
			</nav>
			<div aria-hidden="true" className="skyline h-14 shrink-0" />
			<div className="p-3">
				<div className="flex items-center gap-3 px-2 py-2">
					<Avatar name={user?.name || "?"} photo={user?.photo} size="h-11 w-11" />
					<div className="min-w-0">
						<p className="truncate text-[15px] font-semibold text-ink">{user?.name}</p>
						{user?.custom_id && (
							<button type="button" onClick={copyId} aria-label={`Copy your ID, ${user.custom_id}`} className="flex max-w-full items-center gap-1.5 text-xs text-ink-3 hover:text-genie">
								<span className="truncate">{user.custom_id}</span><Copy size={11} aria-hidden="true" />
							</button>
						)}
					</div>
				</div>
				<button type="button" onClick={onSignOut} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-[15px] font-semibold text-ink-2 hover:bg-rust-tint hover:text-rust"><LogOut size={18} aria-hidden="true" />Sign out</button>
			</div>
		</div>
	);
}

/**
 * Frame for both dashboards: a sidebar on desktop, a bottom tab bar on phones.
 * `nav` holds the everyday destinations; the first four become phone tabs.
 */
export default function DashboardShell({ nav, accountNav = [], label, notifications = 0, children }) {
	const { user, logout } = useAuth();
	const [menuOpen, setMenuOpen] = useState(false);
	const [confirmingSignOut, setConfirmingSignOut] = useState(false);
	const closeMenu = useCallback(() => setMenuOpen(false), []);
	useModal({ isOpen: menuOpen, onClose: closeMenu, id: "dashboard-menu", lockScroll: true });

	const sidebar = { user, nav, accountNav, label, notifications, onSignOut: () => setConfirmingSignOut(true) };
	const tabs = nav.slice(0, 4);

	return (
		<div className="min-h-screen text-ink">
			<ScrollToTop />
			<div className="flex min-h-screen">
				<aside className="sticky top-0 hidden h-screen w-68 shrink-0 py-4 pl-4 lg:block"><Sidebar {...sidebar} /></aside>

				<div className="flex min-w-0 flex-1 flex-col">
					<header className="pointer-events-none sticky top-0 z-30 px-3 pt-3 lg:hidden">
						<div className="pointer-events-auto flex h-15 items-center justify-between rounded-full pl-4 pr-2 island">
						<Logo to="/" size="md" theme="light" />
						<Link to="/notifications" aria-label={notifications > 0 ? `Notifications, ${notifications} new` : "Notifications"} className="relative flex h-11 w-11 items-center justify-center rounded-full puff text-ink">
							<Bell size={20} aria-hidden="true" />
							{notifications > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-white bg-lamp" />}
						</Link>
						</div>
					</header>
					<main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-32 pt-7 sm:px-8 lg:px-10 lg:py-12">{children}</main>
				</div>
			</div>

			<nav aria-label={`${label} tabs`} className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 grid grid-cols-5 rounded-[1.75rem] glass-strong px-1 max-[359px]:inset-x-1.5 lg:hidden">
				{tabs.map(({ to, end, icon: Icon, label: name, short, badge }) => (
					<NavLink key={to} to={to} end={end} className={({ isActive }) => `relative flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold min-[360px]:text-xs ${isActive ? "text-genie" : "text-ink-2"}`}>
						<Icon size={21} aria-hidden="true" />{short || name}
						{badge > 0 && <span className="absolute left-1/2 top-1.5 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-lamp px-1 text-[11px] font-bold leading-none text-ink">{badge > 99 ? "99+" : badge}</span>}
					</NavLink>
				))}
				<button type="button" onClick={() => setMenuOpen(true)} aria-expanded={menuOpen} className="flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold min-[360px]:text-xs text-ink-2"><Menu size={21} aria-hidden="true" />More</button>
			</nav>

			<AnimatePresence>
				{menuOpen && (
					<div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
						<motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} onClick={closeMenu} className="absolute inset-0 bg-ink/35 backdrop-blur-[6px]" />
						<motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ duration: 0.22, ease: "easeOut" }} className="absolute inset-y-3 right-3 w-72 rounded-[2rem] bg-paper">
							<button type="button" onClick={closeMenu} aria-label="Close menu" className="absolute right-3 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-xl text-ink-2 hover:bg-mist hover:text-ink"><X size={20} /></button>
							<Sidebar {...sidebar} onNavigate={closeMenu} />
						</motion.div>
					</div>
				)}
			</AnimatePresence>

			<ConfirmDialog isOpen={confirmingSignOut} onClose={() => setConfirmingSignOut(false)} onConfirm={logout}
				title="Sign out?" description="You'll need to sign in again to see your dashboard." confirmText="Sign out" cancelText="Stay signed in" variant="danger" icon={LogOut} />
		</div>
	);
}
