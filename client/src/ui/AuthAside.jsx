/** The town beside the sign-in and sign-up forms. */
export default function AuthAside() {
	return (
		<aside aria-hidden="true" className="relative hidden h-[calc(100%-2rem)] overflow-hidden rounded-[2.5rem] glass-tint bg-azure lg:my-4 lg:mr-4 lg:block ">
			<img src="/images/town/tall.webp" alt="" width="640" height="900" className="absolute inset-0 h-full w-full object-cover object-bottom" />
		</aside>
	);
}
