import { followLight } from "../utils/followLight";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { jwtDecode } from "jwt-decode";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import ServiceIllustration from "../ui/ServiceIllustration";
import { Spinner } from "../ui/kit";

const HOME_FOR = { admin: "/admin", customer: "/dashboard", provider: "/provider/dashboard" };
const ROLES = [
	{ role: "customer", scene: "home", title: "I need something done", text: "Find local professionals, compare prices and book a time." },
	{ role: "provider", scene: "crew", title: "I offer a service", text: "List your services, set your hours and take bookings." },
];

export default function ChooseRole() {
	const navigate = useNavigate();
	const { login } = useAuth();
	const [saving, setSaving] = useState(null);

	useEffect(() => {
		const token = localStorage.getItem("token");
		if (!token) {
			navigate("/login", { replace: true });
			return;
		}
		try {
			const { role } = jwtDecode(token);
			if (role) navigate(HOME_FOR[role] || "/", { replace: true });
		} catch {
			localStorage.removeItem("token");
			navigate("/login", { replace: true });
		}
	}, [navigate]);

	const setRole = async (role) => {
		if (saving) return;
		setSaving(role);
		try {
			const { data } = await api.post("/api/auth/set-role", { role });
			if (data.token) login(data.token, data.user);
			navigate(role === "provider" ? "/apply-now" : "/dashboard", { replace: true });
		} catch (error) {
			toast.error(error.response?.data?.message || "We couldn't save that. Please try again.");
			setSaving(null);
		}
	};

	return (
		<section className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-14 sm:px-6">
			<h1 className="text-center text-3xl text-ink sm:text-5xl">What brings you here?</h1>
			<p className="mt-3 text-center text-lg text-ink-2">This sets up your account. Changing it later means contacting support.</p>
			<div className="mt-10 grid gap-4 sm:grid-cols-2 sm:gap-6">
				{ROLES.map((option) => (
					<button key={option.role} type="button" onClick={() => setRole(option.role)} disabled={Boolean(saving)}
						onPointerMove={followLight} className="group lit flex flex-col items-center rounded-3xl glass p-6 text-center transition-transform hover:-translate-y-1.5 disabled:opacity-60 sm:p-8">
						<ServiceIllustration scene={option.scene} className="h-36 w-auto sm:h-48" />
						<span className="mt-6 flex items-center gap-2 text-xl font-bold text-ink group-hover:text-genie-deep">
							{option.title}
							{saving === option.role ? <Spinner /> : <ArrowRight size={18} aria-hidden="true" />}
						</span>
						<span className="mt-1.5 text-ink-2">{option.text}</span>
					</button>
				))}
			</div>
		</section>
	);
}
