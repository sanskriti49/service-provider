const SCENES = {
	door: { src: "/images/rooms/front-door.webp", wall: "bg-[#1f7a6d]", text: "text-[#fff3da]", line: "The door's always open." },
	workbench: { src: "/images/rooms/workbench.webp", wall: "bg-[#ffd873]", text: "text-ink", line: "Whatever needs doing, there's someone for it." },
};

/** The lamp at the front door for signing in, or at the workbench for signing up.
    The panel is never wider than it is tall and the words scale with its height,
    so they always clear the drawing. A picture strip above the form on phones, a full panel beside it on desktop. */
export default function AuthAside({ scene = "door" }) {
	const { src, wall, text, line } = SCENES[scene];
	return (
		<aside className={`@container-size relative mx-auto h-44 w-full max-w-lg overflow-hidden rounded-[2rem] sm:h-56 lg:sticky lg:top-4 lg:mx-0 lg:my-4 lg:h-[calc(100vh-2rem)] lg:min-h-[34rem] lg:w-[calc(100%-1rem)] lg:max-w-none ${wall}`}>
			<svg aria-hidden="true" viewBox="0 0 1400 1400" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full">
				<image href={src} width="1400" height="1400" />
				<image href="/images/taskgenie-lamp-800.webp" x="470" y="765" width="460" height="460" className="auth-lamp taskgenie-lamp-art" />
			</svg>
			<p className={`absolute left-10 top-[5cqh] max-w-md pr-6 font-display text-[clamp(1.75rem,5.2cqh,3rem)] leading-[1.08] text-balance max-lg:hidden ${text}`}>{line}</p>
		</aside>
	);
}
