import { ArrowLeft, Check } from "lucide-react";
import Logo from "../../ui/Logo";

const ring =
	"focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genie";

const jump = (ref) => {
	const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	ref.current?.scrollIntoView({
		behavior: reduce ? "auto" : "smooth",
		block: "start",
	});
};

/**
 * steps: [{ key, label, done, ref }] in page order.
 * The first step that isn't done is treated as the current one.
 */
export default function BookingHeader({ steps, onBack }) {
	const current = Math.max(
		0,
		steps.findIndex((s) => !s.done),
	);

	return (
		<header className="pointer-events-none sticky top-0 z-40 px-3 pt-3 sm:px-5">
			<div className="max-w-6xl pointer-events-auto mx-auto px-4 sm:px-5 h-15 rounded-full island flex items-center gap-2 sm:gap-4">
				<button
					type="button"
					onClick={onBack}
					aria-label="Go back"
					className={`inline-flex items-center gap-1.5 h-11 px-3 -ml-1.5 rounded-full text-[15px] font-semibold text-ink-2 hover:text-ink hover:bg-mist transition-colors ${ring}`}
				>
					<ArrowLeft size={18} />
					<span className="hidden sm:inline">Back</span>
				</button>

				<div className="hidden sm:block"><Logo to="/" size="md" theme="light" /></div>

				<nav aria-label="Booking progress" className="ml-auto">
					<ol className="flex items-center">
						{steps.map((s, i) => {
							const isCurrent = i === current;
							return (
								<li key={s.key} className="flex items-center">
									{i > 0 && (
										<span
											aria-hidden
											className={`mx-2 sm:mx-3 h-px w-3 sm:w-8 ${
												steps[i - 1].done
													? "bg-genie"
													: "bg-line-2"
											}`}
										/>
									)}
									<button
										type="button"
										onClick={() => jump(s.ref)}
										aria-current={isCurrent ? "step" : undefined}
										aria-label={`${s.label}${s.done ? ", done" : ""}`}
										className={`group flex items-center gap-2 rounded-md py-1.5 ${ring}`}
									>
										<span
											className={`w-6 h-6 shrink-0 rounded-md flex items-center justify-center text-xs font-semibold ${
												s.done
													? "bg-leaf text-white"
													: isCurrent
														? "bg-genie text-white"
														: "border border-line-2 text-ink-3"
											}`}
										>
											{s.done ? <Check size={11} strokeWidth={3} /> : i + 1}
										</span>
										{/* On phones only the current step keeps its label */}
										<span
											className={`text-sm transition-colors group-hover:text-ink ${
												isCurrent
													? "text-ink font-semibold"
													: `hidden sm:inline ${s.done ? "text-ink-2" : "text-ink-3"}`
											}`}
										>
											{s.label}
										</span>
									</button>
								</li>
							);
						})}
					</ol>
				</nav>
			</div>
		</header>
	);
}
