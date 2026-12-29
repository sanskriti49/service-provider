import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "../contexts/AuthContext";
import { Button } from "../ui/kit";
import ServiceIllustration from "../ui/ServiceIllustration";
import ConfirmDialog from "../ui/ConfirmDialog";

const Unauthorized = () => {
	const { user, logout } = useAuth();
	const navigate = useNavigate();
	const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
	const isProvider = user?.role === "provider";

	const handleSwitchAccounts = (e) => {
		e.preventDefault();
		setShowLogoutConfirm(true);
	};

	return (
		<div className="flex min-h-screen flex-col items-center justify-center px-4 py-10 text-center text-ink">
			<ServiceIllustration scene="door" priority className="h-auto w-72" />
			<h1 className="mt-6 text-4xl sm:text-5xl">This door isn't yours</h1>
			<p className="mt-3 max-w-md text-lg text-ink-2">
				{isProvider ? "This page is for customer accounts, and you're signed in as a provider." : "Your account doesn't have access to this page."}
			</p>
			<div className="mt-7 flex flex-wrap justify-center gap-3">
				<Button to={isProvider ? "/provider/dashboard" : "/dashboard"}>Go to your dashboard</Button>
				<Button variant="secondary" onClick={handleSwitchAccounts}>Use another account</Button>
			</div>

			<ConfirmDialog
				isOpen={showLogoutConfirm}
				onClose={() => setShowLogoutConfirm(false)}
				onConfirm={async () => {
					setShowLogoutConfirm(false);
					if (logout) await logout();
					navigate("/login");
				}}
				title="Sign out to change profiles?"
				description="You'll be logged out of your current session to sign in with a different profile ID."
				confirmText="Log out"
				cancelText="Cancel"
				variant="danger"
			/>
		</div>
	);
};

export default Unauthorized;
