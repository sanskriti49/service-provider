import { useCallback, useEffect, useState } from "react";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import { AuthField, FormError } from "./AuthForm";
import { Button, ErrorState } from "./kit";
import Logo from "./Logo";
import PageLoader from "./PageLoader";

function Frame({ title, children }) {
	return (
		<main className="flex min-h-screen flex-col items-center bg-[#fffcf6] px-4 py-8">
			<Logo to="/" size="xl" theme="light" />
			<section className="mt-8 w-full max-w-lg rounded-3xl glass p-5 sm:p-8">
				<h1 className="text-3xl text-ink">{title}</h1>
				{children}
			</section>
		</main>
	);
}

/** Shows the admin pages only once this session has passed two-step sign-in. */
export default function TwoFactorGate({ children }) {
	const { logout } = useAuth();
	const [status, setStatus] = useState(null);
	const [failed, setFailed] = useState(false);
	const [setup, setSetup] = useState(null);
	const [codes, setCodes] = useState(null);
	const [saved, setSaved] = useState(false);
	const [copied, setCopied] = useState(false);
	const [form, setForm] = useState({ password: "", code: "" });
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const load = useCallback(async () => {
		setFailed(false);
		try { setStatus((await api.get("/api/auth/two-factor")).data); }
		catch { setFailed(true); }
	}, []);
	useEffect(() => { load(); }, [load]);

	const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
	const send = (work) => async (event) => {
		event.preventDefault();
		if (busy) return;
		setError("");
		setBusy(true);
		try { await work(); }
		catch (err) { setError(err.response?.data?.error || "That didn't work. Check your connection and try again."); }
		finally { setBusy(false); }
	};
	const begin = send(async () => {
		setSetup((await api.post("/api/auth/two-factor/setup", { password: form.password })).data);
		setForm({ password: "", code: "" });
	});
	const confirm = send(async () => {
		const { data } = await api.post("/api/auth/two-factor/confirm", { code: form.code.trim() });
		if (data.token) localStorage.setItem("token", data.token);
		setCodes(data.recovery_codes);
	});

	if (failed) return <Frame title="Two-step sign-in"><ErrorState onRetry={load} /></Frame>;
	if (!status) return <PageLoader />;

	if (codes) return (
		<Frame title="Save your recovery codes">
			<p className="mt-2 text-ink-2">If you lose your phone, each of these signs you in once. They won't be shown again, so keep them in a password manager or on paper.</p>
			<ul className="mt-5 grid gap-2 rounded-2xl border border-line bg-sheet p-4 font-mono text-[15px] text-ink sm:grid-cols-2">
				{codes.map((code) => <li key={code}>{code}</li>)}
			</ul>
			<Button variant="secondary" className="mt-4" onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true), () => setError("Copying is blocked here. Select the codes and copy them."))}>
				{copied ? "Copied" : "Copy codes"}
			</Button>
			<FormError>{error}</FormError>
			<label className="mt-5 flex min-h-11 cursor-pointer items-center gap-3 text-ink">
				<input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} className="h-5 w-5 accent-genie" />
				I've saved these somewhere safe
			</label>
			<Button size="lg" className="mt-4 w-full" disabled={!saved} onClick={() => { setCodes(null); setStatus({ enabled: true, passed: true }); }}>Go to the admin area</Button>
		</Frame>
	);

	if (status.passed) return children;

	if (status.enabled) return (
		<Frame title="Sign in again">
			<p className="mt-2 text-ink-2">This device signed in without a code from your authenticator app.</p>
			<Button size="lg" className="mt-6 w-full" onClick={() => { logout(); window.location.assign("/login"); }}>Sign in with a code</Button>
		</Frame>
	);

	if (setup) return (
		<Frame title="Scan this code">
			<ol className="mt-3 list-decimal space-y-1 pl-5 text-ink-2">
				<li>Open Google Authenticator, Microsoft Authenticator, 1Password or a similar app.</li>
				<li>Add an account and scan this picture.</li>
				<li>Type the 6 digits it shows.</li>
			</ol>
			<img src={setup.qr} width="220" height="220" alt="QR code for your authenticator app" className="mx-auto mt-5 rounded-2xl border border-line" />
			<details className="mt-3 text-ink-2">
				<summary className="min-h-11 cursor-pointer py-2 font-semibold text-genie">Can't scan it?</summary>
				<p>Choose "enter a setup key" in your app and type this:</p>
				<p className="mt-1 break-all font-mono text-ink">{setup.secret.match(/.{1,4}/g).join(" ")}</p>
			</details>
			<form onSubmit={confirm} className="mt-4 space-y-5">
				<AuthField label="Code from your app" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} title="The 6 digits in your app" value={form.code} onChange={change} />
				<FormError>{error}</FormError>
				<Button type="submit" size="lg" loading={busy} className="w-full">Turn on two-step sign-in</Button>
			</form>
		</Frame>
	);

	return (
		<Frame title="Protect the admin area">
			<p className="mt-2 text-ink-2">Administrators sign in with a password and a code from an app on their phone. That way, a stolen password isn't enough. Setting it up takes about a minute.</p>
			<form onSubmit={begin} className="mt-6 space-y-5">
				{status.has_password && <AuthField label="Your password" name="password" type="password" autoComplete="current-password" value={form.password} onChange={change} />}
				<FormError>{error}</FormError>
				<Button type="submit" size="lg" loading={busy} className="w-full">Set it up</Button>
			</form>
		</Frame>
	);
}
