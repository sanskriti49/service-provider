import { lazy, Suspense } from "react";
import {
	createBrowserRouter,
	RouterProvider,
	Navigate,
} from "react-router-dom";
import AppLayout from "./layouts/AppLayout";
import PlainLayout from "./layouts/PlainLayout";
import ProtectedRoute from "./auth/ProtectedRoute";
import GuestRoute from "./auth/GuestRoute";
import { Toaster } from "sonner";
import PageLoader from "./ui/PageLoader";
import Home from "./pages/Home";
import AllServices from "./pages/AllServices";

const ProviderBookings = lazy(
	() => import("./dashboards/provider/ProviderBookings"),
);
const ProviderEarnings = lazy(
	() => import("./dashboards/provider/ProviderEarnings"),
);
const ProviderServices = lazy(
	() => import("./dashboards/provider/ProviderServices"),
);
const ProviderReviews = lazy(
	() => import("./dashboards/provider/ProviderReviews"),
);
const ProviderSettings = lazy(
	() => import("./dashboards/provider/ProviderSettings"),
);
const ApplyProvider = lazy(() => import("./pages/ApplyProvider"));
const TwoFactorGate = lazy(() => import("./ui/TwoFactorGate"));
const AdminDashboard = lazy(() => import("./dashboards/admin/AdminDashboard"));
const AdminOverview = lazy(() => import("./dashboards/admin/AdminOverview"));
const AdminProviders = lazy(() => import("./dashboards/admin/AdminProviders"));
const AdminDisputes = lazy(() => import("./dashboards/admin/AdminDisputes"));
const AdminSupport = lazy(() => import("./dashboards/admin/AdminSupport"));
const AdminReports = lazy(() => import("./dashboards/admin/AdminReports"));
const AdminPayouts = lazy(() => import("./dashboards/admin/AdminPayouts"));
const AdminFees = lazy(() => import("./dashboards/admin/AdminFees"));

const SignIn = lazy(() => import("./pages/SignIn"));
const SignUp = lazy(() => import("./pages/SignUp"));
const BookingPage = lazy(() => import("./dashboards/customer/BookingPage"));
const ServiceDetails = lazy(() => import("./pages/ServiceDetails"));
const ChooseRole = lazy(() => import("./pages/ChooseRole"));
const BookingSuccess = lazy(
	() => import("./dashboards/customer/BookingSuccess"),
);
const Unauthorized = lazy(() => import("./pages/Unauthorized"));
const CustomerSettings = lazy(
	() => import("./dashboards/customer/CustomerSettings"),
);
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const HelpCenter = lazy(() => import("./pages/HelpCenter"));
const Reviews = lazy(() => import("./pages/Reviews"));
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"));

const CustomerDashboard = lazy(
	() => import("./dashboards/customer/CustomerDashboard"),
);
const ProviderDashboard = lazy(
	() => import("./dashboards/provider/ProviderDashboard"),
);
const CustomerProfile = lazy(
	() => import("./dashboards/customer/CustomerProfile"),
);
const NotFound = lazy(() => import("./pages/NotFound"));
const BookingReceipt = lazy(() => import("./dashboards/customer/BookingReceipt"));
const AllBookings = lazy(() => import("./dashboards/customer/AllBookings"));

const router = createBrowserRouter([
	{
		element: <AppLayout />,
		children: [
			{ path: "/", element: <Home /> },
			{ path: "/choose-role", element: <ChooseRole /> },
			{ path: "/services", element: <AllServices /> },

			{ path: "/help", element: <HelpCenter /> },
			{ path: "/unauthorized", element: <Unauthorized /> },

			{ path: "/services/:slug", element: <ServiceDetails /> },
			{ path: "/apply-now", element: <ApplyProvider /> },
			{ path: "/apply-provider", element: <Navigate to="/apply-now" replace /> },
			{ path: "/signup", element: <Navigate to="/sign-up" replace /> },
			{ path: "*", element: <NotFound /> },
		],
	},
	{
		path: "/dashboard",
		element: (
			<ProtectedRoute allowed={["customer"]}>
				<Suspense fallback={<PageLoader />}>
					<CustomerDashboard />
				</Suspense>
			</ProtectedRoute>
		),
		children: [
			{ index: true, element: null },
			{ path: "bookings", element: <AllBookings /> },
		],
	},

	{
		element: (
			<Suspense fallback={<PageLoader />}>
				<PlainLayout />
			</Suspense>
		),
		children: [
			{
				path: "/login",
				element: (
					<GuestRoute>
						<SignIn />
					</GuestRoute>
				),
			},
			{ path: "/sign-in", element: <Navigate to="/login" replace /> },
			{
				path: "/sign-up",
				element: (
					<GuestRoute>
						<SignUp />
					</GuestRoute>
				),
			},
			{ path: "/forgot-password", element: <ForgotPassword /> },
			{ path: "/reset-password/:resetToken", element: <ResetPassword /> },
			{
				path: "/account/profile",
				element: (
					<ProtectedRoute allowed={["customer"]}>
						<CustomerProfile />
					</ProtectedRoute>
				),
			},
			{
				path: "/book/:customId",
				element: (
					<ProtectedRoute allowed={["customer"]}>
						<BookingPage />
					</ProtectedRoute>
				),
			},
			{
				path: "/booking-success",
				element: (
					<ProtectedRoute allowed={["customer"]}>
						<BookingSuccess />
					</ProtectedRoute>
				),
			},
			{
				path: "/dashboard/bookings/:bookingId/receipt",
				element: (
					<ProtectedRoute allowed={["customer"]}>
						<BookingReceipt />
					</ProtectedRoute>
				),
			},
			{ path: "/notifications", element: <NotificationsPage /> },
			{
				path: "/account/settings",
				element: (
					<ProtectedRoute allowed={["customer"]}>
						<CustomerSettings />
					</ProtectedRoute>
				),
			},
			{ path: "/reviews", element: <Reviews /> },
		],
	},
	{
		path: "/provider/dashboard",
		element: (
			<ProtectedRoute allowed={["provider"]}>
				<Suspense fallback={<PageLoader />}>
					<ProviderDashboard />
				</Suspense>
			</ProtectedRoute>
		),
		children: [
			{ index: true, element: null },
			{ path: "bookings", element: <ProviderBookings /> },
			{ path: "earnings", element: <ProviderEarnings /> },
			{ path: "services", element: <ProviderServices /> },
			{ path: "reviews", element: <ProviderReviews /> },
			{ path: "settings", element: <ProviderSettings /> },
		],
	},
	{
		path: "/admin",
		element: (
			<ProtectedRoute allowed={["admin"]}>
				<Suspense fallback={<PageLoader />}>
					<TwoFactorGate>
						<AdminDashboard />
					</TwoFactorGate>
				</Suspense>
			</ProtectedRoute>
		),
		children: [
			{ index: true, element: <AdminOverview /> },
			{ path: "providers", element: <AdminProviders /> },
			{ path: "disputes", element: <AdminDisputes /> },
			{ path: "support", element: <AdminSupport /> },
			{ path: "reports", element: <AdminReports /> },
			{ path: "payouts", element: <AdminPayouts /> },
			{ path: "fees", element: <AdminFees /> },
		],
	},
]);

export default function App() {
	// Inspect the loader without replacing the application's router.
	if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("preview") === "loader") {
		return <PageLoader />;
	}

	return (
		<>
			<Toaster theme="light" position="bottom-right" closeButton gap={8} offset={20} mobileOffset={{ bottom: 84 }} visibleToasts={4} />
			<RouterProvider router={router} />
		</>
	);
}
