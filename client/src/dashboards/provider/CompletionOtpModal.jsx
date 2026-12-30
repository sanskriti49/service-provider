import { useState, useRef, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../ui/kit";
import useModal from "../../hooks/useModal";

export default function CompletionOtpModal({
	isOpen,
	onClose,
	onConfirm,
	booking,
	loading = false,
    mode = "completion",
}) {
	const [otpDigits, setOtpDigits] = useState(["", "", "", ""]);
	const [error, setError] = useState("");
	const ref0 = useRef(null);
	const ref1 = useRef(null);
	const ref2 = useRef(null);
	const ref3 = useRef(null);
	const inputRefs = useMemo(() => [ref0, ref1, ref2, ref3], []);

	useModal({
		isOpen: Boolean(isOpen && booking),
		onClose: loading ? null : onClose,
		id: "completion-otp-modal",
		lockScroll: true,
	});

	useEffect(() => {
		if (isOpen) {
			setOtpDigits(["", "", "", ""]);
			setError("");
			setTimeout(() => {
				inputRefs[0].current?.focus();
			}, 100);
		}
	}, [isOpen, inputRefs]);

	if (!isOpen || !booking) return null;

	const handleDigitChange = (index, value) => {
		setError("");
		// Allow paste of full 4-digit code into any box
		const sanitized = value.replace(/\D/g, "");
		if (sanitized.length > 1) {
			const chars = sanitized.slice(0, 4).split("");
			const newDigits = ["", "", "", ""];
			chars.forEach((char, i) => {
				newDigits[i] = char;
			});
			setOtpDigits(newDigits);
			const nextFocus = Math.min(chars.length, 3);
			inputRefs[nextFocus].current?.focus();
			return;
		}

		const newDigits = [...otpDigits];
		newDigits[index] = sanitized;
		setOtpDigits(newDigits);

		if (sanitized && index < 3) {
			inputRefs[index + 1].current?.focus();
		}
	};

	const handleKeyDown = (index, e) => {
		if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
			inputRefs[index - 1].current?.focus();
		}
	};

	const handleSubmit = (e) => {
		e?.preventDefault();
		const fullOtp = otpDigits.join("");
		if (fullOtp.length !== 4) {
			setError("Please enter the complete 4-digit OTP provided by the customer.");
			return;
		}
		onConfirm(fullOtp, setError);
	};

	const code = otpDigits.join("");
	const arrival = mode === "arrival";
	return createPortal(
		<div className="fixed inset-0 z-[250] flex items-end justify-center bg-ink/35 backdrop-blur-[6px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="code-title">
			<form onSubmit={handleSubmit} className="w-full max-w-md rounded-t-[2rem] glass-strong p-6 sm:rounded-[2rem] sm:p-8">
				<h2 id="code-title" className="text-2xl text-ink font-display">{arrival ? "Enter the arrival code" : "Enter the completion code"}</h2>
				<p className="mt-2 text-ink-2">Ask {booking.customer_name || "the customer"} for the four digits in their {booking.service_name || "service"} booking. {arrival ? "This starts the job." : "This marks the job as finished."}</p>
				<div className="mt-6 flex gap-3" role="group" aria-label="Four-digit code">
					{otpDigits.map((digit, idx) => (
						<input key={idx} ref={inputRefs[idx]} type="text" inputMode="numeric" aria-label={`Digit ${idx + 1}`} maxLength={idx === 0 ? 4 : 1} value={digit} disabled={loading}
							onChange={(event) => handleDigitChange(idx, event.target.value)} onKeyDown={(event) => handleKeyDown(idx, event)} autoComplete={idx === 0 ? "one-time-code" : "off"}
							className={`h-16 w-full min-w-0 rounded-xl border-2 bg-sheet text-center text-3xl font-bold text-ink ${error ? "border-rust" : "border-line-2 focus:border-genie"}`} />
					))}
				</div>
				<p role="alert" className="mt-2 min-h-6 text-[15px] font-medium text-rust">{error}</p>
				<div className="mt-3 grid grid-cols-[auto_1fr] gap-2">
					<Button variant="quiet" onClick={onClose} disabled={loading}>Cancel</Button>
					<Button type="submit" loading={loading} disabled={code.length !== 4}>{arrival ? "Start job" : "Finish job"}</Button>
				</div>
			</form>
		</div>,
		document.body,
	);
}
