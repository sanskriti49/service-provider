import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { jwtDecode } from "jwt-decode";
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

export default function SignIn() {
	const navigate = useNavigate();
	const { login } = useAuth();
	const turnstileRef = useRef(null);
	const [captchaToken, setCaptchaToken] = useState("");
	const [form, setForm] = useState({ email: "", password: "" });
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [challenge, setChallenge] = useState(null);
	const [code, setCode] = useState("");
	const [resuming] = useState(hasProviderApplicationDraft);
	const [booking] = useState(() =>
		signedInDestination("customer").to.startsWith("/book/"),
	);

	const change = (event) =>
		setForm((current) => ({
			...current,
			[event.target.name]: event.target.value,
		}));

	const startOver = () => {
		setChallenge(null);
		setCode("");
		setCaptchaToken("");
	};

	const finish = ({ token, user, two_factor_required, challenge }) => {
		if (two_factor_required) {
			setChallenge(challenge);
			setForm({ email: "", password: "" });
			setBusy(false);
			return;
		}
		const { role } = jwtDecode(token);
		const { to, state } = signedInDestination(role);
		login(token, user);
		navigate(to, { state, replace: true });
	};

	const withGoogle = async (response) => {
		setError("");
		try {
			const { data } = await api.post("/api/auth/google", {
				googleToken: response.credential,
			});
			finish(data);
		} catch (err) {
			setError(
				err.response?.data?.error ||
					"Google sign-in didn't work. Try again or use your email.",
			);
		}
	};

	const submit = async (event) => {
		event.preventDefault();
		if (busy) return;
		if (!captchaToken) {
			setError(
				"Wait for the quick security check above the button, then try again.",
			);
			return;
		}
		setError("");
		setBusy(true);
		try {
			const { data } = await api.post("/api/auth/login", {
				...form,
				captchaToken,
			});
			finish(data);
		} catch (err) {
			setError(
				err.response?.data?.error ||
					"We couldn't sign you in. Check your connection and try again.",
			);
			setCaptchaToken("");
			turnstileRef.current?.reset();
			setBusy(false);
		}
	};

	const submitCode = async (event) => {
		event.preventDefault();
		if (busy) return;
		setError("");
		setBusy(true);
		try {
			const { data } = await api.post("/api/auth/login/two-factor", { challenge, code });
			finish(data);
		} catch (err) {
			setError(err.response?.data?.error || "We couldn't check that code. Check your connection and try again.");
			if (err.response?.data?.code === "CHALLENGE_EXPIRED") startOver();
			setCode("");
			setBusy(false);
		}
	};

	if (challenge) return (
		<AuthPage title="Enter your code" intro="Open your authenticator app and type the 6 digits for TaskGenie." scene="door">
			<form className="space-y-5" onSubmit={submitCode}>
				<AuthField
					label="Code"
					name="code"
					autoFocus
					autoComplete="one-time-code"
					minLength={6}
					maxLength={40}
					hint="Lost your phone? Type one of your recovery codes instead."
					value={code}
					onChange={(event) => setCode(event.target.value)}
				/>
				<FormError>{error}</FormError>
				<Button type="submit" size="lg" loading={busy} className="w-full">
					Sign in
				</Button>
				<Button variant="quiet" onClick={() => { setError(""); startOver(); }} className="w-full">
					Use another account
				</Button>
			</form>
		</AuthPage>
	);

	const intro = resuming
		? "Sign in with a provider account to pick up your application. You'll need to choose your document again."
		: booking
			? "Sign in and we'll take you straight back to your booking."
			: "Sign in to book, chat and check on your jobs.";

	return (
		<AuthPage title="Welcome back" intro={intro} scene="door">
			<GoogleSignIn onCredential={withGoogle} />
			<form className="space-y-5" onSubmit={submit}>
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
					autoComplete="current-password"
					value={form.password}
					onChange={change}
					aside={
						<Link
							to="/forgot-password"
							className="text-[15px] font-semibold text-genie hover:underline"
						>
							Forgot it?
						</Link>
					}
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
					Sign in
				</Button>
			</form>
			<p className="mt-3 text-ink-2">
				New here?{" "}
				<Link
					to="/sign-up"
					className="font-semibold text-genie hover:underline"
				>
					Create an account
				</Link>
			</p>
		</AuthPage>
	);
}
