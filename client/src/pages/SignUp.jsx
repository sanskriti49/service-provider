import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { House, Wrench } from "lucide-react";
import { toast } from "sonner";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import {
	AuthField,
	AuthPage,
	FormError,
	GoogleSignIn,
	HumanCheck,
} from "../ui/AuthForm";
import { Button } from "../ui/kit";
import {
	hasProviderApplicationDraft,
	signedInDestination,
} from "../utils/returnTo";

const ROLES = [
	["customer", House, "bg-butter", "I need a service"],
	["provider", Wrench, "bg-sage", "I offer a service"],
];

export default function SignUp() {
	const navigate = useNavigate();
	const { login } = useAuth();
	const turnstileRef = useRef(null);
	const [captchaToken, setCaptchaToken] = useState("");
	const [form, setForm] = useState(() => ({
		name: "",
		email: "",
		password: "",
		role: hasProviderApplicationDraft()
			? "provider"
			: signedInDestination("customer").to.startsWith("/book/")
				? "customer"
				: "",
	}));
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const change = (event) =>
		setForm((current) => ({
			...current,
			[event.target.name]: event.target.value,
		}));

	const finish = ({ token, user }) => {
		const { to, state } = signedInDestination(user.role);
		login(token, user);
		navigate(to, { state, replace: true });
	};

	const withGoogle = async (response) => {
		setError("");
		const position = await new Promise((resolve) => {
			if (!navigator.geolocation) return resolve(null);
			return navigator.geolocation.getCurrentPosition(
				resolve,
				() => resolve(null),
				{ timeout: 5000 },
			);
		});
		try {
			const { data } = await api.post("/api/auth/google", {
				googleToken: response.credential,
				lat: position?.coords.latitude ?? null,
				lng: position?.coords.longitude ?? null,
			});
			finish(data);
		} catch (err) {
			setError(
				err.response?.data?.error ||
					"Google sign-up didn't work. Try again or use your email.",
			);
		}
	};

	const submit = async (event) => {
		event.preventDefault();
		if (busy) return;
		if (!form.role) {
			setError("Choose what you're here for first.");
			return;
		}
		if (!captchaToken) {
			setError(
				"Wait for the quick security check above the button, then try again.",
			);
			return;
		}
		setError("");
		setBusy(true);
		try {
			const { data } = await api.post("/api/auth/register", {
				...form,
				captchaToken,
			});
			toast.success("You're in. Welcome to TaskGenie.");
			finish(data);
		} catch (err) {
			setError(
				err.response?.data?.error ||
					"We couldn't create your account. Check your connection and try again.",
			);
			setCaptchaToken("");
			turnstileRef.current?.reset();
			setBusy(false);
		}
	};

	return (
		<AuthPage title="Create your account" scene="workbench">
			<GoogleSignIn onCredential={withGoogle} />
			<form className="space-y-5" onSubmit={submit}>
				<fieldset>
					<legend className="mb-1.5 font-semibold text-ink">
						What brings you here?
					</legend>
					<div className="grid grid-cols-2 gap-3">
						{ROLES.map(([role, Icon, colour, label]) => (
							<label
								key={role}
								className={`flex cursor-pointer flex-col items-start gap-3 rounded-2xl p-3.5 font-semibold leading-tight has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-genie ${form.role === role ? "picked" : "border border-line-2 bg-sheet text-ink hover:border-genie"}`}
							>
								<input
									type="radio"
									name="role"
									value={role}
									checked={form.role === role}
									onChange={change}
									className="sr-only"
								/>
								<span
									aria-hidden="true"
									className={`flex h-11 w-11 items-center justify-center rounded-xl text-ink ${colour}`}
								>
									<Icon size={22} />
								</span>
								{label}
							</label>
						))}
					</div>
				</fieldset>
				<AuthField
					label="Full name"
					name="name"
					autoComplete="name"
					minLength={2}
					value={form.name}
					onChange={change}
				/>
				<AuthField
					label="Email"
					name="email"
					type="email"
					autoComplete="email"
					value={form.email}
					onChange={change}
				/>
				<AuthField
					label="Password"
					name="password"
					type="password"
					autoComplete="new-password"
					minLength={8}
					hint="At least 8 characters."
					value={form.password}
					onChange={change}
				/>
				<HumanCheck
					ref={turnstileRef}
					onToken={setCaptchaToken}
					onFail={() =>
						setError(
							"The security check didn't load. Refresh the page and try again.",
						)
					}
				/>
				<FormError>{error}</FormError>
				<Button type="submit" size="lg" loading={busy} className="w-full">
					Create account
				</Button>
			</form>
			<p className="mt-3 text-ink-2">
				Already have an account?{" "}
				<Link to="/login" className="font-semibold text-genie hover:underline">
					Sign in
				</Link>
			</p>
		</AuthPage>
	);
}
