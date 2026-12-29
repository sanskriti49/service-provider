import { useState } from "react";
import { serviceArt } from "../utils/serviceArt";

/** A service's drawing on its own colour. The parent sets the size and shape. */
export default function ServicePicture({ service, className = "", imageClassName = "", priority = false }) {
	const [broken, setBroken] = useState(false);
	const art = serviceArt(broken ? null : service);
	return (
		<span className={`block overflow-hidden ${art.panel} ${className}`}>
			<img src={art.src} alt="" loading={priority ? "eager" : "lazy"} decoding="async" onError={() => setBroken(true)}
				className={`h-full w-full object-cover ${art.drawn ? "object-bottom" : ""} ${imageClassName}`} />
		</span>
	);
}
