import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Star } from "lucide-react";
import { toast } from "sonner";
import api from "../../api/axiosInstance";
import ServiceIllustration from "../../ui/ServiceIllustration";
import Sheet from "../../ui/Sheet";
import { Button } from "../../ui/kit";

const CATEGORIES = [
	["service_quality", "The work itself"],
	["app_experience", "Using the app"],
	["pricing", "Prices"],
	["feature_request", "An idea"],
	["general", "Something else"],
];
const RATINGS = ["", "Bad", "Not great", "Okay", "Good", "Great"];
const labelFor = (id) => CATEGORIES.find(([key]) => key === id)?.[1] || "Feedback";

function FeedbackSheet({ onClose }) {
	const [rating, setRating] = useState(0);
	const [category, setCategory] = useState("app_experience");
	const [text, setText] = useState("");
	const [error, setError] = useState("");
	const [sending, setSending] = useState(false);
	const [sent, setSent] = useState(false);
	const [past, setPast] = useState([]);

	useEffect(() => {
		let active = true;
		api.get("/api/account/feedback").then(({ data }) => active && setPast(data?.feedback || [])).catch(() => { /* Earlier notes are optional here. */ });
		return () => { active = false; };
	}, [sent]);

	const submit = async (event) => {
		event.preventDefault();
		if (!rating) { setError("Pick a star rating first."); return; }
		if (!text.trim()) { setError("Add a line or two so we know what to fix or keep."); return; }
		setError("");
		setSending(true);
		try {
			await api.post("/api/account/feedback", { rating, category, feedback: text.trim() });
			setSent(true);
			toast.success("Feedback sent");
		} catch (err) {
			setError(err.response?.data?.error || "That didn't send. Check your connection and try again.");
		} finally {
			setSending(false);
		}
	};

	return (
		<Sheet id="customer-feedback-modal" title="How's TaskGenie treating you?" subtitle="This goes to us, not to a provider. To rate a job, open it in your bookings." onClose={onClose}>
			{sent ? (
				<div className="py-6 text-center">
					<ServiceIllustration scene="mail" className="mx-auto h-auto w-44" />
					<p className="mt-4 font-display text-2xl text-ink">Got it, thank you</p>
					<div className="mt-5 flex justify-center gap-3">
						<Button onClick={onClose}>Done</Button>
						<Button variant="quiet" onClick={() => { setSent(false); setText(""); setRating(0); }}>Add another</Button>
					</div>
				</div>
			) : (
				<form onSubmit={submit} className="space-y-5">
					<fieldset>
						<legend className="font-semibold text-ink">Overall</legend>
						<div className="mt-1.5 flex items-center">
							{[1, 2, 3, 4, 5].map((star) => (
								<button key={star} type="button" aria-label={`${star} of 5: ${RATINGS[star]}`} aria-pressed={rating === star} onClick={() => setRating(star)} className="flex h-12 w-12 items-center justify-center rounded-xl first:-ml-2 hover:bg-lamp-tint">
									<Star size={30} className={star <= rating ? "fill-lamp text-lamp" : "text-line-2"} />
								</button>
							))}
							<span className="ml-2 font-semibold text-ink-2">{RATINGS[rating]}</span>
						</div>
					</fieldset>
					<fieldset>
						<legend className="font-semibold text-ink">What's it about?</legend>
						<div className="mt-2.5 flex flex-wrap gap-2">
							{CATEGORIES.map(([id, label]) => (
								<button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)} className={`min-h-11 rounded-full px-4 text-[15px] font-semibold ${category === id ? "jelly bg-genie text-white" : "puff text-ink"}`}>{label}</button>
							))}
						</div>
					</fieldset>
					<label className="block font-semibold text-ink">What happened?
						<textarea rows={5} value={text} onChange={(event) => setText(event.target.value)} className="mt-1.5 w-full resize-none rounded-2xl border border-line-2 bg-sheet p-3.5 font-normal text-ink" />
					</label>
					{error && <p role="alert" className="font-medium text-rust">{error}</p>}
					<Button type="submit" size="lg" loading={sending} className="w-full">Send feedback</Button>
				</form>
			)}

			{past.length > 0 && (
				<details className="rounded-2xl glass p-4">
					<summary className="cursor-pointer font-semibold text-ink">What you've told us before ({past.length})</summary>
					<ul className="mt-3 space-y-3">
						{past.map((item) => (
							<li key={item.id} className="border-t border-line pt-3 text-[15px]">
								<p className="flex justify-between gap-3 text-ink-2"><span>{labelFor(item.category)}, {item.rating} of 5</span><span>{new Date(item.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span></p>
								<p className="mt-1 text-ink">{item.feedback}</p>
							</li>
						))}
					</ul>
				</details>
			)}
		</Sheet>
	);
}

export default function FeedbackModal({ isOpen, onClose }) {
	return <AnimatePresence>{isOpen && <FeedbackSheet onClose={onClose} />}</AnimatePresence>;
}
