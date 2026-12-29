import { Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import Sheet from "../../ui/Sheet";
import { Button } from "../../ui/kit";

const MESSAGE = "I use TaskGenie to find and book local home services.";

/** Shares a link to TaskGenie. There is no referral reward, so none is promised. */
export default function ReferralModal({ isOpen, onClose }) {
	if (!isOpen) return null;
	const link = window.location.origin;
	const copy = () => navigator.clipboard.writeText(link).then(() => toast.success("Link copied"), () => toast.error("Couldn't copy the link"));
	const share = async () => {
		if (!navigator.share) return copy();
		try {
			await navigator.share({ title: "TaskGenie", text: MESSAGE, url: link });
		} catch (error) {
			if (error.name !== "AbortError") copy();
		}
	};
	return (
		<Sheet id="share-taskgenie" title="Share TaskGenie" subtitle="Know someone with a leaky tap?" onClose={onClose}>
			<p className="break-all rounded-xl border border-line bg-sheet p-4 font-semibold text-ink">{link}</p>
			<div className="flex flex-wrap gap-2">
				<Button icon={Share2} onClick={share}>Share</Button>
				<Button variant="secondary" icon={Copy} onClick={copy}>Copy link</Button>
				<Button variant="quiet" href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`${MESSAGE} ${link}`)}`} target="_blank" rel="noreferrer">WhatsApp</Button>
			</div>
		</Sheet>
	);
}
