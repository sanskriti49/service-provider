import { noticeText } from "../utils/noticeText";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
	Bell,
	CalendarCheck,
	Star,
	CheckCheck,
	Trash2,
	ArrowLeft,
	Sparkles,
	Clock,
	ChevronRight,
	Check,
	Inbox,
	Compass,
	ShieldCheck,
	CircleCheck,
} from "lucide-react";
import { FadeLoader } from "react-spinners";
import { toast } from "sonner";
import { getSocket } from "../utils/socket";
import ConfirmDialog from "../ui/ConfirmDialog";
import Logo from "../ui/Logo";
import ServiceIllustration from "../ui/ServiceIllustration";
import { ErrorState } from "../ui/kit";
import { useAuth } from "../contexts/AuthContext";
import { API_URL } from "../config";

function formatRelativeTime(dateString) {
	if (!dateString) return "";
	const date = new Date(dateString);
	const now = new Date();
	const diffSec = Math.floor((now - date) / 1000);

	if (diffSec < 60) return "Just now";
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHours = Math.floor(diffMin / 60);
	if (diffHours < 24) return `${diffHours}h ago`;

	const isYesterday =
		new Date(now.setDate(now.getDate() - 1)).toDateString() ===
		date.toDateString();
	if (isYesterday) {
		return `Yesterday at ${date.toLocaleTimeString("en-US", {
			hour: "numeric",
			minute: "2-digit",
			hour12: true,
		})}`;
	}

	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
	});
}

function getDateGroup(dateString) {
	if (!dateString) return "Earlier";
	const date = new Date(dateString);
	const today = new Date();
	const isToday = today.toDateString() === date.toDateString();
	if (isToday) return "Today";

	const yesterday = new Date();
	yesterday.setDate(yesterday.getDate() - 1);
	if (yesterday.toDateString() === date.toDateString()) return "Yesterday";

	const oneWeekAgo = new Date();
	oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
	if (date > oneWeekAgo) return "This week";

	return "Earlier";
}

function getNotificationStyle(type) {
	if (type?.includes("booking")) {
		return {
			icon: <CalendarCheck className="w-5 h-5 text-genie" />,
			badgeBg: "bg-genie-tint border-genie/25 text-genie",
			cardBorder: "hover:border-genie/50",
			accentColor: "bg-genie",
			label: "Booking Update",
		};
	}
	if (type?.includes("review")) {
		return {
			icon: <Star className="w-5 h-5 text-lamp-ink" />,
			badgeBg: "bg-lamp-tint border-lamp/60 text-lamp-ink",
			cardBorder: "hover:border-lamp/60",
			accentColor: "bg-lamp",
			label: "Review & Rating",
		};
	}
	return {
		icon: <Sparkles className="w-5 h-5 text-genie" />,
		badgeBg: "bg-genie-tint border-genie/25 text-genie",
		cardBorder: "hover:border-genie/50",
		accentColor: "bg-genie",
		label: "TaskGenie Notice",
	};
}

