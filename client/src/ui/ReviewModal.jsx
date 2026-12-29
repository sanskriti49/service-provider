import { useState } from "react";
import { createPortal } from "react-dom";
import { Star, X } from "lucide-react";
import { Button } from "./kit";
import { toast } from "sonner";
import useModal from "../hooks/useModal";

import { API_URL } from "../config";
import { apiCache } from "../utils/apiCache";
const RATING_LABELS = {
	5: "Excellent",
	4: "Good",
	3: "Okay",
	2: "Below expectations",
	1: "Poor",
};

const SUGGESTED_TAGS = ["On time", "Skilled", "Tidy work", "Clear communication", "Fair price", "Polite"];

export default function ReviewModal({
	isOpen,
	onClose,
	providerId,
	providerName,
	bookingId,
	onReviewSubmitted,
}) {
	const [rating, setRating] = useState(0);
	const [hoverRating, setHoverRating] = useState(0);
	const [comment, setComment] = useState("");
	const [selectedTags, setSelectedTags] = useState([]);
	const [isSubmitting, setIsSubmitting] = useState(false);

	useModal({
		isOpen,
		onClose,
		id: "review-modal",
		lockScroll: true,
	});

	if (!isOpen) return null;

	const toggleTag = (tag) => {
		setSelectedTags((prev) =>
			prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
		);
	};

	const handleSubmit = async (e) => {
		e.preventDefault();
		const token = localStorage.getItem("token");
		if (!token) {
			toast.error("Please login to leave a review");
			return;
		}

		if (!rating) {
			toast.error("Choose a star rating first");
			return;
		}

		setIsSubmitting(true);
		try {
			const res = await fetch(`${API_URL}/api/reviews`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({
					provider_id: providerId,
					booking_id: bookingId || null,
					rating,
					comment: comment.trim(),
					tags: selectedTags,
				}),
			});

			const data = await res.json();
			if (!res.ok) {
				throw new Error(data.error || "Failed to submit review");
			}

			apiCache.deletePrefix("providers_");
			apiCache.deletePrefix("reviews_");
			toast.success("Review posted");
			if (onReviewSubmitted) onReviewSubmitted(data.review);
			onClose();
		} catch (err) {
			console.error("Review submit error:", err);
			toast.error(err.message || "Failed to submit review");
		} finally {
			setIsSubmitting(false);
		}
	};

	const activeRating = hoverRating || rating;

	return createPortal(
		<div className="fixed inset-0 z-[210] flex items-end justify-center bg-ink/35 backdrop-blur-[6px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="review-title">
			<form onSubmit={handleSubmit} className="max-h-[92dvh] w-full max-w-lg space-y-6 overflow-y-auto rounded-t-[2rem] glass-strong p-6 sm:rounded-[2rem] sm:p-8">
				<div className="flex items-start justify-between gap-4">
					<h2 id="review-title" className="text-2xl text-ink font-display">How was the job with {providerName || "your provider"}?</h2>
					<button type="button" onClick={onClose} aria-label="Close" className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-mist hover:text-ink"><X size={20} /></button>
				</div>
				<div>
					<div className="-ml-2 flex" role="group" aria-label="Star rating">
						{[1, 2, 3, 4, 5].map((star) => (
							<button key={star} type="button" aria-label={`${star} ${star === 1 ? "star" : "stars"}`} aria-pressed={rating === star}
								onClick={() => setRating(star)} onMouseEnter={() => setHoverRating(star)} onMouseLeave={() => setHoverRating(0)} className="rounded-lg p-2">
								<Star size={34} aria-hidden="true" className={star <= activeRating ? "fill-lamp text-lamp" : "text-line-2"} />
							</button>
						))}
					</div>
					<p className="min-h-6 font-semibold text-ink-2">{RATING_LABELS[activeRating]}</p>
				</div>
				<div>
					<p className="font-semibold text-ink">What stood out?</p>
					<div className="mt-2 flex flex-wrap gap-2">
						{SUGGESTED_TAGS.map((tag) => (
							<button key={tag} type="button" aria-pressed={selectedTags.includes(tag)} onClick={() => toggleTag(tag)}
								className={`min-h-10 rounded-full border px-4 text-[15px] font-semibold ${selectedTags.includes(tag) ? "border-genie bg-genie text-white" : "border-line-2 text-ink-2 hover:border-genie hover:text-genie-deep"}`}>{tag}</button>
						))}
					</div>
				</div>
				<label className="block font-semibold text-ink">Anything to add? <span className="font-normal text-ink-2">(optional)</span>
					<textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={3} placeholder="What should the next customer know?"
						className="mt-2 w-full resize-none rounded-xl border border-line-2 p-3.5 font-normal text-ink placeholder:text-ink-3" />
				</label>
				<div className="flex justify-end gap-2"><Button variant="quiet" onClick={onClose}>Not now</Button><Button type="submit" loading={isSubmitting}>Post review</Button></div>
			</form>
		</div>,
		document.body,
	);
}
