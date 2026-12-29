import { useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import api from "../api/axiosInstance";
import Logo from "../ui/Logo";

const ResetPassword = () => {
	const { resetToken } = useParams();
	const navigate = useNavigate();

	const [password, setPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);

	const handleSubmit = async (e) => {
		e.preventDefault();
		setMessage("");
		setError("");

		if (password.length < 8) {
			return setError("Password must be at least 8 characters.");
		}

		if (password !== confirmPassword) {
			return setError("Passwords do not match.");
		}

		setLoading(true);

		try {
			const res = await api.put(`/api/auth/reset-password/${resetToken}`, {
				password,
			});
			setMessage(res.data.message || "Password updated successfully!");
			setTimeout(() => {
				navigate("/login");
			}, 2500);
		} catch (err) {
			setError(err.response?.data?.error || "Failed to reset password. Link may be invalid or expired.");
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className="flex min-h-screen items-center justify-center p-4 bricolage-grotesque">
			<div className="w-full max-w-md glass rounded-3xl p-8">
				<div className="text-center mb-8 flex flex-col items-center">
					<Logo to="/" size="xl" theme="light" className="mb-4 hover:scale-105 transition-transform" />
					<h1 className="text-3xl text-ink">Choose a new password</h1>
				</div>

				{error && (
					<div role="alert" className="bg-rust-tint border border-rust/25 text-rust p-3 rounded-lg mb-4 text-center text-sm font-medium">
						{error}
					</div>
				)}
				{message && (
					<div role="status" className="bg-leaf-tint border border-leaf/25 text-leaf p-3 rounded-lg mb-4 text-center text-sm font-medium">
						{message} Redirecting to sign in...
					</div>
				)}

				<form onSubmit={handleSubmit} className="space-y-5">
					<div>
						<label
							htmlFor="password"
							className="block font-semibold text-ink mb-1.5"
						>
							New password
						</label>
						<input
							id="password"
							type="password"
							required
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							className="min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink placeholder:text-ink-3"
							placeholder="At least 8 characters"
						/>
					</div>

					<div>
						<label
							htmlFor="confirmPassword"
							className="block font-semibold text-ink mb-1.5"
						>
							Repeat it
						</label>
						<input
							id="confirmPassword"
							type="password"
							required
							value={confirmPassword}
							onChange={(e) => setConfirmPassword(e.target.value)}
							className="min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink placeholder:text-ink-3"
							placeholder=""
						/>
					</div>

					<button
						type="submit"
						disabled={loading}
						className={`cursor-pointer w-full jelly bg-genie text-white font-semibold min-h-12 rounded-full  ${
							loading ? "opacity-70 cursor-not-allowed" : ""
						}`}
					>
						{loading ? "Saving" : "Save password"}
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

export default ResetPassword;