export default function NotificationsPage() {
	const [notifications, setNotifications] = useState([]);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState(false);
	const [activeFilter, setActiveFilter] = useState("all");
	const [unreadCount, setUnreadCount] = useState(0);
	const [showClearConfirm, setShowClearConfirm] = useState(false);
	const { user } = useAuth();
	const navigate = useNavigate();

	const backUrl = useMemo(() => {
		if (user?.role === "provider") return "/provider/dashboard";
		if (user?.role === "admin") return "/admin";
		return "/dashboard";
	}, [user?.role]);

	const fetchNotifications = async () => {
		const token = localStorage.getItem("token");
		if (!token) {
			navigate("/login");
			return;
		}

		setLoading(true);
		setFailed(false);
		try {
			const res = await fetch(`${API_URL}/api/notifications?limit=100`, {
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			if (res.ok) {
				const data = await res.json();
				setNotifications(data.notifications || []);
				setUnreadCount(data.unread_count || 0);
			} else setFailed(true);
		} catch (err) {
			console.error("Failed to load notifications:", err);
			setFailed(true);
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		fetchNotifications();
		getSocket();

		const handleRealtime = (e) => {
			const newNotif = e.detail;
			setNotifications((prev) => [newNotif, ...prev]);
			setUnreadCount((prev) => prev + 1);
		};

		window.addEventListener("app:notification", handleRealtime);

		return () => {
			window.removeEventListener("app:notification", handleRealtime);
		};
	}, []);

	const handleMarkAsRead = async (id) => {
		const token = localStorage.getItem("token");
		if (!token) return;

		try {
			await fetch(`${API_URL}/api/notifications/${id}/read`, {
				method: "PATCH",
				headers: { Authorization: `Bearer ${token}` },
			});
			setNotifications((prev) =>
				prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
			);
			setUnreadCount((prev) => Math.max(0, prev - 1));
		} catch (err) {
			console.error("Error marking read:", err);
		}
	};

	const handleMarkAllAsRead = async () => {
		const token = localStorage.getItem("token");
		if (!token) return;

		try {
			await fetch(`${API_URL}/api/notifications/read-all`, {
				method: "PATCH",
				headers: { Authorization: `Bearer ${token}` },
			});
			setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
			setUnreadCount(0);
			toast.success("All notifications marked as read");
		} catch (err) {
			toast.error("Those didn't get marked as read. Please try again.");
		}
	};

	const handleDelete = async (id, e) => {
		e.stopPropagation();
		const token = localStorage.getItem("token");
		if (!token) return;

		try {
			await fetch(`${API_URL}/api/notifications/${id}`, {
				method: "DELETE",
				headers: { Authorization: `Bearer ${token}` },
			});
			setNotifications((prev) => prev.filter((n) => n.id !== id));
			toast.success("Notification removed");
		} catch (err) {
			toast.error("That notification wasn't deleted. Please try again.");
		}
	};

	const handleClearRead = async () => {
		const token = localStorage.getItem("token");
		if (!token) return;

		try {
			await fetch(`${API_URL}/api/notifications/clear-read`, {
				method: "DELETE",
				headers: { Authorization: `Bearer ${token}` },
			});
			setNotifications((prev) => prev.filter((n) => !n.is_read));
			toast.success("Cleared read notifications");
		} catch (err) {
			toast.error("Those weren't cleared. Please try again.");
		}
	};

	const filteredNotifications = useMemo(() => {
		return notifications.filter((notif) => {
			if (activeFilter === "unread") return !notif.is_read;
			if (activeFilter === "bookings") return notif.type?.includes("booking");
			if (activeFilter === "reviews") return notif.type?.includes("review");
			return true;
		});
	}, [notifications, activeFilter]);

	// Group notifications into Today, Yesterday, This Week, Earlier
	const groupedNotifications = useMemo(() => {
		const groups = {};
		for (const notif of filteredNotifications) {
			const group = getDateGroup(notif.created_at);
			if (!groups[group]) groups[group] = [];
			groups[group].push(notif);
		}
		return groups;
	}, [filteredNotifications]);

	return (
		<div className="min-h-screen text-ink selection:bg-genie-tint pb-24 bricolage-grotesque">
			{/* Ambient Warm Atmosphere Halos */}
			<div className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
				<div className="absolute top-0 right-1/4 w-[600px] h-[350px] bg-genie-tint blur-[130px] rounded-full" />
				<div className="absolute top-1/3 left-10 w-[500px] h-[350px] bg-lamp-tint blur-[140px] rounded-full" />
				<div className="absolute bottom-10 right-1/3 w-[500px] h-[300px] bg-genie-tint blur-[130px] rounded-full" />
			</div>

			{/* Top Brand Navigation Header */}
			<header className="pointer-events-none sticky top-0 z-40 px-3 pt-3 sm:px-5">
				<div className="max-w-5xl pointer-events-auto mx-auto px-4 sm:px-5 h-15 rounded-full island flex items-center justify-between gap-4">
					{/* Brand Logo & Back Breadcrumb */}
					<div className="flex items-center gap-4">
						<div className="max-sm:hidden"><Logo to="/" size="md" theme="primary" /></div>

						<div className="h-5 w-px bg-line hidden sm:block" />

						<Link
							to={backUrl}
							className="inline-flex items-center gap-1.5 h-11 px-3 rounded-full text-[15px] font-semibold text-ink-2 hover:bg-mist hover:text-ink"
						>
							<ArrowLeft size={14} />
							<span>Dashboard</span>
						</Link>
					</div>

					{/* Header Actions */}
					<div className="flex items-center gap-2.5">
						{unreadCount > 0 && (
							<button
								onClick={handleMarkAllAsRead}
								className="inline-flex items-center gap-1.5 min-h-10 whitespace-nowrap px-4 rounded-full puff text-ink text-sm font-semibold transition-colors cursor-pointer"
							>
								<CheckCheck size={14} />
								<span className="hidden sm:inline">Mark all as read</span>
								<span className="sm:hidden">Mark all</span>
							</button>
						)}

						{notifications.some((n) => n.is_read) && (
							<button
								onClick={() => setShowClearConfirm(true)}
								className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-mist hover:bg-rust-tint text-ink-2 hover:text-rust text-xs font-bold transition-all border border-line cursor-pointer"
								title="Clear read notifications"
							>
								<Trash2 size={13} />
								<span className="hidden sm:inline">Clear read</span>
							</button>
						)}
					</div>
				</div>
			</header>

			{/* Main Content Area */}
			<main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
				{/* Hero Title & Live Status */}
				<div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2">
					<div>
						<div className="flex items-center gap-3 flex-wrap">
							<h1 className="text-3xl sm:text-4xl text-ink">
								Notifications
							</h1>

							{unreadCount > 0 ? (
								<span className="px-3 py-1 text-xs font-bold bg-genie text-white rounded-full shadow-soft">
									{unreadCount} unread
								</span>
							) : !loading && !failed && (
								<span className="px-3 py-1 text-xs font-bold bg-leaf-tint text-leaf rounded-full border border-leaf/25 flex items-center gap-1.5">
									<CircleCheck size={13} className="text-leaf" />
									All caught up
								</span>
							)}
						</div>

					</div>
				</div>

				{/* Filter Segmented Control Tabs */}
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 glass p-2 rounded-3xl">
					<div className="flex gap-1.5 overflow-x-auto custom-scrollbar-x pb-1 sm:pb-0">
						{[
							{
								id: "all",
								label: "All",
								count: notifications.length,
								icon: Bell,
							},
							{
								id: "unread",
								label: "Unread",
								count: unreadCount,
								icon: Inbox,
							},
							{
								id: "bookings",
								label: "Bookings",
								count: notifications.filter((n) => n.type?.includes("booking"))
									.length,
								icon: CalendarCheck,
							},
							{
								id: "reviews",
								label: "Reviews",
								count: notifications.filter((n) => n.type?.includes("review"))
									.length,
								icon: Star,
							},
						].map((tab) => {
							const Icon = tab.icon;
							const isActive = activeFilter === tab.id;
							return (
								<button
									key={tab.id}
									onClick={() => setActiveFilter(tab.id)}
									className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer flex items-center gap-2 ${
										isActive
											? "bg-genie text-white"
											: "text-ink-2 hover:text-ink hover:bg-mist"
									}`}
								>
									<Icon
										size={14}
										className={isActive ? "text-white" : "text-ink-3"}
									/>
									<span>{tab.label}</span>
									{tab.count > 0 && (
										<span
											className={`text-xs px-2 py-0.5 rounded-full font-bold ${
												isActive
													? "bg-mist text-ink"
													: "bg-mist text-ink-2"
											}`}
										>
											{tab.count}
										</span>
									)}
								</button>
							);
						})}
					</div>
				</div>

				{/* Content Feed */}
				{loading ? (
					<div className="py-24 flex flex-col items-center justify-center gap-3 glass rounded-3xl">
						<FadeLoader color="#6366F1" />
						<p className="text-sm font-semibold text-ink-3 mt-3">
							Loading your notifications
						</p>
					</div>
				) : failed ? (
					<ErrorState title="Your notifications didn't load" onRetry={fetchNotifications}>Check your connection and try again.</ErrorState>
				) : filteredNotifications.length === 0 ? (
					<div className="py-12 px-6 text-center glass rounded-3xl space-y-4">
						<ServiceIllustration scene="mail" className="mx-auto w-52 h-auto" />
						<div className="space-y-1.5 max-w-sm mx-auto">
							<h2 className="text-2xl font-bold text-ink">
								Nothing new
							</h2>
							<p className="text-ink-2">
								{activeFilter === "unread"
									? "You've read everything."
									: "Booking replies, codes and reviews will show up here."}
							</p>
						</div>

						<div className="pt-2 flex items-center justify-center gap-3">
							<Link
								to={user?.role === "provider" ? "/provider/dashboard/bookings" : "/services"}
								className="inline-flex items-center gap-2 px-4 py-2 rounded-full jelly bg-genie hover:bg-genie-deep text-white text-sm font-bold shadow-soft transition-all cursor-pointer"
							>
								<Compass size={14} />
								<span>{user?.role === "provider" ? "See my bookings" : "Find a service"}</span>
							</Link>
							<Link
								to={backUrl}
								className="inline-flex items-center gap-2 px-4 py-2 rounded-full puff text-ink text-sm font-bold transition-all cursor-pointer"
							>
								<span>Go to dashboard</span>
							</Link>
						</div>
					</div>
				) : (
					<div className="space-y-8">
						{Object.entries(groupedNotifications).map(([groupTitle, items]) => (
							<div key={groupTitle} className="space-y-3">
								{/* Group Date Header */}
								<div className="flex items-center gap-3 px-1">
									<span className="text-xs font-bold text-ink-3">
										{groupTitle}
									</span>
									<div className="flex-1 h-px bg-line" />
								</div>

								{/* Notification Cards */}
								<div className="space-y-3">
									{items.map((notif) => {
										const style = getNotificationStyle(notif.type);
										return (
											<div
												key={notif.id}
												onClick={() => handleMarkAsRead(notif.id)}
												className={`p-4 sm:p-5 rounded-3xl transition-all duration-200 relative overflow-hidden group cursor-pointer ${
													!notif.is_read
														? "glass"
														: "border border-white/80 bg-white/45"
												}`}
											>

												<div className="flex items-start gap-4">
													{/* Type Icon Badge */}
													<div
														className={`p-3 rounded-2xl border shrink-0 mt-0.5 shadow-soft transition-transform group-hover:scale-105 ${style.badgeBg}`}
													>
														{style.icon}
													</div>

													{/* Details */}
													<div className="flex-1 min-w-0">
														<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 mb-1.5">
															<div className="flex items-center gap-2">
																<h4
																	className={`text-sm sm:text-base leading-snug ${
																		!notif.is_read
																			? "font-bold text-ink"
																			: "font-semibold text-ink"
																	}`}
																>
																	{noticeText(notif).title}
																</h4>

																{!notif.is_read && (
																	<span className="w-2 h-2 rounded-full bg-genie inline-block shrink-0" />
																)}
															</div>

															<div className="flex items-center gap-1 text-xs font-medium text-ink-3 shrink-0">
																<Clock size={12} />
																<span>
																	{formatRelativeTime(notif.created_at)}
																</span>
															</div>
														</div>

														<p className="text-xs sm:text-sm text-ink-2 leading-relaxed font-normal">
															{noticeText(notif).message}
														</p>

														{/* Interactive Booking Action CTA */}
														{notif.data?.booking_id && (
															<div className="mt-3.5 flex items-center gap-3">
																<button
																	onClick={(e) => {
																		e.stopPropagation();
																		const role =
																			user?.role ||
																			localStorage.getItem("role");
																		if (role === "provider") {
																			navigate("/provider/dashboard/bookings");
																		} else {
																			navigate("/dashboard/bookings");
																		}
																	}}
																	className="inline-flex items-center gap-1.5 text-xs font-bold text-genie hover:text-ink bg-genie-tint hover:bg-genie-tint px-3.5 py-1.5 rounded-xl border border-genie/25 transition-all cursor-pointer shadow-soft"
																>
																	<span>View Booking Details</span>
																	<ChevronRight size={13} />
																</button>
															</div>
														)}
													</div>

													{/* Delete Trigger */}
													<button
														onClick={(e) => handleDelete(notif.id, e)}
														className="opacity-0 group-hover:opacity-100 p-2 text-ink-3 hover:text-rust hover:bg-rust-tint rounded-xl transition-all cursor-pointer shrink-0"
														title="Delete notification"
														aria-label="Delete notification"
													>
														<Trash2 size={16} />
													</button>
												</div>
											</div>
										);
									})}
								</div>
							</div>
						))}
					</div>
				)}
			</main>

			{/* Confirm Clear Read Dialog */}
			<ConfirmDialog
				isOpen={showClearConfirm}
				onClose={() => setShowClearConfirm(false)}
				onConfirm={async () => {
					setShowClearConfirm(false);
					await handleClearRead();
				}}
				title="Clear read notifications?"
				description="This will permanently remove all read notifications from your history."
				confirmText="Clear read"
				cancelText="Cancel"
				variant="danger"
				icon={Trash2}
			/>
		</div>
	);
}
