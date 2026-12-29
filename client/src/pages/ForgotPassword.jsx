import { useState } from "react";
import api from "../api/axiosInstance";
import { Link } from "react-router-dom";
import Logo from "../ui/Logo";
import ServiceIllustration from "../ui/ServiceIllustration";

const ForgotPassword = () => {
	const [email, setEmail] = useState("");
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);

	const handleSubmit = async (e) => {
		e.preventDefault();
		setMessage("");
		setError("");
		setLoading(true);

		try {
			await api.post("/api/auth/forgot-password", { email });
			setMessage("Email sent! Check your inbox for the reset link.");
		} catch (err) {
			setError(err.response?.data?.error || "Failed to send email");
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className="flex min-h-screen items-center justify-center p-4 bricolage-grotesque">
			<div className="w-full max-w-md glass rounded-3xl p-8">
				<div className="text-center mb-8 flex flex-col items-center">
					<Logo to="/" size="xl" theme="light" className="mb-4 hover:scale-105 transition-transform" />
					<ServiceIllustration scene="mail" priority className="mb-4 w-36 h-auto" />
					<h1 className="text-3xl text-ink">Forgot your password?</h1>
					<p className="text-ink-2 mt-2">
						We'll email you a link to set a new one.
					</p>
				</div>

				{error && (
					<div role="alert" className="bg-rust-tint border border-rust/25 text-rust p-3 rounded-lg mb-4 text-center text-sm font-medium">
						{error}
					</div>
				)}
				{message && (
					<div role="status" className="bg-leaf-tint border border-leaf/25 text-leaf p-3 rounded-lg mb-4 text-center text-sm font-medium">
						{message}
					</div>
				)}

				<form onSubmit={handleSubmit} className="space-y-6">
					<div>
						<label
							htmlFor="email"
							className="block font-semibold text-ink mb-1.5"
						>
							Email
						</label>
						<input
							id="email"
							type="email"
							required
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							className="min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink placeholder:text-ink-3"
							placeholder="you@example.com"
						/>
					</div>

					<button
						type="submit"
						disabled={loading}
						className={`cursor-pointer w-full jelly bg-genie text-white font-semibold min-h-12 rounded-full  ${
							loading ? "opacity-70 cursor-not-allowed" : ""
						}`}
					>
						{loading ? "Sending..." : "Send reset link"}
					</button>
				</form>

				<div className="mt-6 text-center">
					<Link
						to="/login"
						className="text-sm text-genie hover:text-ink font-bold hover:underline"
					>
						Back to sign in
					</Link>
				</div>
			</div>
		</div>
	);
};

export default ForgotPassword;
