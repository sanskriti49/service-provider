import { Link } from "react-router-dom";
import Logo from "../ui/Logo";
import { useAuth } from "../contexts/AuthContext";

const LINKS = [
	{ title: "Customers", items: [["Services and prices", "/services"], ["How a booking works", "/#how-it-works"], ["My bookings", "/dashboard/bookings"]] },
	{ title: "Providers", items: [["Why join", "/#work-with-us"], ["Apply as a provider", "/apply-now"], ["Provider dashboard", "/provider/dashboard"]] },
	{ title: "Help", items: [["Help Center", "/help"], ["Send us a message", "/#contact"]] },
];

export default function Footer() {
	const { user } = useAuth();
	const hidden = { customer: "/provider/dashboard", provider: "/dashboard/bookings" }[user?.role];
	return (
		<footer className="mt-auto w-full text-white">
			<div aria-hidden="true" className="skyline h-24 sm:h-32" />
			<div className="bg-ink">
			<div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
				<div className="grid gap-10 md:grid-cols-[1.4fr_2fr]">
					<div>
						<Logo to="/" size="md" theme="dark" />
						<p className="mt-3 max-w-xs text-[15px] text-white/85">Local professionals for the jobs on your list.</p>
					</div>
					<nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-3">
						{LINKS.map((group) => (
							<div key={group.title}>
								<h2 className="font-bold">{group.title}</h2>
								<ul className="mt-2">
									{group.items.filter(([, to]) => to !== hidden).map(([label, to]) => (
										<li key={label}><Link to={to} className="inline-block py-1.5 text-[15px] text-white/85 hover:text-butter hover:underline hover:underline-offset-4">{label}</Link></li>
									))}
								</ul>
							</div>
						))}
					</nav>
				</div>
				<p className="mt-10 border-t border-white/20 pt-6 text-sm text-white/75">&copy; {new Date().getFullYear()} TaskGenie</p>
			</div>
			</div>
		</footer>
	);
}
