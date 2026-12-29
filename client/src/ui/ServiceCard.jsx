import { Link } from "react-router-dom";
import { formatINR, unitSuffix } from "../utils/format";
import { followLight } from "../utils/followLight";
import ServicePicture from "./ServicePicture";

/** A service as a landmark in the town: its drawing, name and starting price. */
export default function ServiceCard({ service, showDescription = false, large = false }) {
	return (
		<Link to={`/services/${service.slug || service.id}`} onPointerMove={followLight}
			className="group lit flex h-full flex-col rounded-[1.75rem] glass p-1.5 transition-transform duration-300 hover:-translate-y-1.5 sm:p-2">
			<ServicePicture service={service} className={`rounded-[1.375rem] ${large ? "aspect-[4/3] lg:aspect-auto lg:min-h-0 lg:flex-1" : "aspect-[4/3]"}`}
				imageClassName="origin-bottom transition-transform duration-300 group-hover:scale-105" />
			<div className={`flex flex-col px-2.5 pb-3 pt-3 sm:px-3.5 sm:pt-4 ${large ? "sm:pb-5" : "flex-1"}`}>
				<h3 className={`font-display leading-tight text-ink ${large ? "text-2xl sm:text-4xl" : "text-lg sm:text-2xl"}`}>{service.name}</h3>
				{(showDescription || large) && service.description && <p className="mt-1.5 line-clamp-2 hidden text-[15px] text-ink-2 sm:block">{service.description}</p>}
				<p className={`mt-auto pt-2 leading-tight text-ink-2 ${large ? "text-base" : "text-sm"}`}>
					{service.price ? <>from <span className={`font-bold text-ink ${large ? "text-xl" : "text-base"}`}>{formatINR(service.price)}</span> {unitSuffix(service.price_unit)}</> : "See prices"}
				</p>
			</div>
		</Link>
	);
}
