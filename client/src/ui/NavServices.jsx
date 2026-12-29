import { Link } from "react-router-dom";
import ServicePicture from "./ServicePicture";

const POPULAR = [
	["house-cleaning", "House Cleaning"], ["plumbing", "Plumbing"], ["electrical-repair", "Electrical Repair"],
	["cooking-help", "Cooking Help"], ["painting", "Painting"], ["moving-help", "Moving Help"],
	["pest-control", "Pest Control"], ["mens-haircut", "Men's Haircut"], ["computer-tech-repair", "Tech Repair"],
];

const NavServices = ({ onClose }) => (
	<div className="w-[36rem] rounded-[2rem] bg-white shadow-lift ring-1 ring-genie/15 p-4 text-ink">
		<ul className="grid grid-cols-3 gap-2">
			{POPULAR.map(([slug, name]) => (
				<li key={slug}>
					<Link to={`/services/${slug}`} onClick={() => onClose?.()} className="block rounded-2xl p-1.5 text-center text-[15px] font-semibold transition-colors hover:bg-genie-tint">
						<ServicePicture service={{ slug }} className="aspect-[3/2] rounded-xl" />
						<span className="mt-1.5 block pb-1">{name}</span>
					</Link>
				</li>
			))}
		</ul>
		<Link to="/services" onClick={() => onClose?.()} className="mt-2 flex min-h-11 items-center justify-center rounded-full jelly bg-genie font-semibold text-white">All services and prices</Link>
	</div>
);

export default NavServices;
