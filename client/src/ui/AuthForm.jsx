import { useEffect, useId, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Turnstile } from "@marsidev/react-turnstile";
import { loadGoogleIdentity } from "../utils/googleIdentity";
import AuthAside from "./AuthAside";
import Logo from "./Logo";

export function AuthPage({ title, intro, scene, children }) {
	return (
		<div className="flex min-h-screen w-full flex-col gap-4 bg-[#fffcf6] p-4 sm:p-5 lg:grid lg:grid-cols-[minmax(0,1fr)_min(46%,calc(100vh-2rem))] lg:items-start lg:gap-0 lg:p-0">
			<div className="contents lg:flex lg:min-h-screen lg:flex-col lg:p-6">
				<div className="self-start">
					<Logo to="/" size="xl" theme="light" />
				</div>
				<main className="order-last mx-auto flex w-full max-w-lg flex-1 flex-col lg:order-none lg:justify-center">
					<div className="mx-auto w-full max-w-md py-4">
						<h1 className="text-4xl leading-tight text-ink sm:text-[2.75rem]">
							{title}
						</h1>
						{intro && <p className="mt-2 text-lg text-ink-2">{intro}</p>}
						<div className="mt-7">{children}</div>
					</div>
				</main>
			</div>
			<AuthAside scene={scene} />
		</div>
	);
}

export function AuthField({ label, hint, aside, type = "text", ...props }) {
	const id = useId();
	const [shown, setShown] = useState(false);
	const isPassword = type === "password";
	return (
		<div>
			<div className="mb-1.5 flex items-center justify-between gap-3">
				<label htmlFor={id} className="font-semibold text-ink">
					{label}
				</label>
				{aside}
			</div>
			<div className="relative">
				<input
					id={id}
					type={isPassword && shown ? "text" : type}
					aria-describedby={hint ? `${id}-hint` : undefined}
					required
					{...props}
					className={`min-h-12 w-full rounded-xl border border-line-2 bg-sheet pl-3.5 text-ink placeholder:text-ink-3 ${isPassword ? "pr-12" : "pr-3.5"}`}
				/>
				{isPassword && (
					<button
						type="button"
						onClick={() => setShown(!shown)}
						aria-label={shown ? "Hide password" : "Show password"}
						className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center text-ink-2 hover:text-genie"
					>
						{shown ? <EyeOff size={18} /> : <Eye size={18} />}
					</button>
				)}
			</div>
			{hint && (
				<p id={`${id}-hint`} className="mt-1.5 text-sm text-ink-2">
					{hint}
				</p>
			)}
		</div>
	);
}

/** Google's own button. The whole block stays hidden if Google can't be reached or isn't set up. */
export function GoogleSignIn({ onCredential }) {
	const box = useRef(null);
	const handler = useRef(onCredential);
	const [available, setAvailable] = useState(
		Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID),
	);
	useEffect(() => {
		handler.current = onCredential;
	});

	useEffect(() => {
		const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
		if (!clientId) return undefined;
		let cancelled = false;
		loadGoogleIdentity()
			.then(() => {
				if (cancelled || !box.current) return;
				window.google.accounts.id.initialize({
					client_id: clientId,
					callback: (response) => handler.current(response),
					itp_support: true,
				});
				window.google.accounts.id.renderButton(box.current, {
					theme: "outline",
					size: "large",
					shape: "pill",
					text: "continue_with",
					width: Math.min(400, box.current.offsetWidth || 320),
				});
			})
			.catch(() => {
				if (!cancelled) setAvailable(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	if (!available) return null;
	return (
		<>
			<div ref={box} className="flex min-h-11 w-full justify-center" />
			<p className="my-5 flex items-center gap-4 text-[15px] text-ink-2">
				<span className="h-px flex-1 bg-line" />
				or use your email
				<span className="h-px flex-1 bg-line" />
			</p>
		</>
	);
}

export function HumanCheck({ ref, onToken, onFail }) {
	const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
	if (!siteKey)
		return import.meta.env.DEV ? (
			<p className="rounded-xl bg-lamp-tint p-3 text-sm text-ink">
				Set VITE_TURNSTILE_SITE_KEY in client/.env to sign in with email.
			</p>
		) : null;
	return (
		<div className="flex min-h-[65px] justify-center">
			<Turnstile
				ref={ref}
				siteKey={siteKey}
				onSuccess={onToken}
				onExpire={() => onToken("")}
				onError={onFail}
				options={{ theme: "light", size: "flexible" }}
			/>
		</div>
	);
}

export const FormError = ({ children }) =>
	children ? (
		<p
			role="alert"
			className="rounded-xl bg-rust-tint p-3.5 font-medium text-rust"
		>
			{children}
		</p>
	) : null;
