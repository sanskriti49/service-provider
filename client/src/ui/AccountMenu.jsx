import { Fragment, useState } from "react";
import { Avatar } from "./kit";
import { Menu, Transition } from "@headlessui/react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import ConfirmDialog from "./ConfirmDialog";
import {
	LayoutDashboard,
	UserCircle,
	Settings,
	HelpCircle,
	LogOut,
	CalendarCheck,
	Wallet,
	Star,
	Briefcase,
	BarChart3,
	History,
	Heart,
	Bell,
	ShieldCheck,
} from "lucide-react";

export default function AccountMenu({ user }) {
	const { logout } = useAuth();
	const navigate = useNavigate();
	const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

	const handleLogout = () => {
		setShowLogoutConfirm(false);
		logout();
		navigate("/login");
	};


	const isAdmin = user?.role === "admin";
	const isProvider = user?.role === "provider";

	return (
		<Menu as="div" className="sm:relative sm:ml-1">
			<div>
				<Menu.Button className="group relative flex rounded-xl">
					<span className="sr-only">Open user menu</span>

					<Avatar name={user.name || user.fullName || user.email} photo={user.photo} size="h-11 w-11" className="transition-transform group-hover:-translate-y-1" />
				</Menu.Button>
			</div>

			<Transition
				as={Fragment}
				enter="transition ease-out duration-200"
				enterFrom="transform opacity-0 scale-95"
				enterTo="transform opacity-100 scale-100"
				leave="transition ease-in duration-75"
				leaveFrom="transform opacity-100 scale-100"
				leaveTo="transform opacity-0 scale-95"
			>
				<Menu.Items className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-50 max-h-[calc(100dvh-6.5rem)] origin-top-right overflow-y-auto rounded-[1.75rem] bg-white p-1.5 text-ink shadow-lift ring-1 ring-genie/15 outline-none sm:left-auto sm:right-0 sm:top-[calc(100%+1rem)] sm:w-68">
					<div className="cursor-default px-4 py-4 border-b border-line">
						<p className="text-sm font-semibold text-ink truncate">
							{user.name || "User"}
						</p>
						<p className="text-sm text-ink-2 truncate">
							{user.email}
						</p>
						<div className="mt-2 flex items-center gap-1">
							<span
								className={`px-2.5 py-0.5 rounded-full text-xs font-bold   
                                ${
																	isAdmin
																		? "bg-rust-tint text-rust font-bold"
																		: isProvider
																			? "bg-genie-tint text-genie"
																			: "bg-sea-tint text-sea"
																}`}
							>
								{isAdmin ? "Admin" : isProvider ? "Provider" : "Customer"}
							</span>
						</div>
					</div>

					{isAdmin && (
						<div className="p-1">
							<MenuLink to="/admin" icon={ShieldCheck}>
								Admin Ops Hub
							</MenuLink>
							<MenuLink to="/admin" icon={LayoutDashboard}>
								Platform Analytics
							</MenuLink>
						</div>
					)}

					{!isAdmin && !isProvider && (
						<div className="p-1">
							<MenuLink to="/dashboard" icon={LayoutDashboard}>
								Dashboard
							</MenuLink>
							<MenuLink to="/account/profile" icon={UserCircle}>
								Profile
							</MenuLink>
							<MenuLink to="/dashboard/bookings" icon={History}>
								My bookings
							</MenuLink>
						</div>
					)}

					{!isAdmin && isProvider && (
						<div className="p-1">
							<MenuLink to="/provider/dashboard" icon={LayoutDashboard}>
								Dashboard
							</MenuLink>
							<MenuLink to="/provider/dashboard/bookings" icon={CalendarCheck}>
								Bookings
							</MenuLink>
							<MenuLink to="/provider/dashboard/services" icon={Briefcase}>
								Services and prices
							</MenuLink>
							<MenuLink to="/provider/dashboard/earnings" icon={Wallet}>
								Earnings
							</MenuLink>
							<MenuLink to="/provider/dashboard/reviews" icon={Star}>
								Reviews
							</MenuLink>
						</div>
					)}

					<div className="h-px bg-line my-1 mx-2" />

					<div className="p-1">
						<MenuLink to="/notifications" icon={Bell}>
							Notifications
						</MenuLink>
						<MenuLink to={isProvider ? "/provider/dashboard/settings" : "/account/settings"} icon={Settings}>
							Settings
						</MenuLink>
						<MenuLink to="/help" icon={HelpCircle}>
							Help
						</MenuLink>
					</div>

					<div className="h-px bg-line my-1 mx-2" />

					<div className="p-1">
						<Menu.Item>
							{({ active }) => (
								<button
									type="button"
									onClick={() => setShowLogoutConfirm(true)}
									className={`${
										active ? "bg-rust-tint text-rust" : "text-ink"
									} cursor-pointer group flex w-full items-center rounded-xl min-h-11 px-3 text-[15px] font-medium transition-colors outline-none`}
								>
									<LogOut
										className={`mr-3 h-4 w-4 ${
											active
												? "text-rust"
												: "text-ink-3 group-hover:text-rust"
										}`}
									/>
									Sign out
								</button>
							)}
						</Menu.Item>
					</div>
				</Menu.Items>
			</Transition>

			<ConfirmDialog
				isOpen={showLogoutConfirm}
				onClose={() => setShowLogoutConfirm(false)}
				onConfirm={handleLogout}
				title="Sign out?"
				description="You'll need to sign in again to access your account."
				confirmText="Sign out"
				cancelText="Cancel"
				variant="danger"
				icon={LogOut}
			/>
		</Menu>
	);
}

function MenuLink({ to, children, icon: Icon }) {
	return (
		<Menu.Item>
			{({ active }) => (
				<Link
					to={to}
					className={`${
						active ? "bg-genie-tint text-genie" : "text-ink"
					} group flex w-full items-center rounded-xl min-h-11 px-3 text-[15px] font-medium transition-colors outline-none`}
				>
					{Icon && (
						<Icon
							className={`mr-3 h-4 w-4 transition-colors ${
								active
									? "text-genie"
									: "text-ink-3 group-hover:text-genie-deep"
							}`}
						/>
					)}
					{children}
				</Link>
			)}
		</Menu.Item>
	);
}
