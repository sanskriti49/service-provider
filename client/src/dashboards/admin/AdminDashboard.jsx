import { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Flag, LayoutDashboard, LifeBuoy, Percent, Scale, Users, Wallet } from "lucide-react";
import api from "../../api/axiosInstance";
import { useAuth } from "../../contexts/AuthContext";
import DashboardShell from "../../ui/DashboardShell";

/** Frame for the admin pages. It holds the counts that the menu badges and the overview share. */
export default function AdminDashboard() {
	const { user } = useAuth();
	const { pathname } = useLocation();
	const [overview, setOverview] = useState(null);
	const [failed, setFailed] = useState(false);
	const [admins, setAdmins] = useState([]);
	const [reloadKey, setReloadKey] = useState(0);
	const refresh = useCallback(() => setReloadKey((key) => key + 1), []);

	// Counted again on every page change and after each decision, so a badge never outlives its work.
	useEffect(() => {
		const controller = new AbortController();
		api.get("/api/admin/overview", { signal: controller.signal })
			.then(({ data }) => { setOverview(data); setFailed(false); })
			.catch(() => { if (!controller.signal.aborted) setFailed(true); });
		return () => controller.abort();
	}, [reloadKey, pathname]);

	useEffect(() => {
		api.get("/api/admin/admins").then(({ data }) => setAdmins(data.admins || [])).catch(() => {});
	}, []);

	const context = useMemo(() => ({ overview, failed, admins, refresh, me: user?.id }), [overview, failed, admins, refresh, user?.id]);
	const todo = overview?.overview || {};
	const nav = [
		{ to: "/admin", end: true, icon: LayoutDashboard, label: "Overview" },
		{ to: "/admin/providers", icon: Users, label: "Providers", badge: (todo.pending_approvals || 0) + (todo.pending_id_checks || 0) },
		{ to: "/admin/disputes", icon: Scale, label: "Disputes", badge: todo.active_disputes },
		{ to: "/admin/support", icon: LifeBuoy, label: "Support", badge: todo.open_support_tickets },
		{ to: "/admin/reports", icon: Flag, label: "Chat reports", badge: todo.pending_chat_reports },
		{ to: "/admin/payouts", icon: Wallet, label: "Payouts" },
	];
	return (
		<DashboardShell nav={nav} accountNav={[{ to: "/admin/fees", icon: Percent, label: "Fees" }]} label="Admin navigation">
			<Outlet context={context} />
		</DashboardShell>
	);
}
