import { useState } from "react";
import { toast } from "sonner";
import api from "../api/axiosInstance";

const input = "min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 text-ink placeholder:text-ink-3 disabled:opacity-60";
const main = "min-h-11 cursor-pointer rounded-full jelly bg-genie px-5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-55";
const quiet = "min-h-11 cursor-pointer rounded-full px-4 font-semibold text-ink-2 hover:bg-mist hover:text-ink disabled:opacity-50";

/** Changes the address only after a code sent to the new one comes back. */
export default function ChangeEmail({ email, onChanged }) {
	const [step, setStep] = useState("view");
	const [next, setNext] = useState("");
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);

	const close = () => { setStep("view"); setNext(""); setCode(""); };
	const run = async (work, problem) => {
		setBusy(true);
		try { await work(); }
		catch (err) { toast.error(err.response?.data?.error || problem); }
		finally { setBusy(false); }
	};
	const send = () => {
		if (next.trim().toLowerCase() === email?.toLowerCase()) return toast.error("That's already your email");
		return run(async () => {
			await api.post("/api/auth/request-email-change", { newEmail: next.trim() });
			setCode("");
			setStep("verify");
			toast.success(`Code sent to ${next.trim()}`);
		}, "Couldn't send the code");
	};
	const verify = () => run(async () => {
		const { data } = await api.post("/api/auth/verify-email-change", { otp: code.trim() });
		onChanged(data.user);
		close();
		toast.success("Email updated");
	}, "That code didn't work");

	if (step === "view") return (
		<div className="flex flex-wrap items-center justify-between gap-3">
			<p className="min-w-0 truncate text-ink">{email || "No email on file"}</p>
			<button type="button" onClick={() => setStep("enter")} className="min-h-11 shrink-0 cursor-pointer rounded-full puff px-4 font-semibold text-ink">Change email</button>
		</div>
	);
	const verifying = step === "verify";
	return (
		<form onSubmit={(e) => { e.preventDefault(); if (verifying) verify(); else send(); }} className="space-y-4">
			<div>
				<label htmlFor="new-email" className="mb-1.5 block font-semibold text-ink">New email address</label>
				<input id="new-email" type="email" required autoFocus autoComplete="email" value={next} disabled={verifying} onChange={(e) => setNext(e.target.value)} className={input} />
			</div>
			{verifying && (
				<div>
					<label htmlFor="email-code" className="mb-1.5 block font-semibold text-ink">Verification code</label>
					<input id="email-code" required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} title="The 6 digits from the email" aria-describedby="email-code-hint" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className={`${input} font-mono tracking-[0.3em]`} />
					<p id="email-code-hint" className="mt-1.5 text-[15px] text-ink-2">Enter the 6 digits we sent to {next.trim()}.</p>
				</div>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<button type="submit" disabled={busy} className={main}>{busy ? "One moment…" : verifying ? "Update email" : "Send code"}</button>
				{verifying && <button type="button" disabled={busy} onClick={send} className={quiet}>Resend code</button>}
				<button type="button" onClick={close} className={quiet}>Cancel</button>
			</div>
		</form>
	);
}
