import { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, CalendarCheck, LifeBuoy, Star } from "lucide-react";
import { getSocket } from "../utils/socket";
import { API_URL } from "../config";
import { noticeText } from "../utils/noticeText";

function timeAgo(dateString) {
	if (!dateString) return "";
	const date = new Date(dateString);
	const seconds = Math.floor((new Date() - date) / 1000);
	if (seconds < 60) return "Just now";
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	if (days === 1) return "Yesterday";
	return `${days}d ago`;
}

function iconFor(type = "") {
	if (/support|ticket/.test(type)) return LifeBuoy;
	if (type.includes("booking")) return CalendarCheck;
	if (type.includes("review")) return Star;
	return Bell;
}

export default function NotificationBell() {
	const [isOpen, setIsOpen] = useState(false);
	const [notifications, setNotifications] = useState([]);
	const [unreadCount, setUnreadCount] = useState(0);
	const dropdownRef = useRef(null);
	const navigate = useNavigate();

	const fetchNotifications = async () => {
		const token = localStorage.getItem("token");
		if (!token) return;

		try {
			const res = await fetch(`${API_URL}/api/notifications?limit=10`, {
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			if (res.ok) {
				const data = await res.json();
				setNotifications(data.notifications || []);
				setUnreadCount(data.unread_count || 0);
			}
		} catch (err) {
			console.warn("Failed to fetch notifications:", err.message);
		}
	};

	useEffect(() => {
		fetchNotifications();
		getSocket();

		const handleRealtimeNotification = (e) => {
			const newNotif = e.detail;
			setNotifications((prev) => [newNotif, ...prev.slice(0, 9)]);
			setUnreadCount((prev) => prev + 1);
		};

		window.addEventListener("app:notification", handleRealtimeNotification);

		const handleClickOutside = (e) => {
			if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
				setIsOpen(false);
			}
		};
		const handleEscape = (e) => { if (e.key === "Escape") setIsOpen(false); };
		document.addEventListener("mousedown", handleClickOutside);
		document.addEventListener("keydown", handleEscape);

		return () => {
			window.removeEventListener("app:notification", handleRealtimeNotification);
			document.removeEventListener("mousedown", handleClickOutside);
			document.removeEventListener("keydown", handleEscape);
		};
	}, []);

	const handleMarkAllRead = async () => {
		const token = localStorage.getItem("token");
		if (!token) return;

		try {
			const res = await fetch(`${API_URL}/api/notifications/read-all`, {
				method: "PATCH",
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			if (!res.ok) return;
			setUnreadCount(0);
			setNotifications((prev) =>
				prev.map((n) => ({ ...n, is_read: true })),
			);
		} catch (err) {
			console.error("Mark all read error:", err);
		}
	};

	const handleNotificationClick = async (notif) => {
		const token = localStorage.getItem("token");
		if (token && !notif.is_read) {
			fetch(`${API_URL}/api/notifications/${notif.id}/read`, {
				method: "PATCH",
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			setNotifications((prev) =>
				prev.map((n) => (n.id === notif.id ? { ...n, is_read: true } : n)),
			);
			setUnreadCount((prev) => Math.max(0, prev - 1));
		}
		setIsOpen(false);

		if (notif.data?.ticket_number) {
			navigate(`/help?ticket=${encodeURIComponent(notif.data.ticket_number)}`);
			window.dispatchEvent(
				new CustomEvent("open:support-ticket", {
					detail: {
						ticketNumber: notif.data.ticket_number,
					},
				})
			);
		} else if (notif.data?.booking_id) {
			let role = localStorage.getItem("role");
			if (!role) {
				try {
					role = JSON.parse(localStorage.getItem("user") || "{}")?.role;
				} catch { /* Malformed cached user data falls back to the customer destination. */ }
			}
			if (role === "provider") {
				navigate("/provider/dashboard/bookings");
			} else {
				navigate("/dashboard/bookings");
			}
		} else {
			navigate("/notifications");
		}
	};

	return (
		<div className="max-[359px]:hidden sm:relative" ref={dropdownRef}>
			<button type="button" onClick={() => { if (!isOpen) fetchNotifications(); setIsOpen(!isOpen); }}
				aria-label={unreadCount > 0 ? `Open notifications, ${unreadCount} new` : "Open notifications"} aria-expanded={isOpen}
				className="relative flex h-11 w-11 items-center justify-center rounded-full puff text-ink">
				<Bell size={19} aria-hidden="true" />
				{unreadCount > 0 && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-genie px-1 text-xs font-bold text-white ring-2 ring-white">{unreadCount > 9 ? "9+" : unreadCount}</span>}
			</button>

			{/* Phones: as wide as the bar. Larger screens: hangs off the bell. */}
			{isOpen && (
				<div className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-50 overflow-hidden rounded-[1.75rem] bg-white text-ink shadow-lift ring-1 ring-genie/15 sm:left-auto sm:right-0 sm:top-[calc(100%+1rem)] sm:w-96">
					<div className="flex min-h-14 items-center justify-between gap-3 px-5">
						<p className="font-display text-xl">Notifications</p>
						{unreadCount > 0 && <button type="button" onClick={handleMarkAllRead} className="min-h-11 text-[15px] font-semibold text-genie hover:underline">Mark all read</button>}
					</div>
					{notifications.length === 0 ? (
						<p className="px-5 pb-6 text-ink-2">Nothing yet. Booking updates and replies land here.</p>
					) : (
						<ul className="max-h-[min(24rem,60dvh)] overflow-y-auto px-2 pb-1">
							{notifications.map((notif) => {
								const Icon = iconFor(notif.type);
								return (
									<li key={notif.id}>
										<button type="button" onClick={() => handleNotificationClick(notif)} className="flex w-full items-start gap-3 rounded-2xl p-3 text-left hover:bg-genie-tint">
											<span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${notif.is_read ? "bg-mist text-ink-2" : "bg-genie-tint text-genie"}`}><Icon size={18} aria-hidden="true" /></span>
											<span className="min-w-0 flex-1">
												<span className={`block text-[15px] text-ink ${notif.is_read ? "font-medium" : "font-bold"}`}>{noticeText(notif).title}</span>
												<span className="mt-0.5 line-clamp-2 block text-sm text-ink-2">{noticeText(notif).message}</span>
											</span>
											<span className="mt-0.5 shrink-0 text-xs text-ink-2">{timeAgo(notif.created_at)}</span>
										</button>
									</li>
								);
							})}
						</ul>
					)}
					<Link to="/notifications" onClick={() => setIsOpen(false)} className="flex min-h-12 items-center justify-center border-t border-line text-[15px] font-semibold text-genie hover:bg-genie-tint">See all</Link>
				</div>
			)}
		</div>
	);
}
