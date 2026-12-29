/** Scenes from scripts/drawings: home, workbench, calendar, mail, support, search, reviews, crew, checkout, paperTrail, door, done.
    Decorative: the surrounding heading carries the meaning. */
export default function ServiceIllustration({ scene = "home", className = "", priority = false }) {
	return (
		<img src={`/images/town/scene-${scene}.webp`} alt="" aria-hidden="true" width="480" height="360"
			loading={priority ? "eager" : "lazy"} decoding="async" draggable={false}
			className={`pointer-events-none select-none object-contain ${className}`} />
	);
}
