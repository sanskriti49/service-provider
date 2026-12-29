import ServicePicture from "./ServicePicture";

/** A provider's shop in the town: their name on the sign, their trade in the window. */
export default function Shop({ name, service, className = "" }) {
	const sign = name?.trim() || "Your name";
	return (
		<div aria-hidden="true" className={`relative aspect-[720/560] select-none [container-type:inline-size] ${className}`}>
			<img src="/images/town/shop.webp" alt="" width="720" height="560" className="absolute inset-0 h-full w-full" />
			<span className="absolute left-[22%] top-[26.500%] flex h-[15%] w-[56%] items-center justify-center">
				<span className="truncate px-1 font-display leading-normal text-ink" style={{ fontSize: `${Math.min(8.6, 88 / Math.max(sign.length, 8))}cqw` }}>{sign}</span>
			</span>
			<ServicePicture service={service} priority className="absolute left-[23.700%] top-[59.600%] h-[26.500%] w-[31.500%] rounded-[1cqw]" />
		</div>
	);
}
